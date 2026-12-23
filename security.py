import hashlib
import hmac
import re
import secrets
import time
from collections import defaultdict
from functools import wraps
from flask import session, jsonify, request, redirect, url_for, current_app
from models import db, User, AuditLog

# Simple sliding-window rate limiter (per key)
_RATE_BUCKETS = defaultdict(list)


def reset_rate_limits():
    _RATE_BUCKETS.clear()


def check_rate_limit(bucket_key: str, max_requests: int, window_seconds: int) -> tuple[bool, int]:
    """Return (allowed, retry_after_seconds)."""
    now = time.time()
    cutoff = now - window_seconds
    entries = [t for t in _RATE_BUCKETS[bucket_key] if t > cutoff]
    _RATE_BUCKETS[bucket_key] = entries
    if len(entries) >= max_requests:
        retry_after = max(1, int(entries[0] + window_seconds - now))
        return False, retry_after
    entries.append(now)
    return True, 0


def get_client_ip() -> str:
    forwarded = request.headers.get("X-Forwarded-For", "")
    if forwarded:
        return forwarded.split(",")[0].strip()[:64]
    return (request.remote_addr or "unknown")[:64]


def validate_password_policy(password: str) -> tuple[bool, list[str]]:
    errors = []
    if not password or len(password) < 8:
        errors.append("Password must be at least 8 characters long.")
    if not re.search(r"[A-Z]", password or ""):
        errors.append("Password must contain at least one uppercase letter.")
    if not re.search(r"[a-z]", password or ""):
        errors.append("Password must contain at least one lowercase letter.")
    if not re.search(r"\d", password or ""):
        errors.append("Password must contain at least one number.")
    if not re.search(r"[!@#$%^&*()_+\-=\[\]{};':\"\\|,.<>/?`~]", password or ""):
        errors.append("Password must contain at least one special character or symbol.")
    return len(errors) == 0, errors


def generate_otp_code() -> str:
    return f"{secrets.randbelow(1000000):06d}"


def generate_reset_token() -> str:
    return secrets.token_urlsafe(32)


def hash_secret_token(raw_value: str) -> str:
    secret = (current_app.config.get("SECRET_KEY") or "mustudy-fallback-secret").encode("utf-8")
    return hmac.new(secret, raw_value.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_secret_token(raw_value: str, stored_hash: str) -> bool:
    if not raw_value or not stored_hash:
        return False
    expected = hash_secret_token(raw_value)
    return hmac.compare_digest(expected, stored_hash)


def derive_unique_username(fullname: str, email: str) -> str:
    base = re.sub(r"[^a-zA-Z0-9_]", "", (email.split("@")[0] if "@" in email else fullname).lower())
    if len(base) < 3:
        base = "student"
    base = base[:36]
    candidate = base
    suffix = 1
    while User.query.filter_by(username=candidate).first() is not None:
        candidate = f"{base}{suffix}"
        suffix += 1
    return candidate


def log_audit(event_type: str, actor: User | None = None, target_user: User | None = None, details: str | None = None):
    """Append an immutable audit log entry. Never pass passwords, OTPs, or reset tokens in details."""
    entry = AuditLog(
        event_type=event_type,
        actor_id=actor.id if actor else None,
        actor_email=actor.email if actor else None,
        target_user_id=target_user.id if target_user else None,
        target_email=target_user.email if target_user else None,
        details=details,
        ip_address=get_client_ip(),
    )
    db.session.add(entry)
    db.session.commit()


def get_current_user() -> User | None:
    uid = session.get("user_id")
    if not uid:
        return None
    user = db.session.get(User, uid)
    if not user:
        session.pop("user_id", None)
        return None
    return user


def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        user = get_current_user()
        if not user:
            if request.path.startswith("/api/"):
                return jsonify({"status": "error", "message": "Authentication required."}), 401
            return redirect(url_for("home"))
        if user.status == "suspended":
            session.pop("user_id", None)
            if request.path.startswith("/api/"):
                return jsonify({"status": "error", "message": "Your account has been suspended. Please contact support."}), 403
            return redirect(url_for("home"))
        return f(*args, **kwargs)
    return decorated


def verified_required(f):
    @wraps(f)
    @login_required
    def decorated(*args, **kwargs):
        user = get_current_user()
        if not user.is_verified:
            if request.path.startswith("/api/"):
                return jsonify({
                    "status": "error",
                    "code": "EMAIL_NOT_VERIFIED",
                    "message": "Please verify your email address before accessing this feature.",
                }), 403
            return redirect(url_for("home"))
        return f(*args, **kwargs)
    return decorated


def admin_required(f):
    @wraps(f)
    @verified_required
    def decorated(*args, **kwargs):
        user = get_current_user()
        if user.role not in ("ADMIN", "SUPER_ADMIN"):
            return jsonify({"status": "error", "message": "Administrator privileges required."}), 403
        return f(*args, **kwargs)
    return decorated


def super_admin_required(f):
    @wraps(f)
    @verified_required
    def decorated(*args, **kwargs):
        user = get_current_user()
        if user.role != "SUPER_ADMIN":
            return jsonify({"status": "error", "message": "Super Administrator privileges required."}), 403
        return f(*args, **kwargs)
    return decorated
