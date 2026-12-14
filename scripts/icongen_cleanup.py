"""
Run the Icongen 30-day draft cleanup by hand (the same code Vercel cron
runs daily). Deletes generations nobody approved that are older than 30
days: image, thumbnail, history row. The 30 days count from launch (the
first live run), so a live run here starts the clock; nothing is deleted
until 30 days after it. Never touches approved visuals, collection-saved
visuals or the style03/ library. Always try --dry-run first.

    set -a && . ./.env && set +a && /usr/bin/python3 scripts/icongen_cleanup.py [--dry-run]
"""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(__file__), "..", "api"))
import icongen_cleanup  # noqa: E402

if __name__ == "__main__":
    dry = "--dry-run" in sys.argv
    if dry:
        r = icongen_cleanup.run(dry_run=True, limit=100000)
        print(f"Deleting starts: {r['deletes_from']}")
        print(f"{r['would_delete']} drafts would be deleted now.")
        for k in r["keys"]:
            print("  ", k)
    else:
        total = 0
        while True:
            r = icongen_cleanup.run(time_budget_s=1e9)
            total += r["deleted"]
            print(r)
            if r["deleted"] == 0:
                break
        print(f"Done: {total} deleted.")
