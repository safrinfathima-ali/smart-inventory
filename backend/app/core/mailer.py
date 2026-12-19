"""Sends e-mail through Brevo's HTTPS API (works on Render's free plan, which blocks SMTP).

Uses only the Python standard library. Never logs the API key, addresses or message text.
"""
import json
import logging
import re
import urllib.error
import urllib.request
from html import escape

from app.core import config

logger = logging.getLogger("smart_inventory.email")


_EMAIL_PATTERN = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")


def _safe_reason(body: bytes) -> str:
    """Brevo's own explanation of a failure, made safe to put in a log.

    Brevo answers errors with JSON like {"code": "unauthorized", "message": "..."}.
    E-mail addresses and the API key are removed, line breaks are removed and the
    text is shortened, so nothing private or confusing can reach the logs.
    """
    text = body[:2000].decode("utf-8", "replace")
    try:
        data = json.loads(text)
        text = f"code={data.get('code', '?')} message={data.get('message', '')}"
    except Exception:  # noqa: BLE001
        text = f"body={text}"
    text = _EMAIL_PATTERN.sub("<email>", text)
    if config.BREVO_API_KEY:
        text = text.replace(config.BREVO_API_KEY, "<key>")
    return " ".join(text.split())[:300]


def describe_api_key() -> tuple[str, str]:
    """(log level, text) saying whether the configured key LOOKS like a Brevo API key.

    Only the public prefix and the length are shown, never the key itself.
    """
    key = config.BREVO_API_KEY
    if key.startswith("xkeysib-"):
        return "info", f"BREVO_API_KEY looks like an API v3 key (starts with xkeysib-, {len(key)} characters)."
    if key.startswith("xsmtpsib-"):
        return "error", (
            "BREVO_API_KEY is an SMTP key (starts with xsmtpsib-). The e-mail web API needs an "
            "API key that starts with xkeysib- (Brevo > SMTP & API > API Keys tab)."
        )
    return "warning", (
        f"BREVO_API_KEY does not start with xkeysib- ({len(key)} characters). "
        "Check that you pasted an API v3 key, with no extra characters."
    )


def send_email_detailed(to_email: str, to_name: str | None, subject: str, text: str, html: str) -> tuple[bool, str]:
    """Returns (accepted, short safe explanation). Never raises."""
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
            if 200 <= response.status < 300:
                return True, f"accepted (HTTP {response.status})"
            return False, f"not accepted (HTTP {response.status})"
    except urllib.error.HTTPError as exc:
        try:
            reason = _safe_reason(exc.read())
        except Exception:  # noqa: BLE001
            reason = "no explanation returned"
        return False, f"rejected (HTTP {exc.code}) {reason}"
    except Exception as exc:  # noqa: BLE001
        return False, f"could not connect ({type(exc).__name__})"


def send_email(to_email: str, to_name: str | None, subject: str, text: str, html: str) -> bool:
    """Returns True if the provider accepted the message. Never raises."""
    ok, detail = send_email_detailed(to_email, to_name, subject, text, html)
    if not ok:
        logger.error("E-mail provider %s", detail)
    return ok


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
