#!/usr/bin/env python3
"""Deliver one production alert without exposing channel credentials."""
import json
import os
import re
import smtplib
import ssl
import sys
import urllib.parse
import urllib.request
from email.message import EmailMessage
from urllib.parse import urlparse


def post_json(url: str, payload: dict) -> None:
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("alert webhook must use HTTPS")
    body = json.dumps(payload).encode()
    request = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    with urllib.request.urlopen(request, timeout=12) as response:
        if response.status >= 300:
            raise RuntimeError(f"webhook returned {response.status}")


def send_discord(message: str) -> bool:
    url = os.getenv("ALERT_DISCORD_WEBHOOK_URL", "")
    if not url:
        return False
    host = (urlparse(url).hostname or "").lower()
    if host not in {"discord.com", "discordapp.com"} or "/api/webhooks/" not in urlparse(url).path:
        raise ValueError("Discord webhook URL is invalid")
    post_json(url, {"content": message[:1900], "allowed_mentions": {"parse": []}})
    return True


def send_telegram(message: str) -> bool:
    token = os.getenv("ALERT_TELEGRAM_BOT_TOKEN", "")
    chat_id = os.getenv("ALERT_TELEGRAM_CHAT_ID", "")
    if not token or not chat_id:
        return False
    if not re.fullmatch(r"[0-9]{6,}:[A-Za-z0-9_-]{20,}", token) or not re.fullmatch(r"-?[0-9]{5,}", chat_id):
        raise ValueError("Telegram alert configuration is invalid")
    body = urllib.parse.urlencode({"chat_id": chat_id, "text": message[:4000], "disable_web_page_preview": "true"}).encode()
    request = urllib.request.Request(f"https://api.telegram.org/bot{token}/sendMessage", data=body, method="POST")
    with urllib.request.urlopen(request, timeout=12) as response:
        if response.status >= 300:
            raise RuntimeError(f"Telegram returned {response.status}")
    return True


def send_email(message: str) -> bool:
    host = os.getenv("ALERT_SMTP_HOST", "")
    sender = os.getenv("ALERT_EMAIL_FROM", "")
    recipient = os.getenv("ALERT_EMAIL_TO", "")
    if not host or not sender or not recipient:
        return False
    port = int(os.getenv("ALERT_SMTP_PORT", "587"))
    use_ssl = os.getenv("ALERT_SMTP_USE_SSL", "false").lower() == "true"
    use_starttls = os.getenv("ALERT_SMTP_STARTTLS", "true").lower() == "true"
    email = EmailMessage()
    email["From"], email["To"], email["Subject"] = sender, recipient, "Hearthroom production alert"
    email.set_content(message)
    smtp = smtplib.SMTP_SSL(host, port, timeout=12, context=ssl.create_default_context()) if use_ssl else smtplib.SMTP(host, port, timeout=12)
    with smtp:
        if use_starttls and not use_ssl:
            smtp.starttls(context=ssl.create_default_context())
        username = os.getenv("ALERT_SMTP_USERNAME", "")
        if username:
            smtp.login(username, os.getenv("ALERT_SMTP_PASSWORD", ""))
        smtp.send_message(email)
    return True


def send_generic(message: str) -> bool:
    url = os.getenv("ALERT_WEBHOOK_URL", "")
    if not url:
        return False
    post_json(url, {"text": message[:1900], "content": message[:1900]})
    return True


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: send-ops-alert.py MESSAGE", file=sys.stderr)
        return 2
    delivered = 0
    failed = 0
    for sender in (send_discord, send_telegram, send_email, send_generic):
        try:
            delivered += int(sender(sys.argv[1]))
        except Exception as exc:
            failed += 1
            print(f"Warning: {sender.__name__} failed: {type(exc).__name__}", file=sys.stderr)
    return 1 if failed and not delivered else 0


if __name__ == "__main__":
    raise SystemExit(main())
