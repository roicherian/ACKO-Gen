"""
Icongen only: delete generations nobody approved once they are older than
blob_store.ICONGEN_DRAFT_DAYS (30 days). Rejected visuals are simply
unapproved, so they go the same way.

What goes: the image, its thumbnail and its history row. What never goes:
anything approved, anything someone saved to a collection, and anything
outside generated/icon-* (the style03/ library is never touched).

Runs daily from Vercel cron (GET /api/icongen/cleanup, see main.py and
vercel.json) and by hand with scripts/icongen_cleanup.py. Each run does a
bounded batch so it fits the 10 s function limit; the next run picks up
the rest.
"""
import time

import blob_store
import db

BATCH = 40
TIME_BUDGET_S = 7.0


def expired_drafts(limit=BATCH, now_ms=None):
    now_ms = now_ms or int(time.time() * 1000)
    cutoff = now_ms - blob_store.ICONGEN_DRAFT_DAYS * 86400 * 1000
    rows = db.get_conn().execute(
        "SELECT id, image_url, created_at FROM history "
        "WHERE kind = 'icon' AND NOT approved AND created_at < %s "
        "AND id NOT IN (SELECT item_id FROM collections) "
        "ORDER BY created_at ASC LIMIT %s",
        (cutoff, int(limit)),
    ).fetchall()
    out = []
    for r in rows:
        key = blob_store.key_from_url(r["image_url"])
        # Belt and braces: only ever delete generation keys.
        if key and key.startswith("generated/icon-"):
            out.append({"id": r["id"], "key": key, "created_at": r["created_at"]})
    return out


def run(dry_run=False, limit=BATCH, time_budget_s=TIME_BUDGET_S):
    started = time.time()
    todo = expired_drafts(limit)
    if dry_run:
        return {"dry_run": True, "would_delete": len(todo), "keys": [t["key"] for t in todo]}
    conn = db.get_conn()
    deleted, failed = 0, 0
    for t in todo:
        if time.time() - started > time_budget_s:
            break
        try:
            blob_store.delete_icongen_key(t["key"])
        except Exception as e:
            print(f"[icongen-cleanup] could not delete {t['key']}: {e}")
            failed += 1
            continue
        conn.execute("DELETE FROM history WHERE id = %s AND NOT approved", (t["id"],))
        conn.commit()
        deleted += 1
    return {"deleted": deleted, "failed": failed, "remaining_in_batch": len(todo) - deleted - failed}
