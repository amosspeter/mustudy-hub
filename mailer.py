import logging
from flask import current_app
from flask_mail import Mail, Message

mail = Mail()
logger = logging.getLogger(__name__)


def _deliver_email(to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    """Send email via Flask-Mail. Records to test outbox when TESTING or MAIL_SUPPRESS_SEND is enabled."""
    outbox = current_app.extensions.setdefault("mustudy_outbox", [])
    outbox.append({
        "to": to_email,
        "subject": subject,
        "text": text_body,
        "html": html_body,
    })

    if current_app.config.get("TESTING") or current_app.config.get("MAIL_SUPPRESS_SEND"):
        return True

    if not current_app.config.get("MAIL_SERVER") or not current_app.config.get("MAIL_USERNAME"):
        logger.warning("SMTP not configured; email to %s skipped.", to_email)
        return False

    try:
        sender = current_app.config.get("MAIL_DEFAULT_SENDER") or current_app.config.get("MAIL_USERNAME")
        msg = Message(subject=subject, sender=sender, recipients=[to_email], body=text_body, html=html_body)
        mail.send(msg)
        return True
    except Exception as exc:
        logger.error("Failed to send email to %s: %s", to_email, exc)
        return False


def send_verification_email(to_email: str, fullname: str, code: str, purpose: str = "email_verify") -> bool:
    action_label = "verify your MUSTudy Hub account" if purpose == "email_verify" else "confirm your new email address"
    subject = "MUSTudy Hub — Your Verification Code"
    text_body = (
        f"Hello {fullname},\n\n"
        f"Use the following 6-digit verification code to {action_label}:\n\n"
        f"  {code}\n\n"
        f"This code expires in 15 minutes and can only be used once.\n"
        f"If you did not request this, you can safely ignore this email.\n"
    )
    html_body = f"""
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; background: #f5f7fb; border-radius: 18px;">
      <h2 style="margin: 0 0 12px; color: #0f172a;">MUSTudy Hub Verification</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.5;">Hello {fullname},</p>
      <p style="color: #334155; font-size: 15px; line-height: 1.5;">Use this one-time code to {action_label}:</p>
      <div style="margin: 22px 0; padding: 16px; background: #ffffff; border-radius: 14px; text-align: center; font-size: 30px; font-weight: 700; letter-spacing: 6px; color: #0071e3; border: 1px solid #e2e8f0;">
        {code}
      </div>
      <p style="color: #64748b; font-size: 13px;">This code expires in 15 minutes and is single-use.</p>
    </div>
    """
    return _deliver_email(to_email, subject, html_body, text_body)


def send_password_reset_email(to_email: str, fullname: str, reset_url: str, initiated_by_admin: bool = False) -> bool:
    subject = "MUSTudy Hub — Password Reset Request"
    intro = (
        "An administrator initiated a password reset for your MUSTudy Hub account."
        if initiated_by_admin
        else "We received a request to reset your MUSTudy Hub password."
    )
    text_body = (
        f"Hello {fullname},\n\n"
        f"{intro}\n\n"
        f"Reset your password using the link below (valid for 30 minutes, single-use):\n"
        f"{reset_url}\n\n"
        f"If you did not request this, please ignore this email.\n"
    )
    html_body = f"""
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; background: #f5f7fb; border-radius: 18px;">
      <h2 style="margin: 0 0 12px; color: #0f172a;">Password Reset</h2>
      <p style="color: #334155; font-size: 15px; line-height: 1.5;">Hello {fullname},</p>
      <p style="color: #334155; font-size: 15px; line-height: 1.5;">{intro}</p>
      <p style="margin: 24px 0;">
        <a href="{reset_url}" style="display: inline-block; padding: 12px 24px; background: #0071e3; color: #ffffff; text-decoration: none; border-radius: 12px; font-weight: 600;">Reset Password</a>
      </p>
      <p style="color: #64748b; font-size: 13px;">This link expires in 30 minutes and can only be used once.</p>
    </div>
    """
    return _deliver_email(to_email, subject, html_body, text_body)


def send_support_notification(to_email: str, name: str, request_id: int, status: str, message: str) -> bool:
    subject = f"MUSTudy Hub Support #{request_id} — {status}"
    text_body = (
        f"Hello {name},\n\n"
        f"Your support request #{request_id} has been updated (Status: {status}).\n\n"
        f"Message:\n{message}\n"
    )
    html_body = f"""
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Inter', sans-serif; max-width: 520px; margin: 0 auto; padding: 28px; background: #f5f7fb; border-radius: 18px;">
      <h2 style="margin: 0 0 12px; color: #0f172a;">Support Update (#{request_id})</h2>
      <p style="color: #334155; font-size: 15px;">Status: <strong>{status}</strong></p>
      <div style="margin: 16px 0; padding: 16px; background: #ffffff; border-radius: 12px; color: #1e293b; border: 1px solid #e2e8f0;">
        {message}
      </div>
    </div>
    """
    return _deliver_email(to_email, subject, html_body, text_body)
