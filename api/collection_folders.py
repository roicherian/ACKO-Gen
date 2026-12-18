"""
Named collections ("folders") of images, per user.

A person can make as many collections as they like, name them, and put any
image from the shared library into any of them (an image can sit in several).
Like collection_store.py, rows are only bookmarks — the image itself stays in
Supabase Storage and its metadata in `history`; nothing is copied.

(The older single flat list in collection_store.py is kept and shown as the
"Saved" collection, so nothing anyone already saved is lost.)
"""
import time
import uuid

import db

MAX_NAME_LEN = 40
MAX_FOLDERS_PER_USER = 100


def init_db():
    conn = db.get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS collection_folders (
            id         TEXT   PRIMARY KEY,
            email      TEXT   NOT NULL,
            name       TEXT   NOT NULL,
            created_at BIGINT NOT NULL
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_collection_folders_email ON collection_folders(email, created_at)")
    conn.execute("""
        CREATE TABLE IF NOT EXISTS collection_folder_items (
            folder_id TEXT   NOT NULL,
            item_id   TEXT   NOT NULL,
            added_at  BIGINT NOT NULL,
            PRIMARY KEY (folder_id, item_id)
        )
    """)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_collection_folder_items_item ON collection_folder_items(item_id)")
    conn.commit()


def clean_name(name):
    return " ".join(str(name or "").split())[:MAX_NAME_LEN].strip()


def _owned(conn, email, folder_id):
    row = conn.execute(
        "SELECT id, name FROM collection_folders WHERE id = %s AND lower(email) = lower(%s)",
        (folder_id, email),
    ).fetchone()
    if row is None:
        raise ValueError("No such collection.")
    return row


def _name_taken(conn, email, name, except_id=None):
    rows = conn.execute(
        "SELECT id FROM collection_folders WHERE lower(email) = lower(%s) AND lower(name) = lower(%s)",
        (email, name),
    ).fetchall()
    return any(r["id"] != except_id for r in rows)


def list_for(email):
    """This person's collections, oldest first, each with its image ids (newest-added first)."""
    conn = db.get_conn()
    folders = conn.execute(
        "SELECT id, name, created_at FROM collection_folders WHERE lower(email) = lower(%s) ORDER BY created_at ASC",
        (email,),
    ).fetchall()
    out = []
    for f in folders:
        items = conn.execute(
            "SELECT item_id FROM collection_folder_items WHERE folder_id = %s ORDER BY added_at DESC",
            (f["id"],),
        ).fetchall()
        out.append({"id": f["id"], "name": f["name"], "createdAt": f["created_at"], "itemIds": [i["item_id"] for i in items]})
    return out


def create(email, name):
    name = clean_name(name)
    if not name:
        raise ValueError("Give the collection a name.")
    conn = db.get_conn()
    count = conn.execute("SELECT count(*) AS n FROM collection_folders WHERE lower(email) = lower(%s)", (email,)).fetchone()["n"]
    if count >= MAX_FOLDERS_PER_USER:
        raise ValueError(f"You can have up to {MAX_FOLDERS_PER_USER} collections.")
    if _name_taken(conn, email, name):
        raise ValueError(f'You already have a collection called "{name}".')
    folder_id = uuid.uuid4().hex
    created_at = int(time.time() * 1000)
    conn.execute(
        "INSERT INTO collection_folders (id, email, name, created_at) VALUES (%s, %s, %s, %s)",
        (folder_id, email, name, created_at),
    )
    conn.commit()
    return {"id": folder_id, "name": name, "createdAt": created_at, "itemIds": []}


def rename(email, folder_id, name):
    name = clean_name(name)
    if not name:
        raise ValueError("Give the collection a name.")
    conn = db.get_conn()
    _owned(conn, email, folder_id)
    if _name_taken(conn, email, name, except_id=folder_id):
        raise ValueError(f'You already have a collection called "{name}".')
    conn.execute("UPDATE collection_folders SET name = %s WHERE id = %s", (name, folder_id))
    conn.commit()
    return name


def delete(email, folder_id):
    """Deletes the collection only — the images stay in the Gallery."""
    conn = db.get_conn()
    _owned(conn, email, folder_id)
    conn.execute("DELETE FROM collection_folder_items WHERE folder_id = %s", (folder_id,))
    conn.execute("DELETE FROM collection_folders WHERE id = %s", (folder_id,))
    conn.commit()


def add_items(email, folder_id, item_ids):
    conn = db.get_conn()
    _owned(conn, email, folder_id)
    now = int(time.time() * 1000)
    for i, item_id in enumerate([str(x).strip() for x in (item_ids or []) if str(x).strip()][:500]):
        conn.execute(
            "INSERT INTO collection_folder_items (folder_id, item_id, added_at) VALUES (%s, %s, %s) "
            "ON CONFLICT (folder_id, item_id) DO NOTHING",
            (folder_id, item_id, now + i),
        )
    conn.commit()


def remove_item(email, folder_id, item_id):
    conn = db.get_conn()
    _owned(conn, email, folder_id)
    conn.execute("DELETE FROM collection_folder_items WHERE folder_id = %s AND item_id = %s", (folder_id, str(item_id)))
    conn.commit()


def remove_item_everywhere(item_id):
    """When a history row is deleted, drop it from every collection."""
    conn = db.get_conn()
    conn.execute("DELETE FROM collection_folder_items WHERE item_id = %s", (item_id,))
    conn.commit()
