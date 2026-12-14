"""
Icongen only: delete generations nobody approved once they are older than
blob_store.ICONGEN_DRAFT_DAYS (30 days). Rejected visuals are simply
unapproved, so they go the same way.

What goes: the image, its thumbnail and its history row. What never goes:
anything approved, anything someone saved to a collection, and anything
outside generated/icon-* (the style03/ library is never touched).

The 30 days count from launch, not from when a draft was made: the first
live (non-dry) run records its time in icongen_cleanup_state, and nothing
is deleted until 30 days after that. Drafts made before launch therefore
get the full 30 days too. Dry runs never record the launch.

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


DAY_MS = 86400 * 1000


def _launch_ms(record=False, now_ms=None):
    """When the cleanup went live (ms), or None if no live run has happened.
    With record=True, the first call stores now as the launch time."""
    conn = db.get_conn()
    conn.execute(
        "CREATE TABLE IF NOT EXISTS icongen_cleanup_state ("
        "id INT PRIMARY KEY, started_at BIGINT NOT NULL)"
    )
    row = conn.execute("SELECT started_at FROM icongen_cleanup_state WHERE id = 1").fetchone()
    if row is None and record:
        now_ms = now_ms or int(time.time() * 1000)
        conn.execute(
            "INSERT INTO icongen_cleanup_state (id, started_at) VALUES (1, %s) "
            "ON CONFLICT (id) DO NOTHING", (now_ms,))
        row = conn.execute("SELECT started_at FROM icongen_cleanup_state WHERE id = 1").fetchone()
    conn.commit()
    return row["started_at"] if row else None


def expired_drafts(limit=BATCH, now_ms=None, launch_ms=None):
    now_ms = now_ms or int(time.time() * 1000)
    cutoff = now_ms - blob_store.ICONGEN_DRAFT_DAYS * DAY_MS
    # Nothing is old enough until 30 days after launch.
    if launch_ms is None or launch_ms > cutoff:
        return []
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


def _starts(launch_ms):
    if launch_ms is None:
        return "not started: the 30 days begin at the first live run"
    return time.strftime("%Y-%m-%d", time.gmtime((launch_ms + blob_store.ICONGEN_DRAFT_DAYS * DAY_MS) / 1000))


def run(dry_run=False, limit=BATCH, time_budget_s=TIME_BUDGET_S):
    started = time.time()
    launch = _launch_ms(record=not dry_run)
    todo = expired_drafts(limit, launch_ms=launch)
    if dry_run:
        return {"dry_run": True, "would_delete": len(todo), "deletes_from": _starts(launch),
                "keys": [t["key"] for t in todo]}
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
    return {"deleted": deleted, "failed": failed, "remaining_in_batch": len(todo) - deleted - failed,
            "deletes_from": _starts(launch)}
