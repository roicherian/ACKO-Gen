"""
User feedback for ACKO Image Generator.

Any signed-in user can submit feedback; every Admin sees the full shared
list in the Admin panel, which is the durable record (Postgres, same
pattern as history_store.py / db.py). On submit, main.py also emails a copy
to the tool owner through mailer.py when SMTP is configured.
"""
import time
import uuid

import db


def init_db():
    conn = db.get_conn()
    conn.execute("""
        CREATE TABLE IF NOT EXISTS feedback (
            id         TEXT PRIMARY KEY,
            email      TEXT NOT NULL,
            category   TEXT NOT NULL DEFAULT 'other',
            message    TEXT NOT NULL,
            created_at BIGINT NOT NULL,
            resolved   BOOLEAN NOT NULL DEFAULT FALSE
        )
    """)
    conn.execute("ALTER TABLE feedback ADD COLUMN IF NOT EXISTS rating INTEGER")   # 1-5 stars; NULL on older feedback
    conn.execute("CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback(created_at DESC)")
    conn.commit()


VALID_CATEGORIES = ("bug", "idea", "other")


def _row_to_dict(row):
    if row is None:
        return None
    return {
        "id": row["id"],
        "email": row["email"],
        "category": row["category"],
        "message": row["message"],
        "rating": row.get("rating") if hasattr(row, "get") else None,
        "createdAt": row["created_at"],
        "resolved": row["resolved"],
    }


def create_feedback(email, message, category="other", rating=None):
    """Needs a star rating (1-5) or a written note, usually both. Raises ValueError otherwise —
    the caller turns that into a 400, same convention as character_store."""
    message = (message or "").strip()
    try:
        rating = int(rating) if rating not in (None, "") else None
    except (TypeError, ValueError):
        rating = None
    if rating is not None and not 1 <= rating <= 5:
        raise ValueError("The rating must be between 1 and 5 stars.")
    if not message and rating is None:
        raise ValueError("Please rate your experience or write a note.")
    category = (category or "other").strip().lower()
    if category not in VALID_CATEGORIES:
        category = "other"
    row_id = uuid.uuid4().hex
    created_at = int(time.time() * 1000)
    conn = db.get_conn()
    conn.execute(
        "INSERT INTO feedback (id, email, category, message, created_at, resolved, rating) "
        "VALUES (%s, %s, %s, %s, %s, FALSE, %s)",
        (row_id, email, category, message[:4000], created_at, rating),
    )
    conn.commit()
    return row_id


def list_feedback():
    """Most-recent-first. Small enough (feedback, not generations) to not need paging."""
    conn = db.get_conn()
    rows = conn.execute("SELECT * FROM feedback ORDER BY created_at DESC").fetchall()
    return [_row_to_dict(r) for r in rows]


def set_resolved(feedback_id, resolved):
    conn = db.get_conn()
    row = conn.execute("SELECT id FROM feedback WHERE id = %s", (feedback_id,)).fetchone()
    if row is None:
        raise ValueError(f"No such feedback: {feedback_id}")
    conn.execute("UPDATE feedback SET resolved = %s WHERE id = %s", (bool(resolved), feedback_id))
    conn.commit()


def delete_feedback(feedback_id):
    conn = db.get_conn()
    row = conn.execute("SELECT id FROM feedback WHERE id = %s", (feedback_id,)).fetchone()
    if row is None:
        raise ValueError(f"No such feedback: {feedback_id}")
    conn.execute("DELETE FROM feedback WHERE id = %s", (feedback_id,))
    conn.commit()
