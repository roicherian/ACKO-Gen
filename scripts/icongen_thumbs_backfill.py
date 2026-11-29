"""
One-off (safe to re-run): give every existing Icongen image a 400px WebP
thumbnail and long-lived browser caching.

New generations already get both on upload (blob_store.upload_icongen); this
covers everything uploaded before that. Only touches the Icongen bucket's
style03/ (library) and generated/ (gallery) objects that are still in use.

    set -a && . ./.env && set +a && /usr/bin/python3 scripts/icongen_thumbs_backfill.py [--dry-run]
"""
import json
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "api"))
import blob_store  # noqa: E402
import db  # noqa: E402

ROOT = os.path.join(os.path.dirname(__file__), "..")


def keys_in_use():
    keys = set()
    manifest = json.load(open(os.path.join(ROOT, "style03_asset_manifest.json")))
    for group, entries in manifest.items():
        if group.startswith("_") or not isinstance(entries, dict):
            continue
        for v in entries.values():
            k = blob_store.key_from_url((v or {}).get("ref", ""))
            if k:
                keys.add(k)
    for row in db.get_conn().execute("SELECT image_url FROM history WHERE kind = 'icon'").fetchall():
        k = blob_store.key_from_url(row["image_url"])
        if k:
            keys.add(k)
    return keys


def existing_keys(client, bucket):
    found, token = set(), None
    while True:
        kw = dict(Bucket=bucket, MaxKeys=1000)
        if token:
            kw["ContinuationToken"] = token
        r = client.list_objects_v2(**kw)
        found.update(o["Key"] for o in r.get("Contents", []))
        if not r.get("IsTruncated"):
            return found
        token = r["NextContinuationToken"]


def main(dry_run):
    client, bucket = blob_store._get_client(), blob_store.SUPABASE_BUCKET
    present = existing_keys(client, bucket)
    todo = sorted(k for k in keys_in_use() if k in present)
    made = cached = failed = 0
    for i, key in enumerate(todo, 1):
        try:
            head = client.head_object(Bucket=bucket, Key=key)
            mime = head.get("ContentType") or "image/png"
            need_thumb = blob_store.thumb_key(key) not in present
            need_cache = head.get("CacheControl") != blob_store.ICONGEN_CACHE_CONTROL
            if dry_run:
                print(f"[{i}/{len(todo)}] {key}: thumb={'make' if need_thumb else 'ok'} cache={'set' if need_cache else 'ok'}")
                continue
            if need_thumb:
                data = client.get_object(Bucket=bucket, Key=key)["Body"].read()
                client.put_object(Bucket=bucket, Key=blob_store.thumb_key(key),
                                  Body=blob_store.make_thumbnail(data), ContentType="image/webp",
                                  CacheControl=blob_store.ICONGEN_CACHE_CONTROL)
                made += 1
            if need_cache:
                # Copy onto itself to change the header; the bytes and URL stay the same.
                client.copy_object(Bucket=bucket, Key=key, CopySource={"Bucket": bucket, "Key": key},
                                   MetadataDirective="REPLACE", ContentType=mime,
                                   CacheControl=blob_store.ICONGEN_CACHE_CONTROL)
                cached += 1
            print(f"[{i}/{len(todo)}] {key} done")
        except Exception as e:
            failed += 1
            print(f"[{i}/{len(todo)}] {key} FAILED: {e}")
    print(f"\n{len(todo)} images: {made} thumbnails made, {cached} set to cache, {failed} failed")


if __name__ == "__main__":
    main("--dry-run" in sys.argv)
