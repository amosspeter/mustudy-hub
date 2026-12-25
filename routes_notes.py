import os
import uuid
from flask import Blueprint, request, jsonify, current_app, url_for
from models import db, Note, Subject, utcnow
from security import verified_required, get_current_user

notes_bp = Blueprint("notes", __name__)

ALLOWED_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".gif", ".webp"}
MAX_IMAGE_BYTES = 5 * 1024 * 1024


def _serialize_note(n: Note) -> dict:
    return {
        "id": n.id,
        "subject_id": n.subject_id,
        "subject_title": n.subject.title if n.subject else "",
        "title": n.title,
        "content": n.content or "",
        "image_url": n.image_url or "",
        "image_position": n.image_position or "top",
        "created_at": n.created_at.isoformat() if n.created_at else None,
        "updated_at": n.updated_at.isoformat() if n.updated_at else None,
    }


@notes_bp.route("/api/notes", methods=["GET"])
@verified_required
def list_notes():
    user = get_current_user()
    subject_id = request.args.get("subject_id", type=int)
    q = (request.args.get("q") or "").strip().lower()

    query = Note.query.filter_by(user_id=user.id)
    if subject_id:
        query = query.filter_by(subject_id=subject_id)

    notes = query.order_by(Note.updated_at.desc(), Note.created_at.desc()).all()
    result = []
    for n in notes:
        if q and q not in f"{n.title} {n.content or ''}".lower():
            continue
        result.append(_serialize_note(n))
    return jsonify(result), 200


@notes_bp.route("/api/notes", methods=["POST"])
@verified_required
def create_note():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    content = data.get("content") or ""
    subject_id = data.get("subject_id") or None
    image_url = (data.get("image_url") or "").strip()[:500] or None
    image_position = (data.get("image_position") or "top").strip().lower()

    if not title:
        return jsonify({"status": "error", "message": "Note title is required."}), 400
    if image_position not in ("top", "bottom", "none"):
        image_position = "top"

    if subject_id:
        sub = Subject.query.filter_by(id=subject_id, user_id=user.id).first()
        if not sub:
            return jsonify({"status": "error", "message": "Subject not found."}), 404

    if image_url and not (image_url.startswith("http://") or image_url.startswith("https://") or image_url.startswith("/static/")):
        return jsonify({"status": "error", "message": "Image URL must be http(s) or an uploaded image."}), 400

    note = Note(
        user_id=user.id,
        subject_id=subject_id,
        title=title[:200],
        content=content,
        image_url=image_url,
        image_position=image_position,
    )
    db.session.add(note)
    db.session.commit()
    return jsonify({"status": "success", "note": _serialize_note(note)}), 201


@notes_bp.route("/api/notes/<int:note_id>", methods=["PUT", "DELETE"])
@verified_required
def manage_note(note_id):
    user = get_current_user()
    note = Note.query.filter_by(id=note_id, user_id=user.id).first()
    if not note:
        return jsonify({"status": "error", "message": "Note not found."}), 404

    if request.method == "DELETE":
        db.session.delete(note)
        db.session.commit()
        return jsonify({"status": "success", "message": "Note deleted."}), 200

    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    if not title:
        return jsonify({"status": "error", "message": "Note title is required."}), 400

    subject_id = data.get("subject_id") or None
    if subject_id:
        sub = Subject.query.filter_by(id=subject_id, user_id=user.id).first()
        if not sub:
            return jsonify({"status": "error", "message": "Subject not found."}), 404

    image_url = (data.get("image_url") or "").strip()[:500] or None
    if image_url and not (image_url.startswith("http://") or image_url.startswith("https://") or image_url.startswith("/static/")):
        return jsonify({"status": "error", "message": "Image URL must be http(s) or an uploaded image."}), 400

    image_position = (data.get("image_position") or "top").strip().lower()
    if image_position not in ("top", "bottom", "none"):
        image_position = "top"

    note.title = title[:200]
    note.content = data.get("content") or ""
    note.subject_id = subject_id
    note.image_url = image_url
    note.image_position = image_position
    note.updated_at = utcnow()
    db.session.commit()
    return jsonify({"status": "success", "note": _serialize_note(note)}), 200


@notes_bp.route("/api/notes/upload-image", methods=["POST"])
@verified_required
def upload_note_image():
    if "image" not in request.files:
        return jsonify({"status": "error", "message": "No image file provided."}), 400

    file = request.files["image"]
    if not file or not file.filename:
        return jsonify({"status": "error", "message": "Empty filename."}), 400

    _, ext = os.path.splitext(file.filename.lower())
    if ext not in ALLOWED_IMAGE_EXTENSIONS:
        return jsonify({"status": "error", "message": "Unsupported image type. Use PNG, JPG, GIF, or WEBP."}), 400

    data = file.read()
    if len(data) > MAX_IMAGE_BYTES:
        return jsonify({"status": "error", "message": "Image must be 5 MB or smaller."}), 400

    upload_dir = os.path.join(current_app.root_path, "static", "uploads", "notes")
    os.makedirs(upload_dir, exist_ok=True)
    filename = f"{uuid.uuid4().hex}{ext}"
    with open(os.path.join(upload_dir, filename), "wb") as f:
        f.write(data)

    return jsonify({"status": "success", "url": url_for("static", filename=f"uploads/notes/{filename}")}), 201
