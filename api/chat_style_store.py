"""
Per-chat visual style for Imagen chats ("chat-level visual consistency").

One row per chat (keyed by the same session id the `history` table stores in
`session_id`). It holds what the browser needs to keep every image in a chat
looking like one photography campaign:

  - profile_json: the structured Visual Style Profile measured from the chat's
    first image (exposure, contrast, colour grade, palette, light direction,
    depth of field…) plus the drift-limited running values.
  - refs_json: the chat's reference collection — the anchor image, images the
    user added by hand, and the chat's own generations that best match the
    anchor. Each entry is {id, src, role, stats, ts}; `src` is a public image
    URL, or a small data: URI for an image the user uploaded directly.
  - enabled: the per-chat on/off switch.

Images themselves are not copied here — generated ones already live in
Supabase Storage. Mirrors collection_store.py's pattern.
"""
import json
import time

import db

# Upper bound on what one chat may store — the browser keeps far less (an
# anchor, a few hand-added images and a short list of candidates), so this
# only guards against a runaway or malicious payload.
MAX_REFS = 12
MAX_PAYLOAD_CHARS = 3_000_000


def init_db():
    conn = db.get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS chat_styles (
            session_id   TEXT PRIMARY KEY,
            email        TEXT NOT NULL DEFAULT '',
            enabled      BOOLEAN NOT NULL DEFAULT TRUE,
            profile_json TEXT,
            refs_json    TEXT,
            updated_at   BIGINT NOT NULL
        )
    """)
    conn.commit()


def get(session_id):
    session_id = (session_id or "").strip()[:80]
    if not session_id:
        return None
    row = db.get_conn().execute(
        "SELECT * FROM chat_styles WHERE session_id = %s", (session_id,)
    ).fetchone()
    if row is None:
        return None
    try:
        profile = json.loads(row["profile_json"]) if row["profile_json"] else None
    except ValueError:
        profile = None
    try:
        refs = json.loads(row["refs_json"]) if row["refs_json"] else []
    except ValueError:
        refs = []
    return {
        "sessionId": row["session_id"],
        "email": row["email"],
        "enabled": bool(row["enabled"]),
        "profile": profile,
        "refs": refs if isinstance(refs, list) else [],
        "updatedAt": row["updated_at"],
    }


def save(session_id, email, enabled=True, profile=None, refs=None):
    """Upsert one chat's style. Raises ValueError on bad input."""
    session_id = (session_id or "").strip()[:80]
    if not session_id:
        raise ValueError("session_id is required")
    refs = refs if isinstance(refs, list) else []
    if len(refs) > MAX_REFS:
        raise ValueError(f"At most {MAX_REFS} references per chat.")
    profile_json = json.dumps(profile) if isinstance(profile, dict) else None
    refs_json = json.dumps(refs)
    if len(refs_json) + len(profile_json or "") > MAX_PAYLOAD_CHARS:
        raise ValueError("Chat style is too large — remove an uploaded reference.")
    now = int(time.time() * 1000)
    conn = db.get_conn()
    conn.execute(
        "INSERT INTO chat_styles (session_id, email, enabled, profile_json, refs_json, updated_at) "
        "VALUES (%s, %s, %s, %s, %s, %s) "
        "ON CONFLICT (session_id) DO UPDATE SET enabled = EXCLUDED.enabled, "
        "profile_json = EXCLUDED.profile_json, refs_json = EXCLUDED.refs_json, "
        "updated_at = EXCLUDED.updated_at",
        (session_id, email or "", bool(enabled), profile_json, refs_json, now),
    )
    conn.commit()
    return now
