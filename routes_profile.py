import re
from datetime import timedelta
from flask import Blueprint, request, jsonify, session
from models import db, User, VerificationCode, SupportRequest, SupportMessage, utcnow
from security import (
    verified_required,
    login_required,
    get_current_user,
    validate_password_policy,
    generate_otp_code,
    hash_secret_token,
    verify_secret_token,
    log_audit,
    check_rate_limit,
    get_client_ip,
)
from mailer import send_verification_email

profile_bp = Blueprint("profile", __name__)
EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


@profile_bp.route("/api/profile", methods=["GET"])
@verified_required
def get_profile():
    user = get_current_user()
    return jsonify({"status": "success", "user": user.to_safe_dict(include_private=True)}), 200


@profile_bp.route("/api/profile/personal", methods=["PUT"])
@verified_required
def update_personal_profile():
    user = get_current_user()
    data = request.get_json(silent=True) or {}

    first_name = (data.get("first_name") or "").strip()[:60]
    middle_name = (data.get("middle_name") or "").strip()[:60]
    last_name = (data.get("last_name") or "").strip()[:60]
    bio = (data.get("bio") or "").strip()[:1000]
    country = (data.get("country") or "").strip()[:80]
    avatar_url = (data.get("avatar_url") or "").strip()[:500]

    if not first_name or not last_name:
        return jsonify({"status": "error", "message": "First name and last name are required."}), 400

    if avatar_url and not (avatar_url.startswith("http://") or avatar_url.startswith("https://") or avatar_url.startswith("data:image/")):
        return jsonify({"status": "error", "message": "Avatar URL must be a valid http(s) URL."}), 400

    user.first_name = first_name
    user.middle_name = middle_name or None
    user.last_name = last_name
    user.fullname = " ".join([p for p in [first_name, middle_name, last_name] if p])[:100]
    user.bio = bio or None
    user.country = country or None
    user.avatar_url = avatar_url or None
    db.session.commit()

    log_audit("PROFILE_MODIFIED", actor=user, target_user=user, details="Updated personal profile information.")
    return jsonify({"status": "success", "message": "Personal profile saved.", "user": user.to_safe_dict(include_private=True)}), 200


@profile_bp.route("/api/profile/academic", methods=["PUT"])
@verified_required
def update_academic_profile():
    user = get_current_user()
    data = request.get_json(silent=True) or {}

    user.university = (data.get("university") or "").strip()[:150] or None
    user.faculty = (data.get("faculty") or "").strip()[:150] or None
    user.programme = (data.get("programme") or "").strip()[:150] or None
    user.year_of_study = (data.get("year_of_study") or "").strip()[:40] or None
    user.academic_interests = (data.get("academic_interests") or "").strip()[:500] or None
    db.session.commit()

    log_audit("PROFILE_MODIFIED", actor=user, target_user=user, details="Updated academic profile information.")
    return jsonify({"status": "success", "message": "Academic profile saved.", "user": user.to_safe_dict(include_private=True)}), 200


@profile_bp.route("/api/settings/preferences", methods=["PUT"])
@verified_required
def update_preferences():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    user.set_preferences(data)
    db.session.commit()
    return jsonify({"status": "success", "message": "Preferences updated.", "preferences": user.get_preferences()}), 200


@profile_bp.route("/api/profile/change-password", methods=["POST"])
@verified_required
def change_password():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    current_password = data.get("current_password") or ""
    new_password = data.get("new_password") or ""
    confirm_password = data.get("confirm_password") or ""

    if not user.check_password(current_password):
        return jsonify({"status": "error", "message": "Current password is incorrect."}), 400
    if new_password != confirm_password:
        return jsonify({"status": "error", "message": "New passwords do not match."}), 400

    ok, errors = validate_password_policy(new_password)
    if not ok:
        return jsonify({"status": "error", "message": errors[0], "errors": errors}), 400

    user.set_password(new_password)
    db.session.commit()
    log_audit("PASSWORD_CHANGED", actor=user, target_user=user, details="User changed their password.")
    return jsonify({"status": "success", "message": "Password updated successfully."}), 200


@profile_bp.route("/api/profile/request-email-change", methods=["POST"])
@verified_required
def request_email_change():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    new_email = (data.get("new_email") or "").strip().lower()
    current_password = data.get("current_password") or ""

    if not user.check_password(current_password):
        return jsonify({"status": "error", "message": "Current password is incorrect."}), 400
    if not EMAIL_REGEX.match(new_email):
        return jsonify({"status": "error", "message": "Please enter a valid email address."}), 400
    if new_email == user.email:
        return jsonify({"status": "error", "message": "New email must be different from your current email."}), 400
    if User.query.filter_by(email=new_email).first():
        return jsonify({"status": "error", "message": "That email address is already in use."}), 400

    VerificationCode.query.filter_by(user_id=user.id, purpose="email_change", used=False).update({"used": True})
    raw_code = generate_otp_code()
    user.pending_email = new_email
    db.session.add(VerificationCode(
        user_id=user.id,
        purpose="email_change",
        code_hash=hash_secret_token(raw_code),
        target_email=new_email,
        expires_at=utcnow() + timedelta(minutes=15),
    ))
    db.session.commit()

    send_verification_email(new_email, user.fullname, raw_code, purpose="email_change")
    log_audit("EMAIL_CHANGE_REQUESTED", actor=user, target_user=user, details=f"Requested email change to {new_email}.")
    return jsonify({"status": "success", "message": f"Verification code sent to {new_email}."}), 200


@profile_bp.route("/api/profile/confirm-email-change", methods=["POST"])
@verified_required
def confirm_email_change():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    code = (data.get("code") or "").strip()

    if not user.pending_email:
        return jsonify({"status": "error", "message": "No pending email change found."}), 400

    record = (
        VerificationCode.query.filter_by(user_id=user.id, purpose="email_change", used=False)
        .order_by(VerificationCode.created_at.desc())
        .first()
    )
    if not record or record.expires_at < utcnow() or record.attempts >= 5:
        return jsonify({"status": "error", "message": "Verification code expired or invalid. Please request a new one."}), 400

    if not verify_secret_token(code, record.code_hash):
        record.attempts += 1
        db.session.commit()
        return jsonify({"status": "error", "message": "Invalid verification code."}), 400

    if User.query.filter(User.email == user.pending_email, User.id != user.id).first():
        return jsonify({"status": "error", "message": "That email address was claimed by another account."}), 400

    old_email = user.email
    user.email = user.pending_email
    user.pending_email = None
    record.used = True
    db.session.commit()

    log_audit("EMAIL_CHANGED", actor=user, target_user=user, details=f"Email changed from {old_email} to {user.email}.")
    return jsonify({"status": "success", "message": "Email address updated successfully.", "user": user.to_safe_dict(include_private=True)}), 200


@profile_bp.route("/api/profile/delete-account", methods=["POST"])
@verified_required
def delete_own_account():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    password = data.get("password") or ""

    if not user.check_password(password):
        return jsonify({"status": "error", "message": "Password confirmation is incorrect."}), 400

    if user.role == "SUPER_ADMIN":
        other_super = User.query.filter(User.role == "SUPER_ADMIN", User.id != user.id).first()
        if not other_super:
            return jsonify({"status": "error", "message": "Cannot delete the sole SUPER_ADMIN account."}), 400

    log_audit("ACCOUNT_SELF_DELETED", actor=user, target_user=user, details="User deleted their own account.")
    db.session.delete(user)
    db.session.commit()
    session.pop("user_id", None)
    return jsonify({"status": "success", "message": "Your account has been permanently deleted."}), 200


# --- USER SUPPORT REQUESTS ---

@profile_bp.route("/api/support/requests", methods=["POST"])
def create_support_request():
    ip = get_client_ip()
    allowed, retry_after = check_rate_limit(f"support:{ip}", max_requests=10, window_seconds=300)
    if not allowed:
        return jsonify({"status": "error", "message": f"Too many support requests. Try again in {retry_after}s."}), 429

    user = get_current_user()
    data = request.get_json(silent=True) or {}
    email = (user.email if user else (data.get("email") or "").strip().lower())
    name = (user.fullname if user else (data.get("name") or "").strip())
    category = (data.get("category") or "account_access").strip()[:50]
    subject = (data.get("subject") or "").strip()[:150]
    description = (data.get("description") or "").strip()

    if not EMAIL_REGEX.match(email):
        return jsonify({"status": "error", "message": "A valid email address is required."}), 400
    if not name:
        return jsonify({"status": "error", "message": "Your name is required."}), 400
    if not subject or not description:
        return jsonify({"status": "error", "message": "Subject and description are required."}), 400

    linked_user = user or User.query.filter_by(email=email).first()
    req = SupportRequest(
        user_id=linked_user.id if linked_user else None,
        email=email,
        name=name[:100],
        category=category,
        subject=subject,
        description=description,
        status="Open",
    )
    db.session.add(req)
    db.session.flush()

    db.session.add(SupportMessage(
        request_id=req.id,
        sender_id=linked_user.id if linked_user else None,
        sender_role="user",
        sender_name=name[:100],
        message=description,
        is_internal_note=False,
    ))
    db.session.commit()

    log_audit("SUPPORT_REQUEST_CREATED", actor=linked_user, target_user=linked_user, details=f"Support ticket #{req.id} created ({category}).")
    return jsonify({"status": "success", "message": f"Support request #{req.id} submitted.", "request_id": req.id}), 201


@profile_bp.route("/api/support/my-requests", methods=["GET"])
@login_required
def get_my_support_requests():
    user = get_current_user()
    reqs = (
        SupportRequest.query.filter((SupportRequest.user_id == user.id) | (SupportRequest.email == user.email))
        .order_by(SupportRequest.updated_at.desc())
        .all()
    )
    result = []
    for r in reqs:
        result.append({
            "id": r.id,
            "category": r.category,
            "subject": r.subject,
            "description": r.description,
            "status": r.status,
            "resolution_summary": r.resolution_summary or "",
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            "messages": [
                {
                    "id": m.id,
                    "sender_role": m.sender_role,
                    "sender_name": m.sender_name,
                    "message": m.message,
                    "created_at": m.created_at.isoformat() if m.created_at else None,
                }
                for m in r.messages
                if not m.is_internal_note
            ],
        })
    return jsonify(result), 200


@profile_bp.route("/api/support/requests/<int:req_id>/reply", methods=["POST"])
@login_required
def reply_support_request(req_id):
    user = get_current_user()
    req = db.session.get(SupportRequest, req_id)
    if not req or (req.user_id != user.id and req.email != user.email):
        return jsonify({"status": "error", "message": "Support request not found."}), 404
    if req.status == "Closed":
        return jsonify({"status": "error", "message": "This ticket is closed."}), 400

    data = request.get_json(silent=True) or {}
    message = (data.get("message") or "").strip()
    if not message:
        return jsonify({"status": "error", "message": "Reply message cannot be empty."}), 400

    db.session.add(SupportMessage(
        request_id=req.id,
        sender_id=user.id,
        sender_role="user",
        sender_name=user.fullname,
        message=message,
        is_internal_note=False,
    ))
    if req.status == "Waiting for User":
        req.status = "In Progress"
    req.updated_at = utcnow()
    db.session.commit()
    return jsonify({"status": "success", "message": "Reply sent."}), 200
