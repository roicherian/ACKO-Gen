"""
Shared generation history for ACKO Image Generator.

Every generated image (web app, MCP, edits/mirrors, background-removal) is
saved to Supabase Storage by main.py's save_generated_bytes(). This module
indexes that metadata in Postgres (same database user_store.py uses) so it
can be listed and shared across every user. Images themselves live in
Supabase; the `image_url` column holds the permanent public URL directly,
since the bucket is Public — no per-read re-signing needed.

Mirrors character_store.py's pattern.
"""
import time
import uuid
import json
import datetime

import db


def init_db():
    conn = db.get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS history (
            id           TEXT PRIMARY KEY,
            email        TEXT NOT NULL DEFAULT '',
            prompt       TEXT,
            full_prompt  TEXT,
            model        TEXT,
            model_id     TEXT,
            ratio        TEXT,
            resolution   TEXT,
            kind         TEXT NOT NULL DEFAULT 'generate',
            batch_id     TEXT,
            variant_of   TEXT,
            product      TEXT,
            vehicle_json TEXT,
            image_url    TEXT NOT NULL,
            mime         TEXT NOT NULL DEFAULT 'image/png',
            approved     BOOLEAN NOT NULL DEFAULT FALSE,
            approved_by  TEXT,
            approved_at  BIGINT,
            created_at   BIGINT NOT NULL
        )
    """)
    # Existing deployments predate the approval columns — add them in place
    # rather than requiring a manual migration.
    for ddl in (
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS approved BOOLEAN NOT NULL DEFAULT FALSE",
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS approved_by TEXT",
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS approved_at BIGINT",
        # A short keyword name, set when an icon is approved into the Style 03
        # library. The prompt stays untouched as the record of what was asked
        # for; `title` is what the library shows and matches on, because a
        # whole sentence makes a poor label and a noisy match.
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS title TEXT",
        # Ties every image made in one Imagen chat (plus any edits applied
        # within it) together so Generation history can show them as one chat,
        # and flags images that came from an in-chat edit. Older rows have
        # neither, so they keep showing as one card per generation.
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS session_id TEXT",
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS is_edit BOOLEAN NOT NULL DEFAULT FALSE",
        # Editable tags (JSON list of short lowercase words). NULL = never edited, so the app keeps
        # showing the tags it derives from the prompt; an edited image stores exactly what was chosen.
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS tags TEXT",
        # Gallery category (car, bike, health, life, travel, general). NULL = never set by a person,
        # so the app keeps sorting the image from its prompt (old images get a category that way too).
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS category TEXT",
        # The reference images attached when this image was made (JSON list of
        # {kind, label, url}), so the chat and history can show them beside it.
        "ALTER TABLE history ADD COLUMN IF NOT EXISTS refs_json TEXT",
    ):
        conn.execute(ddl)
    conn.execute("CREATE INDEX IF NOT EXISTS idx_history_approved ON history(approved) WHERE approved")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_history_created_at ON history(created_at DESC)")
    conn.execute("CREATE INDEX IF NOT EXISTS idx_history_email ON history(email)")
    conn.commit()


def _row_to_dict(row):
    if row is None:
        return None
    return {
        "id": row["id"],
        "email": row["email"],
        "prompt": row["prompt"],
        "fullPrompt": row["full_prompt"],
        "model": row["model"],
        "modelId": row["model_id"],
        "ratio": row["ratio"],
        "res": row["resolution"],
        "kind": row["kind"],
        "batchId": row["batch_id"],
        "sessionId": (row["session_id"] if "session_id" in row else None) or None,
        "isEdit": bool(row["is_edit"]) if "is_edit" in row else False,
        "variantOf": row["variant_of"],
        "product": row["product"],
        "vehicle": json.loads(row["vehicle_json"]) if row["vehicle_json"] else None,
        "imageUrl": row["image_url"],
        "mime": row["mime"],
        "title": (row["title"] if "title" in row else None) or "",
        "tags": _parse_tags(row["tags"]) if "tags" in row else None,
        "category": (row["category"] if "category" in row else None) or None,
        "refs": _parse_refs(row["refs_json"]) if "refs_json" in row else [],
        "approved": bool(row["approved"]) if "approved" in row else False,
        "approvedBy": row["approved_by"] if "approved_by" in row else None,
        "ts": row["created_at"],
    }


REF_KINDS = ("style", "character", "custom", "generated", "library")


def clean_refs(refs, max_refs=16):
    """Keep only well-formed references: a known kind, a short label and a public https URL."""
    out = []
    for r in (refs if isinstance(refs, list) else []):
        if not isinstance(r, dict):
            continue
        url = str(r.get("url") or "").strip()
        kind = str(r.get("kind") or "").strip().lower()
        if not url.startswith("https://") or len(url) > 600 or kind not in REF_KINDS:
            continue
        out.append({"kind": kind, "label": str(r.get("label") or "")[:60], "url": url})
        if len(out) >= max_refs:
            break
    return out


def _parse_refs(raw):
    if not raw:
        return []
    try:
        return clean_refs(json.loads(raw))
    except Exception:
        return []


def _parse_tags(raw):
    if raw is None:
        return None
    try:
        v = json.loads(raw)
    except Exception:
        return None
    return [str(t) for t in v] if isinstance(v, list) else None


def clean_tags(tags, max_tags=12, max_len=30):
    """Lowercase, trimmed, de-duplicated, length-capped. Returns a list (possibly empty)."""
    out, seen = [], set()
    for t in (tags if isinstance(tags, list) else []):
        t = " ".join(str(t).replace("#", " ").split()).strip().lower()[:max_len]
        if t and t not in seen:
            seen.add(t)
            out.append(t)
        if len(out) >= max_tags:
            break
    return out


def set_tags(row_id, tags):
    """Replace one image's tags. Returns the cleaned list, or None if there is no such row."""
    cleaned = clean_tags(tags)
    conn = db.get_conn()
    cur = conn.execute("UPDATE history SET tags = %s WHERE id = %s", (json.dumps(cleaned), row_id))
    conn.commit()
    return cleaned if cur.rowcount > 0 else None


CATEGORIES = ("car", "bike", "health", "life", "travel", "general")


def set_category(row_id, category):
    """Set one image's Gallery category. Returns the saved value, or None if there is no such row.
    Raises ValueError for a category that isn't on the list."""
    category = str(category or "").strip().lower()
    if category not in CATEGORIES:
        raise ValueError("Pick one of: " + ", ".join(c.capitalize() for c in CATEGORIES) + ".")
    conn = db.get_conn()
    cur = conn.execute("UPDATE history SET category = %s WHERE id = %s", (category, row_id))
    conn.commit()
    return category if cur.rowcount > 0 else None


def set_title(row_id, title):
    """Rename one row. Returns False if there is no such row."""
    conn = db.get_conn()
    cur = conn.execute(
        "UPDATE history SET title = %s WHERE id = %s",
        ((title or "").strip()[:120], row_id),
    )
    conn.commit()
    return cur.rowcount > 0


def add_history_row(email, image_url, mime, kind="generate", prompt="", full_prompt="",
                     model="", model_id="", ratio="", resolution="", batch_id=None,
                     variant_of=None, product="", vehicle=None, session_id=None, is_edit=False, refs=None):
    """Indexes one generation. Always succeeds for valid input — the caller
    (main.py) wraps this in a best-effort try/except since a metadata-indexing
    hiccup must never break the actual image save that already happened."""
    row_id = uuid.uuid4().hex
    created_at = int(time.time() * 1000)
    vehicle_json = json.dumps(vehicle) if vehicle else None
    refs = clean_refs(refs)
    refs_json = json.dumps(refs) if refs else None
    conn = db.get_conn()
    conn.execute(
        "INSERT INTO history (id, email, prompt, full_prompt, model, model_id, ratio, "
        "resolution, kind, batch_id, variant_of, product, vehicle_json, image_url, mime, created_at, "
        "session_id, is_edit, refs_json) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
        (row_id, email or "", prompt or "", full_prompt or "", model or "", model_id or "",
         ratio or "", resolution or "", kind or "generate", batch_id, variant_of, product or "",
         vehicle_json, image_url, mime or "image/png", created_at,
         (str(session_id)[:80] if session_id else None), bool(is_edit), refs_json),
    )
    conn.commit()
    return row_id


def list_history(limit=150, before_ts=None, email=None):
    """Most-recent-first page. before_ts (exclusive, epoch ms) is the cursor
    for 'load more' — matches how ts is already epoch-ms everywhere client-side.
    With `email`, only that person's rows — so a busy team's newest rows can't push
    someone's own generations out of the page they get back."""
    conn = db.get_conn()
    if email:
        if before_ts:
            rows = conn.execute(
                "SELECT * FROM history WHERE lower(email) = lower(%s) AND created_at < %s ORDER BY created_at DESC LIMIT %s",
                (email, before_ts, limit),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM history WHERE lower(email) = lower(%s) ORDER BY created_at DESC LIMIT %s",
                (email, limit),
            ).fetchall()
        return [_row_to_dict(r) for r in rows]
    if before_ts:
        rows = conn.execute(
            "SELECT * FROM history WHERE created_at < %s ORDER BY created_at DESC LIMIT %s",
            (before_ts, limit),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM history ORDER BY created_at DESC LIMIT %s", (limit,)
        ).fetchall()
    return [_row_to_dict(r) for r in rows]


def get_history_row(row_id):
    conn = db.get_conn()
    row = conn.execute("SELECT * FROM history WHERE id = %s", (row_id,)).fetchone()
    return _row_to_dict(row)


def delete_history_row(row_id):
    """Raises ValueError for an unknown id — callers turn that into a 404,
    same convention as character_store.delete_character."""
    conn = db.get_conn()
    row = conn.execute("SELECT id FROM history WHERE id = %s", (row_id,)).fetchone()
    if row is None:
        raise ValueError(f"No such history item: {row_id}")
    conn.execute("DELETE FROM history WHERE id = %s", (row_id,))
    conn.commit()


def count_today(email, kind=None):
    """Count of this email's generations since midnight UTC today — backs the
    per-person daily generation cap. Reuses the existing history table rather
    than a separate counter, since every successful generation already lands
    a row here. Note: a request for N images fires N create-calls that each
    check this count before any of them finish and get logged, so someone
    right at the boundary could exceed the cap by up to N-1 in one batch —
    an acceptable bit of slack for an internal-tool quota, not a hard SLA.

    `kind`, if given, restricts the count to that history kind (e.g.
    "animate" — video generations get their own separate daily cap from
    image generations, since they cost meaningfully more per call)."""
    start_of_day_ms = int(
        datetime.datetime.utcnow()
        .replace(hour=0, minute=0, second=0, microsecond=0)
        .timestamp() * 1000
    )
    conn = db.get_conn()
    if kind:
        row = conn.execute(
            "SELECT COUNT(*) as c FROM history WHERE email = %s AND created_at >= %s AND kind = %s",
            (email, start_of_day_ms, kind),
        ).fetchone()
    else:
        row = conn.execute(
            "SELECT COUNT(*) as c FROM history WHERE email = %s AND created_at >= %s",
            (email, start_of_day_ms),
        ).fetchone()
    return row["c"]


def set_approved(history_id, approved, admin_email=""):
    """Mark a generated image as an approved, reusable asset (or un-mark it).

    Approval is what promotes a generation into the Style 03 library, so it is
    admin-only at the route level — see /admin/history/approve in main.py.
    """
    history_id = (history_id or "").strip()
    if not history_id:
        raise ValueError("history id is required")
    conn = db.get_conn()
    now = int(time.time() * 1000) if approved else None
    cur = conn.execute(
        "UPDATE history SET approved = %s, approved_by = %s, approved_at = %s WHERE id = %s",
        (bool(approved), (admin_email or "") if approved else None, now, history_id),
    )
    conn.commit()
    return cur.rowcount > 0


def list_approved(limit=200, kind=None):
    """Approved assets, newest first — the pool the Style 03 library draws on."""
    conn = db.get_conn()
    if kind:
        cur = conn.execute(
            "SELECT * FROM history WHERE approved AND kind = %s ORDER BY created_at DESC LIMIT %s",
            (kind, int(limit)),
        )
    else:
        cur = conn.execute(
            "SELECT * FROM history WHERE approved ORDER BY created_at DESC LIMIT %s",
            (int(limit),),
        )
    return [_row_to_dict(r) for r in cur.fetchall()]
