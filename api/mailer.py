"""
Tiny SMTP mailer (stdlib only) used to email new feedback to the tool owner.

Configured entirely by environment variables, so nothing secret lives in the repo:
  SMTP_HOST, SMTP_PORT (default 587), SMTP_USER, SMTP_PASSWORD, SMTP_FROM (default SMTP_USER)
  FEEDBACK_EMAIL_TO  — who gets the feedback (default roy.cherian@acko.tech)

Sending is best-effort: it never raises, so feedback is always saved even if mail is down or not configured.
"""
import os
import smtplib
import ssl
from email.message import EmailMessage

DEFAULT_FEEDBACK_TO = "roy.cherian@acko.tech"


def mail_configured():
    return bool(os.environ.get("SMTP_HOST") and os.environ.get("SMTP_USER") and os.environ.get("SMTP_PASSWORD"))


def send_mail(to, subject, body, reply_to=None):
    """Returns (ok, note). Never raises."""
    if not mail_configured():
        return False, "SMTP is not configured (set SMTP_HOST, SMTP_USER, SMTP_PASSWORD)"
    host = os.environ["SMTP_HOST"]
    user = os.environ["SMTP_USER"]
    password = os.environ["SMTP_PASSWORD"]
    sender = os.environ.get("SMTP_FROM") or user
    try:
        port = int(os.environ.get("SMTP_PORT") or 587)
    except ValueError:
        port = 587
    msg = EmailMessage()
    msg["From"] = sender
    msg["To"] = to
    msg["Subject"] = subject
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(body)
    try:
        ctx = ssl.create_default_context()
        if port == 465:
            with smtplib.SMTP_SSL(host, port, timeout=12, context=ctx) as s:
                s.login(user, password)
                s.send_message(msg)
        else:
            with smtplib.SMTP(host, port, timeout=12) as s:
                s.starttls(context=ctx)
                s.login(user, password)
                s.send_message(msg)
        return True, "sent"
    except Exception as ex:   # mail must never break feedback
        return False, f"{type(ex).__name__}: {ex}"


def send_feedback_email(from_email, category, message):
    to = os.environ.get("FEEDBACK_EMAIL_TO") or DEFAULT_FEEDBACK_TO
    subject = f"[PixaGen feedback · {category}] from {from_email}"
    body = (
        f"New feedback on ACKO PixaGen\n\n"
        f"From: {from_email}\n"
        f"Type: {category}\n\n"
        f"{message}\n\n"
        f"— Also visible in the Admin panel → Feedback."
    )
    return send_mail(to, subject, body, reply_to=from_email)
