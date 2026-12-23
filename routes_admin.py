from datetime import timedelta
from flask import Blueprint, request, jsonify, url_for
from models import (
    db,
    User,
    Subject,
    Material,
    VerificationCode,
    PasswordResetToken,
    SupportRequest,
    SupportMessage,
    AuditLog,
    utcnow,
)
from security import (
    admin_required,
    super_admin_required,
    get_current_user,
    generate_otp_code,
    generate_reset_token,
    hash_secret_token,
    validate_password_policy,
    derive_unique_username,
    log_audit,
)
from mailer import send_verification_email, send_password_reset_email, send_support_notification

admin_bp = Blueprint("admin", __name__)

VALID_SUPPORT_STATUSES = ("Open", "In Progress", "Waiting for User", "Resolved", "Closed")


@admin_bp.route("/api/admin/overview", methods=["GET"])
@admin_required
def admin_overview():
    total_users = User.query.count()
    verified_users = User.query.filter_by(is_verified=True).count()
    unverified_users = total_users - verified_users
    active_users = User.query.filter_by(status="active").count()
    suspended_users = User.query.filter_by(status="suspended").count()
    pending_support = SupportRequest.query.filter(SupportRequest.status.in_(["Open", "In Progress", "Waiting for User"])).count()
    total_subjects = Subject.query.count()
    total_materials = Material.query.count()

    recent_registrations = [
        u.to_safe_dict()
        for u in User.query.order_by(User.created_at.desc()).limit(6).all()
    ]
    recent_logs = [
        {
            "id": l.id,
            "event_type": l.event_type,
            "actor_email": l.actor_email,
            "target_email": l.target_email,
            "details": l.details,
            "ip_address": l.ip_address,
            "created_at": l.created_at.isoformat() if l.created_at else None,
        }
        for l in AuditLog.query.order_by(AuditLog.created_at.desc()).limit(10).all()
    ]

    return jsonify({
        "metrics": {
            "total_users": total_users,
            "verified_users": verified_users,
            "unverified_users": unverified_users,
            "active_users": active_users,
            "suspended_users": suspended_users,
            "pending_support": pending_support,
            "total_subjects": total_subjects,
            "total_materials": total_materials,
        },
        "recent_registrations": recent_registrations,
        "recent_activity": recent_logs,
    }), 200


@admin_bp.route("/api/admin/users", methods=["GET"])
@admin_required
def list_users():
    q = (request.args.get("q") or "").strip().lower()
    role = (request.args.get("role") or "").strip()
    status = (request.args.get("status") or "").strip()
    verified = (request.args.get("verified") or "").strip()
    sort = (request.args.get("sort") or "newest").strip()

    query = User.query
    if role:
        query = query.filter(User.role == role)
    if status:
        query = query.filter(User.status == status)
    if verified == "true":
        query = query.filter(User.is_verified.is_(True))
    elif verified == "false":
        query = query.filter(User.is_verified.is_(False))

    if sort == "oldest":
        query = query.order_by(User.created_at.asc())
    elif sort == "name":
        query = query.order_by(User.fullname.asc())
    else:
        query = query.order_by(User.created_at.desc())

    users = []
    for u in query.all():
        if q and q not in f"{u.fullname} {u.email} {u.username}".lower():
            continue
        d = u.to_safe_dict(include_private=True)
        d["subjects_count"] = len(u.subjects)
        users.append(d)

    return jsonify(users), 200


@admin_bp.route("/api/admin/users/<int:user_id>", methods=["GET"])
@admin_required
def get_user_detail(user_id):
    user = db.session.get(User, user_id)
    if not user:
        return jsonify({"status": "error", "message": "User not found."}), 404

    logs = (
        AuditLog.query.filter((AuditLog.target_user_id == user.id) | (AuditLog.actor_id == user.id))
        .order_by(AuditLog.created_at.desc())
        .limit(20)
        .all()
    )
    d = user.to_safe_dict(include_private=True)
    d["subjects_count"] = len(user.subjects)
    d["activity"] = [
        {
            "id": l.id,
            "event_type": l.event_type,
            "actor_email": l.actor_email,
            "details": l.details,
            "created_at": l.created_at.isoformat() if l.created_at else None,
        }
        for l in logs
    ]
    return jsonify(d), 200


@admin_bp.route("/api/admin/users/<int:user_id>/resend-verification", methods=["POST"])
@admin_required
def admin_resend_verification(user_id):
    actor = get_current_user()
    target = db.session.get(User, user_id)
    if not target:
        return jsonify({"status": "error", "message": "User not found."}), 404
    if target.is_verified:
        return jsonify({"status": "error", "message": "User email is already verified."}), 400

    VerificationCode.query.filter_by(user_id=target.id, purpose="email_verify", used=False).update({"used": True})
    raw_code = generate_otp_code()
    db.session.add(VerificationCode(
        user_id=target.id,
        purpose="email_verify",
        code_hash=hash_secret_token(raw_code),
        target_email=target.email,
        expires_at=utcnow() + timedelta(minutes=15),
    ))
    db.session.commit()

    send_verification_email(target.email, target.fullname, raw_code, purpose="email_verify")
    log_audit("ADMIN_RESENT_VERIFICATION", actor=actor, target_user=target, details=f"Admin resent verification code to {target.email}.")
    return jsonify({"status": "success", "message": f"Verification email sent to {target.email}."}), 200


@admin_bp.route("/api/admin/users/<int:user_id>/suspend", methods=["POST"])
@admin_required
def suspend_user(user_id):
    actor = get_current_user()
    target = db.session.get(User, user_id)
    if not target:
        return jsonify({"status": "error", "message": "User not found."}), 404
    if target.id == actor.id:
        return jsonify({"status": "error", "message": "You cannot suspend your own account."}), 400
    if target.role == "SUPER_ADMIN":
        return jsonify({"status": "error", "message": "SUPER_ADMIN accounts cannot be suspended."}), 403
    if target.role == "ADMIN" and actor.role != "SUPER_ADMIN":
        return jsonify({"status": "error", "message": "Only SUPER_ADMIN can suspend an ADMIN account."}), 403

    data = request.get_json(silent=True) or {}
    reason = (data.get("reason") or "Administrative action").strip()[:255]
    target.status = "suspended"
    target.suspended_reason = reason
    db.session.commit()

    log_audit("USER_SUSPENDED", actor=actor, target_user=target, details=f"Account suspended. Reason: {reason}")
    return jsonify({"status": "success", "message": f"{target.fullname} has been suspended."}), 200


@admin_bp.route("/api/admin/users/<int:user_id>/reactivate", methods=["POST"])
@admin_required
def reactivate_user(user_id):
    actor = get_current_user()
    target = db.session.get(User, user_id)
    if not target:
        return jsonify({"status": "error", "message": "User not found."}), 404
    if target.role == "ADMIN" and actor.role != "SUPER_ADMIN":
        return jsonify({"status": "error", "message": "Only SUPER_ADMIN can reactivate an ADMIN account."}), 403

    target.status = "active"
    target.suspended_reason = None
    target.failed_login_attempts = 0
    target.locked_until = None
    db.session.commit()

    log_audit("USER_REACTIVATED", actor=actor, target_user=target, details="Account reactivated by administrator.")
    return jsonify({"status": "success", "message": f"{target.fullname} has been reactivated."}), 200


@admin_bp.route("/api/admin/users/<int:user_id>/initiate-reset", methods=["POST"])
@admin_required
def admin_initiate_reset(user_id):
    actor = get_current_user()
    target = db.session.get(User, user_id)
    if not target:
        return jsonify({"status": "error", "message": "User not found."}), 404

    PasswordResetToken.query.filter_by(user_id=target.id, used=False).update({"used": True})
    raw_token = generate_reset_token()
    db.session.add(PasswordResetToken(
        user_id=target.id,
        token_hash=hash_secret_token(raw_token),
        expires_at=utcnow() + timedelta(minutes=30),
        initiated_by_admin_id=actor.id,
    ))
    db.session.commit()

    reset_url = url_for("home", _external=True) + f"?reset_token={raw_token}"
    send_password_reset_email(target.email, target.fullname, reset_url, initiated_by_admin=True)
    log_audit("ADMIN_PASSWORD_RESET_INITIATED", actor=actor, target_user=target, details="Admin initiated password reset email.")

    return jsonify({"status": "success", "message": f"Secure password reset link sent to {target.email}."}), 200


@admin_bp.route("/api/admin/users/<int:user_id>", methods=["DELETE"])
@admin_required
def admin_delete_user(user_id):
    actor = get_current_user()
    target = db.session.get(User, user_id)
    if not target:
        return jsonify({"status": "error", "message": "User not found."}), 404
    if target.id == actor.id:
        return jsonify({"status": "error", "message": "Use Account Settings to delete your own account."}), 400
    if target.role == "SUPER_ADMIN":
        return jsonify({"status": "error", "message": "SUPER_ADMIN accounts cannot be deleted here."}), 403
    if target.role == "ADMIN" and actor.role != "SUPER_ADMIN":
        return jsonify({"status": "error", "message": "Only SUPER_ADMIN can delete an ADMIN account."}), 403

    target_email = target.email
    target_name = target.fullname
    log_audit("USER_DELETED_BY_ADMIN", actor=actor, target_user=target, details=f"Deleted user {target_name} ({target_email}).")
    db.session.delete(target)
    db.session.commit()
    return jsonify({"status": "success", "message": f"Account {target_email} deleted."}), 200


@admin_bp.route("/api/admin/users/<int:user_id>/role", methods=["POST"])
@super_admin_required
def change_user_role(user_id):
    actor = get_current_user()
    target = db.session.get(User, user_id)
    if not target:
        return jsonify({"status": "error", "message": "User not found."}), 404

    data = request.get_json(silent=True) or {}
    new_role = (data.get("role") or "").strip().upper()
    if new_role not in ("USER", "ADMIN", "SUPER_ADMIN"):
        return jsonify({"status": "error", "message": "Invalid role."}), 400

    if target.id == actor.id and new_role != "SUPER_ADMIN":
        other_super = User.query.filter(User.role == "SUPER_ADMIN", User.id != actor.id).first()
        if not other_super:
            return jsonify({"status": "error", "message": "Cannot demote the only SUPER_ADMIN."}), 400

    old_role = target.role
    target.role = new_role
    db.session.commit()
    log_audit("ADMIN_ROLE_CHANGED", actor=actor, target_user=target, details=f"Role changed from {old_role} to {new_role}.")
    return jsonify({"status": "success", "message": f"{target.fullname} is now {new_role}."}), 200


@admin_bp.route("/api/admin/create-admin", methods=["POST"])
@super_admin_required
def create_admin_account():
    actor = get_current_user()
    data = request.get_json(silent=True) or {}
    fullname = (data.get("fullname") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    role = (data.get("role") or "ADMIN").strip().upper()

    if role not in ("ADMIN", "SUPER_ADMIN"):
        return jsonify({"status": "error", "message": "Role must be ADMIN or SUPER_ADMIN."}), 400
    if not fullname or not email or "@" not in email:
        return jsonify({"status": "error", "message": "Valid name and email are required."}), 400
    if User.query.filter_by(email=email).first():
        return jsonify({"status": "error", "message": "Email already registered."}), 400

    ok, errors = validate_password_policy(password)
    if not ok:
        return jsonify({"status": "error", "message": errors[0], "errors": errors}), 400

    new_admin = User(
        fullname=fullname,
        email=email,
        username=derive_unique_username(fullname, email),
        role=role,
        status="active",
        is_verified=True,
    )
    new_admin.sync_name_parts()
    new_admin.set_password(password)
    db.session.add(new_admin)
    db.session.commit()

    log_audit("ADMIN_ACCOUNT_CREATED", actor=actor, target_user=new_admin, details=f"SUPER_ADMIN created {role} account.")
    return jsonify({"status": "success", "message": f"{role} account created for {email}.", "user": new_admin.to_safe_dict()}), 201


# --- SUPPORT MANAGEMENT ---

@admin_bp.route("/api/admin/support", methods=["GET"])
@admin_required
def admin_list_support():
    status = (request.args.get("status") or "").strip()
    query = SupportRequest.query
    if status and status in VALID_SUPPORT_STATUSES:
        query = query.filter_by(status=status)

    items = []
    for r in query.order_by(SupportRequest.updated_at.desc()).all():
        items.append({
            "id": r.id,
            "user_id": r.user_id,
            "email": r.email,
            "name": r.name,
            "category": r.category,
            "subject": r.subject,
            "description": r.description,
            "status": r.status,
            "priority": r.priority,
            "resolution_summary": r.resolution_summary or "",
            "created_at": r.created_at.isoformat() if r.created_at else None,
            "updated_at": r.updated_at.isoformat() if r.updated_at else None,
            "messages": [
                {
                    "id": m.id,
                    "sender_role": m.sender_role,
                    "sender_name": m.sender_name,
                    "message": m.message,
                    "is_internal_note": m.is_internal_note,
                    "created_at": m.created_at.isoformat() if m.created_at else None,
                }
                for m in r.messages
            ],
        })
    return jsonify(items), 200


@admin_bp.route("/api/admin/support/<int:req_id>/update", methods=["POST"])
@admin_required
def admin_update_support(req_id):
    actor = get_current_user()
    req = db.session.get(SupportRequest, req_id)
    if not req:
        return jsonify({"status": "error", "message": "Support request not found."}), 404

    data = request.get_json(silent=True) or {}
    new_status = (data.get("status") or req.status).strip()
    if new_status not in VALID_SUPPORT_STATUSES:
        return jsonify({"status": "error", "message": "Invalid support status."}), 400

    req.status = new_status
    req.assigned_admin_id = actor.id
    if "resolution_summary" in data:
        req.resolution_summary = (data.get("resolution_summary") or "").strip() or None

    message_text = (data.get("message") or "").strip()
    is_internal = bool(data.get("is_internal_note", False))

    if message_text:
        db.session.add(SupportMessage(
            request_id=req.id,
            sender_id=actor.id,
            sender_role="admin",
            sender_name=actor.fullname,
            message=message_text,
            is_internal_note=is_internal,
        ))
        if not is_internal:
            send_support_notification(req.email, req.name, req.id, new_status, message_text)

    req.updated_at = utcnow()
    db.session.commit()

    log_audit("SUPPORT_REQUEST_UPDATED", actor=actor, details=f"Updated support #{req.id} -> {new_status} (internal={is_internal}).")
    return jsonify({"status": "success", "message": f"Support request #{req.id} updated."}), 200


@admin_bp.route("/api/admin/audit-logs", methods=["GET"])
@admin_required
def admin_audit_logs():
    event_type = (request.args.get("event_type") or "").strip()
    limit = min(request.args.get("limit", default=100, type=int), 500)

    query = AuditLog.query
    if event_type:
        query = query.filter(AuditLog.event_type == event_type)

    logs = query.order_by(AuditLog.created_at.desc()).limit(limit).all()
    return jsonify([
        {
            "id": l.id,
            "event_type": l.event_type,
            "actor_id": l.actor_id,
            "actor_email": l.actor_email,
            "target_user_id": l.target_user_id,
            "target_email": l.target_email,
            "details": l.details,
            "ip_address": l.ip_address,
            "created_at": l.created_at.isoformat() if l.created_at else None,
        }
        for l in logs
    ]), 200
