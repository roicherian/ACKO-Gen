"""
Per-user saved collections — Icongen only.

Imagen and Vehiclegen keep their collections in the browser's localStorage,
exactly as before. Icongen's move here so a designer's saved icons follow
their login instead of the machine they happened to be sitting at.

A row is only a bookmark: who saved which history row, plus the title shown
if that row is later deleted. The image itself already lives in Supabase
Storage and its metadata in `history` — nothing is copied.
"""
import time

import db


def init_db():
    conn = db.get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS collections (
            email        TEXT   NOT NULL,
            item_id      TEXT   NOT NULL,
            cached_title TEXT,
            cached_ts    BIGINT,
            created_at   BIGINT NOT NULL,
            PRIMARY KEY (email, item_id)
        )
    """)
    conn.execute(
        "CREATE INDEX IF NOT EXISTS idx_collections_email "
        "ON collections(email, created_at DESC)"
    )
    conn.commit()


def list_for(email):
    """This person's saved refs, newest-saved first. Shape matches the thin
    {id, cachedTitle, cachedTs} ref the browser store already used, so the
    gallery's resolve-against-history rendering needs no changes."""
    cur = db.get_conn().execute(
        "SELECT item_id, cached_title, cached_ts FROM collections "
        "WHERE email = %s ORDER BY created_at DESC",
        (email,),
    )
    return [
        {
            "id": r["item_id"],
            "cachedTitle": r["cached_title"] or "",
            "cachedTs": r["cached_ts"],
        }
        for r in cur.fetchall()
    ]


def add(email, item_id, cached_title="", cached_ts=None):
    conn = db.get_conn()
    conn.execute(
        "INSERT INTO collections (email, item_id, cached_title, cached_ts, created_at) "
        "VALUES (%s, %s, %s, %s, %s) "
        "ON CONFLICT (email, item_id) DO NOTHING",
        (email, item_id, cached_title or "", cached_ts, int(time.time() * 1000)),
    )
    conn.commit()


def remove(email, item_id):
    conn = db.get_conn()
    conn.execute(
        "DELETE FROM collections WHERE email = %s AND item_id = %s",
        (email, item_id),
    )
    conn.commit()


def clear(email):
    conn = db.get_conn()
    conn.execute("DELETE FROM collections WHERE email = %s", (email,))
    conn.commit()


def remove_item_everywhere(item_id):
    """Called when a history row is deleted — drops it from everyone's saves
    so nobody is left with a bookmark to a row that no longer exists."""
    conn = db.get_conn()
    conn.execute("DELETE FROM collections WHERE item_id = %s", (item_id,))
    conn.commit()
