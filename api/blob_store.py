"""
Supabase Storage helper for ACKO Image Generator.

Accessed via boto3's S3-compatible API (Supabase Storage supports this
directly — Project Settings → Storage → S3 Connection). The bucket is
Public, which Supabase allows for free (no payment method required, unlike
Cloudflare R2/Backblaze B2's public-bucket options) — so uploads return a
permanent public URL straight away; nothing needs to be re-signed on every
read the way the previous Backblaze setup required.
"""
import os
import uuid

# boto3/botocore are imported lazily inside _get_client(), not here — importing
# them eagerly at module load adds multiple seconds to every cold start (even
# for requests like /auth/login or an OPTIONS preflight that never touch
# storage at all), since main.py imports this module unconditionally.

SUPABASE_S3_ENDPOINT = os.environ.get("SUPABASE_S3_ENDPOINT", "")  # e.g. https://<project-ref>.supabase.co/storage/v1/s3
SUPABASE_S3_REGION = os.environ.get("SUPABASE_S3_REGION", "")  # e.g. ap-southeast-1
SUPABASE_ACCESS_KEY_ID = os.environ.get("SUPABASE_ACCESS_KEY_ID", "")
SUPABASE_SECRET_ACCESS_KEY = os.environ.get("SUPABASE_SECRET_ACCESS_KEY", "")
SUPABASE_BUCKET = os.environ.get("SUPABASE_BUCKET_NAME", "")
# The public URL base for objects in this bucket — derived from the same
# project ref as the S3 endpoint, e.g.
# https://<project-ref>.supabase.co/storage/v1/object/public/<bucket>
SUPABASE_PROJECT_URL = os.environ.get("SUPABASE_PROJECT_URL", "")

_client = None


def _get_client():
    global _client
    if _client is not None:
        return _client
    if not (SUPABASE_S3_ENDPOINT and SUPABASE_S3_REGION and SUPABASE_ACCESS_KEY_ID
            and SUPABASE_SECRET_ACCESS_KEY and SUPABASE_BUCKET and SUPABASE_PROJECT_URL):
        raise RuntimeError(
            "SUPABASE_S3_ENDPOINT, SUPABASE_S3_REGION, SUPABASE_ACCESS_KEY_ID, "
            "SUPABASE_SECRET_ACCESS_KEY, SUPABASE_BUCKET_NAME, and "
            "SUPABASE_PROJECT_URL must all be set — create a Supabase Storage "
            "bucket (set to Public) and an S3 access key under Project "
            "Settings → Storage → S3 Connection."
        )
    import boto3
    from botocore.config import Config
    _client = boto3.client(
        "s3",
        endpoint_url=SUPABASE_S3_ENDPOINT,
        aws_access_key_id=SUPABASE_ACCESS_KEY_ID,
        aws_secret_access_key=SUPABASE_SECRET_ACCESS_KEY,
        # Bounded timeouts: an unreachable/slow Supabase endpoint would otherwise
        # hang put_object/delete_object with no error, which from the browser
        # looks identical to a frozen "Generating…" spinner.
        config=Config(signature_version="s3v4", connect_timeout=10, read_timeout=30,
                      retries={"max_attempts": 2}),
        region_name=SUPABASE_S3_REGION,
    )
    return _client


def upload_bytes(data, mime, path_hint):
    """Uploads bytes to the (public) Supabase bucket under a key derived
    from path_hint plus a random suffix (so repeated uploads never
    collide). Returns the permanent public URL directly — the bucket is
    Public, so there's nothing to re-sign on later reads."""
    key = f"{path_hint}-{uuid.uuid4().hex[:12]}"
    _get_client().put_object(
        Bucket=SUPABASE_BUCKET, Key=key, Body=data,
        ContentType=mime or "application/octet-stream",
    )
    return f"{SUPABASE_PROJECT_URL.rstrip('/')}/storage/v1/object/public/{SUPABASE_BUCKET}/{key}"


def delete_urls(urls):
    """Best-effort delete of one or more previously-returned public URLs.
    Callers should treat failures as non-fatal — a stray orphaned object is
    a wart, not a bug. One delete_object call per key, not the batch
    DeleteObjects operation — Supabase's S3-compatibility layer doesn't
    support batch delete (returns an opaque error), single-object delete
    works fine."""
    if not urls:
        return
    urls = urls if isinstance(urls, list) else [urls]
    prefix = f"{SUPABASE_PROJECT_URL.rstrip('/')}/storage/v1/object/public/{SUPABASE_BUCKET}/"
    keys = [u[len(prefix):] for u in urls if u.startswith(prefix)]
    client = _get_client()
    for k in keys:
        try:
            client.delete_object(Bucket=SUPABASE_BUCKET, Key=k)
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Icongen only. Nothing else calls these, so other modes keep upload_bytes()
# and its behaviour unchanged.
#
# Every Icongen object lives at a key that is never overwritten: generations
# get a random suffix, library replacements get a new -v2/-v3 key. That makes
# it safe to let browsers keep a copy for a year, which is what stops the same
# image being downloaded again on every visit (the cached-egress quota).
# Tiles show a 400px WebP thumbnail at thumbs/<key>.webp instead of the
# ~1 MB original; the original is still what downloads and generation use.
# ---------------------------------------------------------------------------
ICONGEN_CACHE_CONTROL = "public, max-age=31536000, immutable"
ICONGEN_THUMB_PX = 400


def public_url(key):
    return f"{SUPABASE_PROJECT_URL.rstrip('/')}/storage/v1/object/public/{SUPABASE_BUCKET}/{key}"


def key_from_url(url):
    prefix = public_url("")
    return url[len(prefix):] if url and url.startswith(prefix) else None


def thumb_key(key):
    return f"thumbs/{key}.webp"


def make_thumbnail(data, px=ICONGEN_THUMB_PX):
    """400px WebP with the alpha channel kept, so transparency and the soft
    black shadow survive. Downscale only; a smaller source is left as is."""
    import io
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    im = im.convert("RGBA")
    im.thumbnail((px, px), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "WEBP", quality=85, method=6)
    return out.getvalue()


def put_icongen_object(key, data, mime="image/png", with_thumb=True):
    """Upload one Icongen object with long-lived caching and, for images,
    its thumbnail. The thumbnail is best-effort: a failure there must never
    lose the image itself. Returns the original's public URL."""
    client = _get_client()
    client.put_object(Bucket=SUPABASE_BUCKET, Key=key, Body=data,
                      ContentType=mime or "image/png",
                      CacheControl=ICONGEN_CACHE_CONTROL)
    if with_thumb and (mime or "").startswith("image/"):
        try:
            client.put_object(Bucket=SUPABASE_BUCKET, Key=thumb_key(key),
                              Body=make_thumbnail(data), ContentType="image/webp",
                              CacheControl=ICONGEN_CACHE_CONTROL)
        except Exception as e:
            print(f"[icongen] thumbnail failed for {key}: {e}")
    return public_url(key)


def upload_icongen(data, mime, path_hint):
    """upload_bytes() for Icongen: same unique-key scheme, plus caching and
    a thumbnail."""
    return put_icongen_object(f"{path_hint}-{uuid.uuid4().hex[:12]}", data, mime)


# ---------------------------------------------------------------------------
# Imagen (generated, edited, cut-out images). Same idea as Icongen above:
# a never-overwritten key, a year of browser caching, and a small preview at
# thumbs/<key>.webp. Chat tiles, Gallery tiles and history cards show the
# ~100 KB preview instead of the 1–8 MB original, which is what made the
# previous generations slow to appear after signing in. The original is
# still what the full-size view, edits and downloads use.
# ---------------------------------------------------------------------------
PREVIEW_PX = 800   # long side; sharp on a ~400 px tile at 2x


def make_preview(data, px=PREVIEW_PX):
    """WebP preview, long side px. Keeps real transparency (cut-outs)."""
    import io
    from PIL import Image
    im = Image.open(io.BytesIO(data))
    im.draft("RGB", (px, px))   # JPEG: decode at reduced size, much faster
    has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
    im = im.convert("RGBA" if has_alpha else "RGB")
    im.thumbnail((px, px), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, "WEBP", quality=80, method=4)
    return out.getvalue()


def upload_generated(data, mime, path_hint):
    """upload_bytes() for generated images: unique key, long-lived caching and,
    for images, a preview. The preview is best-effort and never loses the image."""
    key = f"{path_hint}-{uuid.uuid4().hex[:12]}"
    client = _get_client()
    client.put_object(Bucket=SUPABASE_BUCKET, Key=key, Body=data,
                      ContentType=mime or "application/octet-stream",
                      CacheControl=ICONGEN_CACHE_CONTROL)
    if (mime or "").startswith("image/"):
        try:
            client.put_object(Bucket=SUPABASE_BUCKET, Key=thumb_key(key),
                              Body=make_preview(data), ContentType="image/webp",
                              CacheControl=ICONGEN_CACHE_CONTROL)
        except Exception as e:
            print(f"[imagen] preview failed for {key}: {e}")
    return public_url(key)


def ensure_preview(url):
    """Make the preview for an image saved before previews existed. Returns the
    preview URL, or None if the URL is not one of this bucket's images."""
    key = key_from_url(url)
    if not key or key.startswith("thumbs/") or not key.startswith("generated/"):
        return None
    client = _get_client()
    tkey = thumb_key(key)
    try:
        client.head_object(Bucket=SUPABASE_BUCKET, Key=tkey)
        return public_url(tkey)   # someone else already made it
    except Exception:
        pass
    obj = client.get_object(Bucket=SUPABASE_BUCKET, Key=key)
    data = obj["Body"].read()
    client.put_object(Bucket=SUPABASE_BUCKET, Key=tkey, Body=make_preview(data),
                      ContentType="image/webp", CacheControl=ICONGEN_CACHE_CONTROL)
    return public_url(tkey)
