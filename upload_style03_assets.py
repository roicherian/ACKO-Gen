#!/usr/bin/env python3
"""
Uploads the ACKO Style 03 reference library to Supabase Storage.

Two sets:
  core/      the Style 03 benchmark references (Core Reference Manifest)
  semantic/  the approved semantic badge set (HARD RULE 14 — locked designs)

Each source PNG is uploaded twice:
  <name>.png       the original, as the archival/preview asset
  <name>@1k.png    a max-1024px copy with alpha preserved, for sending as a
                   reference image to the generation API. The originals run
                   8-17MB each, which blows past the proxy's payload limit
                   (main.py's parseApiError already special-cases a 413 from an
                   oversized reference), so the @1k copy is what Icongen attaches.

Keys are deterministic (no random suffix, unlike blob_store.upload_bytes) so the
registry can reference them by stable URL and re-running this script overwrites
rather than duplicating.

Usage:
    python3 upload_style03_assets.py --dry-run     # show what would happen
    python3 upload_style03_assets.py               # upload
Writes style03_asset_manifest.json on success.
"""
import io
import json
import os
import sys
import pathlib

SRC = pathlib.Path(os.environ.get(
    "STYLE03_SRC", pathlib.Path.home() / "Downloads" / "Visual style ref"))
PREFIX = "style03"
MAX_EDGE = 1024

# The authoritative core set ships in the ACKO_STYLE_03_GEMINI_GEM package, already
# named to match the Core Reference Manifest — prefer it over guessing from the
# loose numbered exports. Its files carry a NN_ ordering prefix we strip.
CORE_PKG = pathlib.Path(os.environ.get(
    "STYLE03_PKG",
    pathlib.Path.home() / "Downloads" / "ACKO_STYLE_03_GEMINI_GEM_v1.0.0")) / "CORE_REFERENCES"

# Fallback mapping, used only when the package folder is absent.
CORE_MAP = {
    "Canonical_Car_hatchback":        "3. Car.png",
    "Canonical_Scooter":              "4. Scooter.png",
    "Canonical_Scooter_green_badge":  "5. Scooter with green badge.png",
    "Canonical_Hospital":             "15. Hospital.png",
    "Canonical_Family_abstract":      "6. Family covered (abstract).png",
    "Canonical_Pap_smear":            "16. Pap smear.png",
    "Canonical_Xray":                 "17. X-ray.png",
    "Canonical_Blood_test":           "10. Blood test.png",
    "Canonical_Gift_box":             "8. Gift box.png",
    "Canonical_Traffic_light":        "11. Traffic light.png",
    "Canonical_Globe":                "7. Travel (abstract globe).png",
}
# Approved Style 03 subjects present in the folder but not named by the Core
# Reference Manifest — uploaded as application references, not core benchmarks.
EXTRA_MAP = {
    "Reference_Family":               "1. Family.png",
    "Reference_Maternity":            "2. Maternity not covered.png",
    "Reference_Baggage":              "9. Baggage missing.png",
    "Reference_Money_coins":          "12. Money:coins.png",
    "Reference_Cash_wallet":          "13. Cash wallet.png",
    "Reference_Insurance_policies":   "14. Insurance policies.png",
    "Reference_Premium_increase":     "18. Increase insuranse premium.png",
}
MISSING = []  # resolved: the package supplies Man and Woman


def downscale(raw):
    """Max-1024px copy, alpha preserved. Returns None if Pillow is unavailable."""
    try:
        from PIL import Image
    except ImportError:
        return None
    im = Image.open(io.BytesIO(raw))
    im = im.convert("RGBA")
    if max(im.size) > MAX_EDGE:
        ratio = MAX_EDGE / max(im.size)
        im = im.resize((round(im.width * ratio), round(im.height * ratio)), Image.LANCZOS)
    out = io.BytesIO()
    im.save(out, format="PNG", optimize=True)
    return out.getvalue()


def collect():
    """[(key, source_path, kind)] for everything to upload."""
    items = []
    core_done = set()
    if CORE_PKG.is_dir():
        for src in sorted(CORE_PKG.glob("*.png")):
            name = src.stem.split("_", 1)[1] if src.stem[:2].isdigit() else src.stem
            items.append((f"{PREFIX}/core/{name}", src, "core"))
            core_done.add(name)
        print(f"core set from package: {len(core_done)} files")
    for name, fname in {**CORE_MAP, **EXTRA_MAP}.items():
        if name in core_done:
            continue
        kind = "core" if name in CORE_MAP else "reference"
        src = SRC / fname
        if not src.exists():
            print(f"  MISSING SOURCE: {fname}", file=sys.stderr)
            continue
        items.append((f"{PREFIX}/{kind}/{name}", src, kind))
    sem_dir = SRC / "Semantic"
    if sem_dir.is_dir():
        for src in sorted(sem_dir.glob("*.png")):
            slug = src.stem.strip().replace(" ", "_").replace(",", "")
            items.append((f"{PREFIX}/semantic/{slug}", src, "semantic"))
    return items


def main():
    dry = "--dry-run" in sys.argv
    # --ref-only skips the 8-17MB originals and uploads just the 1024px copies.
    # Those are the ones actually sent to the generation API anyway; the full-size
    # files stay on disk. ~14MB total instead of ~198MB.
    ref_only = "--ref-only" in sys.argv
    items = collect()
    print(f"{len(items)} assets from {SRC}")
    for m in MISSING:
        print(f"  NOTE: {m} has no source file in this folder — not uploaded.")

    if dry:
        total = sum(p.stat().st_size for _, p, _ in items)
        print(f"\nDRY RUN — would upload {len(items) * 2} objects "
              f"({len(items)} originals totalling {total / 1e6:.0f}MB, plus one @1k copy each)")
        for key, src, kind in items[:6]:
            print(f"  {key}.png  <- {src.name}  ({src.stat().st_size / 1e6:.1f}MB)")
        print(f"  … and {max(0, len(items) - 6)} more")
        return 0

    sys.path.insert(0, str(pathlib.Path(__file__).parent / "api"))
    import blob_store
    client = blob_store._get_client()          # raises a clear error if unconfigured
    bucket = blob_store.SUPABASE_BUCKET
    base = f"{blob_store.SUPABASE_PROJECT_URL.rstrip('/')}/storage/v1/object/public/{bucket}"

    manifest = {"core": {}, "reference": {}, "semantic": {}, "_missing": MISSING}
    sent = 0
    for key, src, kind in items:
        raw = src.read_bytes()
        entry = {}
        if not ref_only:
            client.put_object(Bucket=bucket, Key=f"{key}.png", Body=raw, ContentType="image/png")
            entry["original"] = f"{base}/{key}.png"
            sent += len(raw)
        small = downscale(raw)
        if small:
            client.put_object(Bucket=bucket, Key=f"{key}@1k.png", Body=small, ContentType="image/png")
            entry["ref"] = f"{base}/{key}@1k.png"
            sent += len(small)
        manifest[kind][key.rsplit("/", 1)[-1]] = entry
        print(f"  uploaded {key}")
    print(f"\n{sent / 1e6:.1f}MB uploaded")

    out = pathlib.Path(__file__).parent / "style03_asset_manifest.json"
    out.write_text(json.dumps(manifest, indent=2))
    print(f"\nWrote {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
