"""Sends e-mail through Brevo's HTTPS API (works on Render's free plan, which blocks SMTP).

Uses only the Python standard library. Never logs the API key, addresses or message text.
"""
import json
import logging
import urllib.error
import urllib.request
from html import escape

from app.core import config

logger = logging.getLogger("smart_inventory.email")


def send_email(to_email: str, to_name: str | None, subject: str, text: str, html: str) -> bool:
    """Returns True if the provider accepted the message. Never raises."""
    payload = {
        "sender": {"name": config.EMAIL_FROM_NAME, "email": config.EMAIL_FROM_ADDRESS},
        "to": [{"email": to_email, "name": (to_name or to_email)[:100]}],
        "subject": subject,
        "textContent": text,
        "htmlContent": html,
    }
    request = urllib.request.Request(
        config.BREVO_API_URL,
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={
            "api-key": config.BREVO_API_KEY,
            "accept": "application/json",
            "content-type": "application/json",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            accepted = 200 <= response.status < 300
    except urllib.error.HTTPError as exc:
        logger.error("E-mail provider rejected the message (HTTP %s)", exc.code)
        return False
    except Exception as exc:  # noqa: BLE001
        logger.error("E-mail could not be sent (%s)", type(exc).__name__)
        return False
    if not accepted:
        logger.error("E-mail provider did not accept the message")
    return accepted


def build_reset_email(name: str | None, link: str, minutes: int) -> tuple[str, str, str]:
    """(subject, plain-text body, html body)"""
    who = (name or "").strip() or "there"
    subject = "Reset your Smart Inventory password"
    text = (
        f"Hi {who},\n\n"
        "We received a request to reset the password for your Smart Inventory account.\n\n"
        f"Choose a new password here (the link works once and expires in {minutes} minutes):\n"
        f"{link}\n\n"
        "If you did not ask for this, you can ignore this e-mail. Your password will not change.\n\n"
        "Smart Inventory"
    )
    html = (
        '<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;color:#0f172a">'
        '<h2 style="color:#16a34a;margin-bottom:8px">Smart Inventory</h2>'
        f"<p>Hi {escape(who)},</p>"
        "<p>We received a request to reset the password for your Smart Inventory account.</p>"
        f'<p><a href="{escape(link, quote=True)}" style="display:inline-block;background:#16a34a;color:#ffffff;'
        'text-decoration:none;padding:12px 20px;border-radius:10px;font-weight:bold">Choose a new password</a></p>'
        f"<p style=\"font-size:13px;color:#475569\">The link works once and expires in {minutes} minutes. "
        "If the button does not work, copy this address into your browser:<br>"
        f'<span style="word-break:break-all">{escape(link)}</span></p>'
        '<p style="font-size:13px;color:#475569">If you did not ask for this, you can ignore this e-mail. '
        "Your password will not change.</p></div>"
    )
    return subject, text, html
