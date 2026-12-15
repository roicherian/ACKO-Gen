"""
Icongen v2 only: review state and library edits that the shared tables don't
hold. Additive: two new tables, nothing else in the database changes.

icongen_state     one row per icon a maker used (downloaded or saved to a
                  collection) and whether the curator rejected it. The Review
                  queue is built from this, so experiments nobody used never
                  reach it.
icongen_library   the curator's edits to a library visual's name, category and
                  search words, layered over icongen/library.json (Vercel's
                  file system is read-only, so edits can't go in the file).
"""
import threading
import time

import db

_ready = False
# Two first requests at once would both run CREATE TABLE; Postgres rejects the
# second (duplicate type), so table setup runs one thread at a time.
_lock = threading.Lock()


def init_db():
    global _ready
    if _ready:
        return
    with _lock:
        if _ready:
            return
        try:
            _create_tables()
        except Exception:
            # Another server (e.g. a second Vercel instance) made them at the
            # same moment. Clear the failed transaction and check once more.
            db.get_conn().rollback()
            _create_tables()


def _create_tables():
    global _ready
    conn = db.get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS icongen_state (
            history_id  TEXT PRIMARY KEY,
            used_at     BIGINT,
            used_how    TEXT,
            rejected_at BIGINT,
            rejected_by TEXT
        )
    """)
    conn.execute("""
        CREATE TABLE IF NOT EXISTS icongen_library (
            asset_key  TEXT PRIMARY KEY,
            name       TEXT,
            category   TEXT,
            words      TEXT,
            updated_by TEXT,
            updated_at BIGINT NOT NULL
        )
    """)
    conn.commit()
    _ready = True


def _now():
    return int(time.time() * 1000)


def mark_used(history_id, how):
    """First use wins: the queue shows when it first reached the curator."""
    init_db()
    how = "collection" if how == "collection" else "download"
    conn = db.get_conn()
    conn.execute(
        "INSERT INTO icongen_state (history_id, used_at, used_how) VALUES (%s, %s, %s) "
        "ON CONFLICT (history_id) DO UPDATE SET used_at = COALESCE(icongen_state.used_at, EXCLUDED.used_at), "
        "used_how = COALESCE(icongen_state.used_how, EXCLUDED.used_how)",
        (history_id, _now(), how),
    )
    conn.commit()


def set_rejected(history_id, rejected, by_email):
    init_db()
    conn = db.get_conn()
    if rejected:
        conn.execute(
            "INSERT INTO icongen_state (history_id, rejected_at, rejected_by) VALUES (%s, %s, %s) "
            "ON CONFLICT (history_id) DO UPDATE SET rejected_at = EXCLUDED.rejected_at, "
            "rejected_by = EXCLUDED.rejected_by",
            (history_id, _now(), by_email),
        )
    else:
        conn.execute(
            "UPDATE icongen_state SET rejected_at = NULL, rejected_by = NULL WHERE history_id = %s",
            (history_id,),
        )
    conn.commit()


def all_state():
    init_db()
    rows = db.get_conn().execute(
        "SELECT history_id, used_at, used_how, rejected_at FROM icongen_state"
    ).fetchall()
    return {
        r["history_id"]: {"usedAt": r["used_at"], "usedHow": r["used_how"], "rejectedAt": r["rejected_at"]}
        for r in rows
    }


def library_edits():
    init_db()
    rows = db.get_conn().execute(
        "SELECT asset_key, name, category, words FROM icongen_library"
    ).fetchall()
    return {r["asset_key"]: {"name": r["name"], "category": r["category"], "words": r["words"]} for r in rows}


def save_library_edit(asset_key, name, category, words, by_email):
    init_db()
    conn = db.get_conn()
    conn.execute(
        "INSERT INTO icongen_library (asset_key, name, category, words, updated_by, updated_at) "
        "VALUES (%s, %s, %s, %s, %s, %s) ON CONFLICT (asset_key) DO UPDATE SET "
        "name = EXCLUDED.name, category = EXCLUDED.category, words = EXCLUDED.words, "
        "updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at",
        (asset_key, name[:120], category[:40], words[:500], by_email, _now()),
    )
    conn.commit()
