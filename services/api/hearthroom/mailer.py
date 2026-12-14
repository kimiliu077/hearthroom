import smtplib
from email.message import EmailMessage
from urllib.parse import quote

from .config import settings


def smtp_configured() -> bool:
    return bool(settings.smtp_host and settings.smtp_from)


def send_account_email(email: str, purpose: str, token: str) -> None:
    if not smtp_configured():
        raise RuntimeError("Email delivery is not configured")
    route = "/verify-email" if purpose == "verify_email" else "/reset-password"
    label = "Verify your email" if purpose == "verify_email" else "Reset your password"
    expiry = "24 hours" if purpose == "verify_email" else "30 minutes"
    # URL fragments are never sent in HTTP requests or Referer headers. The web
    # page consumes and removes the token before posting it to the API.
    link = f"{settings.public_app_url.rstrip('/')}{route}#token={quote(token, safe='')}"
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = email
    message["Subject"] = f"Hearthroom — {label}"
    message.set_content(
        f"{label}\n\nOpen this one-time link:\n{link}\n\n"
        f"The link expires in {expiry}. If you did not request this, ignore this email."
    )
    smtp_class = smtplib.SMTP_SSL if settings.smtp_use_ssl else smtplib.SMTP
    with smtp_class(settings.smtp_host, settings.smtp_port, timeout=12) as smtp:
        if settings.smtp_starttls and not settings.smtp_use_ssl:
            smtp.starttls()
        if settings.smtp_username:
            smtp.login(settings.smtp_username, settings.smtp_password)
        smtp.send_message(message)
