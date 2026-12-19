"""Checks your Brevo e-mail settings and (optionally) sends one test e-mail.

Run it in CMD from the backend folder, with the virtual environment active:

    set "BREVO_API_KEY=paste-your-key-here"
    set "EMAIL_FROM_ADDRESS=your-sender@example.com"
    python scripts\\check_email_setup.py
    python scripts\\check_email_setup.py --to your-own-address@example.com

Nothing is stored. The key is never printed: only whether it LOOKS right.
Brevo's own explanation of a failure is shown (e-mail addresses removed).
"""
import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.core import config  # noqa: E402
from app.core.mailer import build_reset_email, describe_api_key, send_email_detailed  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--to", help="send one test e-mail to this address")
    args = parser.parse_args()

    print("1. Settings found in this window")
    for name in ("BREVO_API_KEY", "EMAIL_FROM_ADDRESS", "EMAIL_FROM_NAME", "FRONTEND_URL"):
        value = getattr(config, name)
        shown = "(not set)" if not value else ("(set, hidden)" if name == "BREVO_API_KEY" else value)
        print(f"   {name:<20} {shown}")
    if not config.BREVO_API_KEY or not config.EMAIL_FROM_ADDRESS:
        print("\nSTOPPED: BREVO_API_KEY and EMAIL_FROM_ADDRESS must be set (see the top of this file).")
        return 1

    print("\n2. Does the key look right?")
    level, text = describe_api_key()
    print(f"   [{level.upper()}] {text}")

    if not args.to:
        print("\nAdd  --to your-own-address@example.com  to send a real test e-mail.")
        return 0

    print(f"\n3. Sending one test e-mail to {args.to} ...")
    subject, body, html = build_reset_email("Test", "https://example.invalid/this-is-only-a-test", 60)
    ok, detail = send_email_detailed(args.to, "Test", "Smart Inventory test e-mail", body, html)
    print(f"   Brevo says: {detail}")
    if ok:
        print("\nBrevo ACCEPTED the message. Now check the inbox and the Spam folder, and")
        print("Brevo > Transactional > Logs to see whether it was delivered.")
        return 0
    print("\nBrevo did NOT accept it. Send the line after 'Brevo says:' to your helper.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
