import re
from datetime import timedelta
from flask import Blueprint, request, jsonify, session, url_for
from models import db, User, VerificationCode, PasswordResetToken, utcnow
from security import (
    validate_password_policy,
    generate_otp_code,
    generate_reset_token,
    hash_secret_token,
    verify_secret_token,
    derive_unique_username,
    check_rate_limit,
    get_client_ip,
    log_audit,
    get_current_user,
)
from mailer import send_verification_email, send_password_reset_email

auth_bp = Blueprint("auth", __name__)

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
OTP_EXPIRY_MINUTES = 15
OTP_RESEND_COOLDOWN_SECONDS = 60
OTP_MAX_ATTEMPTS = 5
RESET_EXPIRY_MINUTES = 30
MAX_LOGIN_ATTEMPTS = 5
LOCKOUT_MINUTES = 15


def _issue_verification_code(user: User, target_email: str, purpose: str = "email_verify") -> tuple[bool, str, int, str | None]:
    """Check cooldown, invalidate prior unused codes, create and email a new 6-digit OTP.

    If email delivery is unavailable on the host, returns a fallback_code so verification is never blocked.
    """
    latest = (
        VerificationCode.query.filter_by(user_id=user.id, purpose=purpose, used=False)
        .order_by(VerificationCode.created_at.desc())
        .first()
    )
    if latest and (utcnow() - latest.created_at).total_seconds() < OTP_RESEND_COOLDOWN_SECONDS:
        remaining = int(OTP_RESEND_COOLDOWN_SECONDS - (utcnow() - latest.created_at).total_seconds())
        return False, f"Please wait {max(1, remaining)} seconds before requesting a new code.", 429, None

    # Mark older unused codes as used
    VerificationCode.query.filter_by(user_id=user.id, purpose=purpose, used=False).update({"used": True})

    raw_code = generate_otp_code()
    record = VerificationCode(
        user_id=user.id,
        purpose=purpose,
        code_hash=hash_secret_token(raw_code),
        target_email=target_email,
        expires_at=utcnow() + timedelta(minutes=OTP_EXPIRY_MINUTES),
    )
    db.session.add(record)
    db.session.commit()

    email_ok, _email_err = send_verification_email(target_email, user.fullname, raw_code, purpose=purpose)
    if not email_ok:
        return (
            True,
            "Email delivery is unavailable on this server. Use the one-time verification code shown below.",
            200,
            raw_code,
        )

    return True, "Verification code sent to your email.", 200, None


@auth_bp.route("/api/setup/status", methods=["GET"])
def setup_status():
    verified_super = User.query.filter_by(role="SUPER_ADMIN", is_verified=True).first()
    return jsonify({"setup_required": verified_super is None}), 200


@auth_bp.route("/api/setup/init", methods=["POST"])
def setup_init():
    # Permanently disabled once a verified SUPER_ADMIN exists
    if User.query.filter_by(role="SUPER_ADMIN", is_verified=True).first():
        return jsonify({"status": "error", "message": "Initial administrator setup has already been completed and is disabled."}), 403

    data = request.get_json(silent=True) or {}
    fullname = (data.get("fullname") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    confirm_password = data.get("confirm_password") or ""

    if not fullname or len(fullname) < 2:
        return jsonify({"status": "error", "message": "Full name is required."}), 400
    if not EMAIL_REGEX.match(email):
        return jsonify({"status": "error", "message": "Valid email address is required."}), 400
    if password != confirm_password:
        return jsonify({"status": "error", "message": "Passwords do not match."}), 400

    ok, errors = validate_password_policy(password)
    if not ok:
        return jsonify({"status": "error", "message": errors[0], "errors": errors}), 400

    # Remove any abandoned unverified SUPER_ADMIN draft
    draft_super = User.query.filter_by(role="SUPER_ADMIN", is_verified=False).first()
    if draft_super and draft_super.email != email:
        db.session.delete(draft_super)
        db.session.commit()
        draft_super = None

    existing = User.query.filter_by(email=email).first()
    if existing and existing.role != "SUPER_ADMIN":
        return jsonify({"status": "error", "message": "This email is already registered to a regular account."}), 400

    if existing and existing.role == "SUPER_ADMIN":
        user = existing
        user.fullname = fullname
        user.set_password(password)
    else:
        user = User(
            fullname=fullname,
            email=email,
            username=derive_unique_username(fullname, email),
            role="SUPER_ADMIN",
            status="active",
            is_verified=False,
        )
        user.sync_name_parts()
        user.set_password(password)
        db.session.add(user)
        db.session.commit()

    sent, msg, code_status, fallback_code = _issue_verification_code(user, email, purpose="admin_setup")
    if not sent:
        return jsonify({"status": "error", "message": msg}), code_status

    log_audit("SUPER_ADMIN_SETUP_INITIATED", actor=user, target_user=user, details="Verification code issued for initial SUPER_ADMIN setup.")
    resp = {
        "status": "success",
        "message": msg,
        "email": email,
        "email_sent": fallback_code is None,
    }
    if fallback_code:
        resp["fallback_code"] = fallback_code
    return jsonify(resp), 201


@auth_bp.route("/api/register", methods=["POST"])
def register():
    ip = get_client_ip()
    allowed, retry_after = check_rate_limit(f"register:{ip}", max_requests=10, window_seconds=300)
    if not allowed:
        return jsonify({"status": "error", "message": f"Too many registration attempts. Try again in {retry_after}s."}), 429

    data = request.get_json(silent=True) or {}
    fullname = (data.get("fullname") or "").strip()
    email = (data.get("email") or "").strip().lower()
    username = (data.get("username") or "").strip()
    password = data.get("password") or ""
    confirm_password = data.get("confirm_password") or ""

    if not fullname or len(fullname) < 2:
        return jsonify({"status": "error", "message": "Full name is required."}), 400
    if not EMAIL_REGEX.match(email):
        return jsonify({"status": "error", "message": "Please enter a valid email address."}), 400
    if password != confirm_password:
        return jsonify({"status": "error", "message": "Passwords do not match."}), 400

    ok, errors = validate_password_policy(password)
    if not ok:
        return jsonify({"status": "error", "message": errors[0], "errors": errors}), 400

    if User.query.filter_by(email=email).first():
        return jsonify({"status": "error", "message": "An account with this email already exists."}), 400

    if username:
        if len(username) < 3 or not re.match(r"^[a-zA-Z0-9_.-]+$", username):
            return jsonify({"status": "error", "message": "Username must be at least 3 characters (letters, numbers, _, ., -)."}), 400
        if User.query.filter_by(username=username).first():
            return jsonify({"status": "error", "message": "Username is already taken."}), 400
    else:
        username = derive_unique_username(fullname, email)

    # Public registration ALWAYS assigns standard USER role
    new_user = User(
        fullname=fullname,
        email=email,
        username=username,
        role="USER",
        status="active",
        is_verified=False,
    )
    new_user.sync_name_parts()
    new_user.set_password(password)
    db.session.add(new_user)
    db.session.commit()

    sent, msg, code_status, fallback_code = _issue_verification_code(new_user, email, purpose="email_verify")
    if not sent:
        return jsonify({"status": "error", "message": msg}), code_status

    log_audit("USER_REGISTERED", actor=new_user, target_user=new_user, details="Account created; email verification required.")

    resp = {
        "status": "success",
        "requires_verification": True,
        "email": email,
        "email_sent": fallback_code is None,
        "message": msg if fallback_code else "Account created! Please enter the 6-digit verification code sent to your email.",
    }
    if fallback_code:
        resp["fallback_code"] = fallback_code
    return jsonify(resp), 201


@auth_bp.route("/api/verify-email", methods=["POST"])
def verify_email():
    ip = get_client_ip()
    allowed, retry_after = check_rate_limit(f"verify:{ip}", max_requests=15, window_seconds=300)
    if not allowed:
        return jsonify({"status": "error", "message": f"Too many verification attempts. Try again in {retry_after}s."}), 429

    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    code = (data.get("code") or "").strip()

    if not email or not code:
        return jsonify({"status": "error", "message": "Email and verification code are required."}), 400

    user = User.query.filter_by(email=email).first()
    if not user:
        return jsonify({"status": "error", "message": "Invalid or expired verification code."}), 400

    purpose = "admin_setup" if user.role == "SUPER_ADMIN" and not user.is_verified else "email_verify"
    record = (
        VerificationCode.query.filter_by(user_id=user.id, purpose=purpose, used=False)
        .order_by(VerificationCode.created_at.desc())
        .first()
    )

    if not record:
        return jsonify({"status": "error", "message": "No active verification code found. Please request a new one."}), 400

    if record.expires_at < utcnow():
        record.used = True
        db.session.commit()
        return jsonify({"status": "error", "message": "Verification code has expired. Please request a new code."}), 400

    if record.attempts >= OTP_MAX_ATTEMPTS:
        record.used = True
        db.session.commit()
        return jsonify({"status": "error", "message": "Maximum attempts exceeded. Please request a new verification code."}), 429

    if not verify_secret_token(code, record.code_hash):
        record.attempts += 1
        db.session.commit()
        remaining = OTP_MAX_ATTEMPTS - record.attempts
        return jsonify({"status": "error", "message": f"Invalid verification code. {remaining} attempt(s) remaining."}), 400

    record.used = True
    user.is_verified = True
    user.last_login_at = utcnow()
    db.session.commit()

    session.permanent = True
    session["user_id"] = user.id

    event = "SUPER_ADMIN_SETUP_COMPLETED" if user.role == "SUPER_ADMIN" else "EMAIL_VERIFIED"
    log_audit(event, actor=user, target_user=user, details="Email verified via OTP.")

    return jsonify({
        "status": "success",
        "message": "Email verified successfully! Welcome to MUSTudy Hub.",
        "user": user.to_safe_dict(include_private=True),
    }), 200


@auth_bp.route("/api/resend-verification", methods=["POST"])
def resend_verification():
    ip = get_client_ip()
    allowed, retry_after = check_rate_limit(f"resend:{ip}", max_requests=8, window_seconds=300)
    if not allowed:
        return jsonify({"status": "error", "message": f"Too many requests. Try again in {retry_after}s."}), 429

    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    if not EMAIL_REGEX.match(email):
        return jsonify({"status": "error", "message": "Please enter a valid email address."}), 400

    user = User.query.filter_by(email=email).first()
    if not user or user.is_verified:
        return jsonify({
            "status": "success",
            "message": "If an unverified account matches this email, a new verification code has been sent.",
        }), 200

    purpose = "admin_setup" if user.role == "SUPER_ADMIN" else "email_verify"
    sent, msg, code_status, fallback_code = _issue_verification_code(user, user.email, purpose=purpose)
    if not sent:
        return jsonify({"status": "error", "message": msg}), code_status

    log_audit("VERIFICATION_CODE_RESENT", actor=user, target_user=user, details="User requested new verification code.")
    resp = {"status": "success", "email_sent": fallback_code is None, "message": msg}
    if fallback_code:
        resp["fallback_code"] = fallback_code
    return jsonify(resp), 200


@auth_bp.route("/api/login", methods=["POST"])
def login():
    ip = get_client_ip()
    allowed, retry_after = check_rate_limit(f"login:{ip}", max_requests=20, window_seconds=300)
    if not allowed:
        return jsonify({"status": "error", "message": f"Too many login attempts. Please try again in {retry_after}s."}), 429

    data = request.get_json(silent=True) or {}
    identifier = (data.get("identifier") or "").strip()
    password = data.get("password") or ""

    if not identifier or not password:
        return jsonify({"status": "error", "message": "Email/username and password are required."}), 400

    user = User.query.filter(
        (User.email == identifier.lower()) | (User.username == identifier)
    ).first()

    if user and user.locked_until and user.locked_until > utcnow():
        mins = max(1, int((user.locked_until - utcnow()).total_seconds() // 60) + 1)
        return jsonify({"status": "error", "message": f"Account temporarily locked due to failed logins. Try again in {mins} minute(s)."}), 429

    if not user or not user.check_password(password):
        if user:
            user.failed_login_attempts = (user.failed_login_attempts or 0) + 1
            if user.failed_login_attempts >= MAX_LOGIN_ATTEMPTS:
                user.locked_until = utcnow() + timedelta(minutes=LOCKOUT_MINUTES)
            db.session.commit()
        return jsonify({"status": "error", "message": "Invalid username/email or password."}), 401

    if user.status == "suspended":
        return jsonify({"status": "error", "message": "Your account has been suspended. Please contact support for assistance."}), 403

    if not user.is_verified:
        return jsonify({
            "status": "error",
            "code": "EMAIL_NOT_VERIFIED",
            "email": user.email,
            "message": "Please verify your email address before signing in.",
        }), 403

    user.failed_login_attempts = 0
    user.locked_until = None
    user.last_login_at = utcnow()
    db.session.commit()

    session.permanent = True
    session["user_id"] = user.id

    if user.role in ("ADMIN", "SUPER_ADMIN"):
        log_audit("ADMIN_LOGIN", actor=user, target_user=user, details=f"Administrator ({user.role}) signed in.")

    return jsonify({
        "status": "success",
        "message": "Login successful!",
        "user": user.to_safe_dict(include_private=True),
    }), 200


@auth_bp.route("/api/logout", methods=["POST"])
def logout():
    user = get_current_user()
    if user and user.role in ("ADMIN", "SUPER_ADMIN"):
        log_audit("ADMIN_LOGOUT", actor=user, target_user=user, details=f"Administrator ({user.role}) signed out.")
    session.pop("user_id", None)
    return jsonify({"status": "success", "message": "Logged out successfully."}), 200


@auth_bp.route("/api/forgot-password", methods=["POST"])
def forgot_password():
    ip = get_client_ip()
    allowed, retry_after = check_rate_limit(f"forgot:{ip}", max_requests=8, window_seconds=300)
    if not allowed:
        return jsonify({"status": "error", "message": f"Too many requests. Try again in {retry_after}s."}), 429

    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    if not EMAIL_REGEX.match(email):
        return jsonify({"status": "error", "message": "Please enter a valid email address."}), 400

    generic_msg = "If an account with that email exists, a secure password reset link has been sent."
    user = User.query.filter_by(email=email).first()

    if user and user.status == "active":
        PasswordResetToken.query.filter_by(user_id=user.id, used=False).update({"used": True})
        raw_token = generate_reset_token()
        reset_record = PasswordResetToken(
            user_id=user.id,
            token_hash=hash_secret_token(raw_token),
            expires_at=utcnow() + timedelta(minutes=RESET_EXPIRY_MINUTES),
        )
        db.session.add(reset_record)
        db.session.commit()

        reset_url = url_for("home", _external=True) + f"?reset_token={raw_token}"
        send_password_reset_email(user.email, user.fullname, reset_url, initiated_by_admin=False)
        log_audit("PASSWORD_RESET_REQUESTED", actor=user, target_user=user, details="Self-service password reset link issued.")

    return jsonify({"status": "success", "message": generic_msg}), 200


@auth_bp.route("/api/reset-password", methods=["POST"])
def reset_password():
    data = request.get_json(silent=True) or {}
    token = (data.get("token") or "").strip()
    password = data.get("password") or ""
    confirm_password = data.get("confirm_password") or ""

    if not token:
        return jsonify({"status": "error", "message": "Reset token is missing."}), 400
    if password != confirm_password:
        return jsonify({"status": "error", "message": "Passwords do not match."}), 400

    ok, errors = validate_password_policy(password)
    if not ok:
        return jsonify({"status": "error", "message": errors[0], "errors": errors}), 400

    token_hash = hash_secret_token(token)
    record = PasswordResetToken.query.filter_by(token_hash=token_hash, used=False).first()
    if not record or record.expires_at < utcnow():
        if record:
            record.used = True
            db.session.commit()
        return jsonify({"status": "error", "message": "This password reset link is invalid or has expired."}), 400

    user = db.session.get(User, record.user_id)
    if not user:
        return jsonify({"status": "error", "message": "Account not found."}), 404

    user.set_password(password)
    user.failed_login_attempts = 0
    user.locked_until = None
    record.used = True
    db.session.commit()

    log_audit("PASSWORD_RESET_COMPLETED", actor=user, target_user=user, details="Password updated via reset link.")
    return jsonify({"status": "success", "message": "Your password has been reset. You can now sign in."}), 200


@auth_bp.route("/api/me", methods=["GET"])
def me():
    user = get_current_user()
    if not user:
        return jsonify({"status": "error", "message": "Not authenticated."}), 401
    return jsonify({"status": "success", "user": user.to_safe_dict(include_private=True)}), 200
