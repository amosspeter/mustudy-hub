from flask import Blueprint, request, jsonify
from models import db, Subject, Material, Concept, ConceptResource, Bookmark, RecentAccess, utcnow
from security import verified_required, get_current_user

learning_bp = Blueprint("learning", __name__)


def _serialize_resource(r: ConceptResource) -> dict:
    return {
        "id": r.id,
        "concept_id": r.concept_id,
        "resource_type": r.resource_type,
        "title": r.title,
        "url": r.url or "",
        "content": r.content or "",
        "language": r.language or "",
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


def _serialize_concept(c: Concept, bookmarked_concept_ids: set[int] | None = None) -> dict:
    return {
        "id": c.id,
        "subject_id": c.subject_id,
        "material_id": c.material_id,
        "term": c.term,
        "aliases": c.aliases or "",
        "summary": c.summary or "",
        "is_bookmarked": c.id in bookmarked_concept_ids if bookmarked_concept_ids is not None else False,
        "resources": [_serialize_resource(r) for r in c.resources],
        "created_at": c.created_at.isoformat() if c.created_at else None,
    }


def _serialize_material(m: Material, bookmarked_mat_ids: set[int] | None = None) -> dict:
    return {
        "id": m.id,
        "subject_id": m.subject_id,
        "title": m.title,
        "url": m.url or "",
        "category": m.category,
        "material_type": m.material_type or "link",
        "description": m.description or "",
        "content": m.content or "",
        "tags": m.tags or "",
        "is_bookmarked": m.id in bookmarked_mat_ids if bookmarked_mat_ids is not None else False,
        "concepts_count": len(m.concepts),
        "created_at": m.created_at.isoformat() if m.created_at else None,
    }


@learning_bp.route("/api/subjects", methods=["GET"])
@verified_required
def get_subjects():
    user = get_current_user()
    subjects = Subject.query.filter_by(user_id=user.id).order_by(Subject.created_at.desc()).all()
    bookmarked_mat_ids = {b.material_id for b in Bookmark.query.filter_by(user_id=user.id).all() if b.material_id}
    bookmarked_concept_ids = {b.concept_id for b in Bookmark.query.filter_by(user_id=user.id).all() if b.concept_id}

    result = []
    for sub in subjects:
        mats = [_serialize_material(m, bookmarked_mat_ids) for m in sub.materials]
        concepts = [_serialize_concept(c, bookmarked_concept_ids) for c in sub.concepts]
        result.append({
            "id": sub.id,
            "title": sub.title,
            "code": sub.code or "",
            "description": sub.description or "",
            "color": sub.color or "blue",
            "icon": sub.icon or "book",
            "materials": mats,
            "concepts": concepts,
            "created_at": sub.created_at.isoformat() if sub.created_at else None,
        })
    return jsonify(result), 200


@learning_bp.route("/api/subjects", methods=["POST"])
@verified_required
def create_subject():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    if not title:
        return jsonify({"status": "error", "message": "Subject title is required."}), 400

    new_subject = Subject(
        title=title[:100],
        code=(data.get("code") or "").strip()[:30] or None,
        description=(data.get("description") or "").strip() or None,
        color=(data.get("color") or "blue").strip()[:30],
        icon=(data.get("icon") or "book").strip()[:40],
        user_id=user.id,
    )
    db.session.add(new_subject)
    db.session.commit()
    return jsonify({"status": "success", "id": new_subject.id}), 201


@learning_bp.route("/api/subjects/<int:subject_id>", methods=["PUT", "DELETE"])
@verified_required
def manage_subject(subject_id):
    user = get_current_user()
    subject = Subject.query.filter_by(id=subject_id, user_id=user.id).first()
    if not subject:
        return jsonify({"status": "error", "message": "Subject not found."}), 404

    if request.method == "DELETE":
        db.session.delete(subject)
        db.session.commit()
        return jsonify({"status": "success", "message": "Subject deleted."}), 200

    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    if not title:
        return jsonify({"status": "error", "message": "Subject title is required."}), 400

    subject.title = title[:100]
    if "code" in data:
        subject.code = (data.get("code") or "").strip()[:30] or None
    if "description" in data:
        subject.description = (data.get("description") or "").strip() or None
    if "color" in data:
        subject.color = (data.get("color") or "blue").strip()[:30]
    if "icon" in data:
        subject.icon = (data.get("icon") or "book").strip()[:40]
    db.session.commit()
    return jsonify({"status": "success", "message": "Subject updated."}), 200


@learning_bp.route("/api/materials", methods=["POST"])
@verified_required
def create_material():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    subject_id = data.get("subject_id")
    subject = Subject.query.filter_by(id=subject_id, user_id=user.id).first()
    if not subject:
        return jsonify({"status": "error", "message": "Subject not found."}), 404

    title = (data.get("title") or "").strip()
    category = (data.get("category") or "Others").strip()
    url = (data.get("url") or "").strip()
    content = (data.get("content") or "").strip()

    if not title:
        return jsonify({"status": "error", "message": "Material title is required."}), 400
    if not url and not content:
        return jsonify({"status": "error", "message": "Provide a URL or lecture/study note content."}), 400

    new_material = Material(
        title=title[:120],
        url=url[:500] if url else "",
        category=category[:50],
        material_type=(data.get("material_type") or "link").strip()[:40],
        description=(data.get("description") or "").strip() or None,
        content=content or None,
        tags=(data.get("tags") or "").strip()[:255] or None,
        subject_id=subject.id,
    )
    db.session.add(new_material)
    db.session.commit()
    return jsonify({"status": "success", "id": new_material.id}), 201


@learning_bp.route("/api/materials/<int:material_id>", methods=["PUT", "DELETE"])
@verified_required
def manage_material(material_id):
    user = get_current_user()
    material = db.session.get(Material, material_id)
    if not material:
        return jsonify({"status": "error", "message": "Material not found."}), 404
    if material.subject.user_id != user.id:
        return jsonify({"status": "error", "message": "Unauthorized action."}), 403

    if request.method == "DELETE":
        db.session.delete(material)
        db.session.commit()
        return jsonify({"status": "success", "message": "Material deleted."}), 200

    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    if not title:
        return jsonify({"status": "error", "message": "Material title is required."}), 400

    material.title = title[:120]
    material.url = (data.get("url") or "").strip()[:500]
    material.category = (data.get("category") or material.category).strip()[:50]
    if "material_type" in data:
        material.material_type = (data.get("material_type") or "link").strip()[:40]
    if "description" in data:
        material.description = (data.get("description") or "").strip() or None
    if "content" in data:
        material.content = (data.get("content") or "").strip() or None
    if "tags" in data:
        material.tags = (data.get("tags") or "").strip()[:255] or None
    db.session.commit()
    return jsonify({"status": "success", "message": "Material updated."}), 200


@learning_bp.route("/api/materials/<int:material_id>/access", methods=["POST"])
@verified_required
def record_material_access(material_id):
    user = get_current_user()
    material = db.session.get(Material, material_id)
    if not material or material.subject.user_id != user.id:
        return jsonify({"status": "error", "message": "Material not found."}), 404

    prefs = user.get_preferences()
    if not prefs.get("privacy", {}).get("track_recent_materials", True):
        return jsonify({"status": "success", "tracked": False}), 200

    existing = RecentAccess.query.filter_by(user_id=user.id, material_id=material_id).first()
    if existing:
        existing.accessed_at = utcnow()
    else:
        db.session.add(RecentAccess(user_id=user.id, material_id=material_id))
    db.session.commit()
    return jsonify({"status": "success", "tracked": True}), 200


@learning_bp.route("/api/subjects/<int:subject_id>/concepts", methods=["GET"])
@verified_required
def get_subject_concepts(subject_id):
    user = get_current_user()
    subject = Subject.query.filter_by(id=subject_id, user_id=user.id).first()
    if not subject:
        return jsonify({"status": "error", "message": "Subject not found."}), 404

    material_id = request.args.get("material_id", type=int)
    query = Concept.query.filter_by(subject_id=subject.id, user_id=user.id)
    if material_id:
        query = query.filter((Concept.material_id == material_id) | (Concept.material_id.is_(None)))
    concepts = query.order_by(Concept.term.asc()).all()
    bookmarked_concept_ids = {b.concept_id for b in Bookmark.query.filter_by(user_id=user.id).all() if b.concept_id}
    return jsonify([_serialize_concept(c, bookmarked_concept_ids) for c in concepts]), 200


@learning_bp.route("/api/concepts", methods=["POST"])
@verified_required
def create_concept():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    subject_id = data.get("subject_id")
    material_id = data.get("material_id") or None
    term = (data.get("term") or "").strip()

    if not term:
        return jsonify({"status": "error", "message": "Concept word or phrase is required."}), 400

    subject = Subject.query.filter_by(id=subject_id, user_id=user.id).first()
    if not subject:
        return jsonify({"status": "error", "message": "Subject not found."}), 404

    if material_id:
        mat = Material.query.filter_by(id=material_id, subject_id=subject.id).first()
        if not mat:
            return jsonify({"status": "error", "message": "Material not found in this subject."}), 404

    concept = Concept(
        subject_id=subject.id,
        material_id=material_id,
        user_id=user.id,
        term=term[:120],
        aliases=(data.get("aliases") or "").strip()[:255] or None,
        summary=(data.get("summary") or "").strip() or None,
    )
    db.session.add(concept)
    db.session.flush()

    for res in data.get("resources") or []:
        r_title = (res.get("title") or "").strip()
        r_type = (res.get("resource_type") or "note").strip()
        if r_title:
            db.session.add(ConceptResource(
                concept_id=concept.id,
                resource_type=r_type[:30],
                title=r_title[:150],
                url=(res.get("url") or "").strip()[:500] or None,
                content=(res.get("content") or "").strip() or None,
                language=(res.get("language") or "").strip()[:40] or None,
            ))

    db.session.commit()
    return jsonify({"status": "success", "concept": _serialize_concept(concept)}), 201


@learning_bp.route("/api/concepts/<int:concept_id>", methods=["PUT", "DELETE"])
@verified_required
def manage_concept(concept_id):
    user = get_current_user()
    concept = Concept.query.filter_by(id=concept_id, user_id=user.id).first()
    if not concept:
        return jsonify({"status": "error", "message": "Concept not found."}), 404

    if request.method == "DELETE":
        db.session.delete(concept)
        db.session.commit()
        return jsonify({"status": "success", "message": "Concept deleted."}), 200

    data = request.get_json(silent=True) or {}
    term = (data.get("term") or "").strip()
    if not term:
        return jsonify({"status": "error", "message": "Concept term is required."}), 400
    concept.term = term[:120]
    if "aliases" in data:
        concept.aliases = (data.get("aliases") or "").strip()[:255] or None
    if "summary" in data:
        concept.summary = (data.get("summary") or "").strip() or None
    if "material_id" in data:
        concept.material_id = data.get("material_id") or None
    db.session.commit()
    return jsonify({"status": "success", "concept": _serialize_concept(concept)}), 200


@learning_bp.route("/api/concepts/<int:concept_id>/resources", methods=["POST"])
@verified_required
def add_concept_resource(concept_id):
    user = get_current_user()
    concept = Concept.query.filter_by(id=concept_id, user_id=user.id).first()
    if not concept:
        return jsonify({"status": "error", "message": "Concept not found."}), 404

    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    resource_type = (data.get("resource_type") or "note").strip()
    if not title:
        return jsonify({"status": "error", "message": "Resource title is required."}), 400
    if resource_type not in ("note", "website", "pdf", "video", "code"):
        return jsonify({"status": "error", "message": "Invalid resource type."}), 400

    res = ConceptResource(
        concept_id=concept.id,
        resource_type=resource_type,
        title=title[:150],
        url=(data.get("url") or "").strip()[:500] or None,
        content=(data.get("content") or "").strip() or None,
        language=(data.get("language") or "").strip()[:40] or None,
    )
    db.session.add(res)
    db.session.commit()
    return jsonify({"status": "success", "resource": _serialize_resource(res)}), 201


@learning_bp.route("/api/concept-resources/<int:resource_id>", methods=["PUT", "DELETE"])
@verified_required
def manage_concept_resource(resource_id):
    user = get_current_user()
    res = db.session.get(ConceptResource, resource_id)
    if not res or res.concept.user_id != user.id:
        return jsonify({"status": "error", "message": "Resource not found."}), 404

    if request.method == "DELETE":
        db.session.delete(res)
        db.session.commit()
        return jsonify({"status": "success", "message": "Resource deleted."}), 200

    data = request.get_json(silent=True) or {}
    title = (data.get("title") or "").strip()
    if not title:
        return jsonify({"status": "error", "message": "Resource title is required."}), 400

    res.title = title[:150]
    if "resource_type" in data and data["resource_type"] in ("note", "website", "pdf", "video", "code"):
        res.resource_type = data["resource_type"]
    if "url" in data:
        res.url = (data.get("url") or "").strip()[:500] or None
    if "content" in data:
        res.content = (data.get("content") or "").strip() or None
    if "language" in data:
        res.language = (data.get("language") or "").strip()[:40] or None
    db.session.commit()
    return jsonify({"status": "success", "resource": _serialize_resource(res)}), 200


@learning_bp.route("/api/library", methods=["GET"])
@verified_required
def search_library():
    user = get_current_user()
    q = (request.args.get("q") or "").strip().lower()
    category = (request.args.get("category") or "").strip()
    mtype = (request.args.get("type") or "").strip()
    subject_id = request.args.get("subject_id", type=int)

    bookmarked_mat_ids = {b.material_id for b in Bookmark.query.filter_by(user_id=user.id).all() if b.material_id}
    bookmarked_concept_ids = {b.concept_id for b in Bookmark.query.filter_by(user_id=user.id).all() if b.concept_id}

    mat_query = Material.query.join(Subject).filter(Subject.user_id == user.id)
    if subject_id:
        mat_query = mat_query.filter(Material.subject_id == subject_id)
    if category:
        mat_query = mat_query.filter(Material.category == category)
    if mtype:
        mat_query = mat_query.filter(Material.material_type == mtype)

    materials = []
    for m in mat_query.order_by(Material.created_at.desc()).all():
        if q:
            haystack = f"{m.title} {m.description or ''} {m.tags or ''} {m.content or ''} {m.subject.title}".lower()
            if q not in haystack:
                continue
        item = _serialize_material(m, bookmarked_mat_ids)
        item["subject_title"] = m.subject.title
        materials.append(item)

    concept_query = Concept.query.filter_by(user_id=user.id)
    if subject_id:
        concept_query = concept_query.filter(Concept.subject_id == subject_id)
    concepts = []
    for c in concept_query.order_by(Concept.term.asc()).all():
        if q:
            haystack = f"{c.term} {c.aliases or ''} {c.summary or ''}".lower()
            if q not in haystack:
                continue
        item = _serialize_concept(c, bookmarked_concept_ids)
        item["subject_title"] = c.subject.title
        concepts.append(item)

    return jsonify({"materials": materials, "concepts": concepts}), 200


@learning_bp.route("/api/bookmarks", methods=["GET"])
@verified_required
def get_bookmarks():
    user = get_current_user()
    bms = Bookmark.query.filter_by(user_id=user.id).order_by(Bookmark.created_at.desc()).all()
    materials = []
    concepts = []
    for b in bms:
        if b.material_id and b.material:
            d = _serialize_material(b.material, {b.material_id})
            d["subject_title"] = b.material.subject.title
            d["bookmarked_at"] = b.created_at.isoformat()
            materials.append(d)
        elif b.concept_id and b.concept:
            d = _serialize_concept(b.concept, {b.concept_id})
            d["subject_title"] = b.concept.subject.title
            d["bookmarked_at"] = b.created_at.isoformat()
            concepts.append(d)
    return jsonify({"materials": materials, "concepts": concepts}), 200


@learning_bp.route("/api/bookmarks/toggle", methods=["POST"])
@verified_required
def toggle_bookmark():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    material_id = data.get("material_id")
    concept_id = data.get("concept_id")

    if material_id:
        mat = db.session.get(Material, material_id)
        if not mat or mat.subject.user_id != user.id:
            return jsonify({"status": "error", "message": "Material not found."}), 404
        existing = Bookmark.query.filter_by(user_id=user.id, material_id=material_id).first()
        if existing:
            db.session.delete(existing)
            db.session.commit()
            return jsonify({"status": "success", "bookmarked": False}), 200
        db.session.add(Bookmark(user_id=user.id, material_id=material_id))
        db.session.commit()
        return jsonify({"status": "success", "bookmarked": True}), 200

    if concept_id:
        concept = Concept.query.filter_by(id=concept_id, user_id=user.id).first()
        if not concept:
            return jsonify({"status": "error", "message": "Concept not found."}), 404
        existing = Bookmark.query.filter_by(user_id=user.id, concept_id=concept_id).first()
        if existing:
            db.session.delete(existing)
            db.session.commit()
            return jsonify({"status": "success", "bookmarked": False}), 200
        db.session.add(Bookmark(user_id=user.id, concept_id=concept_id))
        db.session.commit()
        return jsonify({"status": "success", "bookmarked": True}), 200

    return jsonify({"status": "error", "message": "Specify material_id or concept_id."}), 400


@learning_bp.route("/api/recent", methods=["GET"])
@verified_required
def get_recent_materials():
    user = get_current_user()
    recents = (
        RecentAccess.query.filter_by(user_id=user.id)
        .order_by(RecentAccess.accessed_at.desc())
        .limit(10)
        .all()
    )
    bookmarked_mat_ids = {b.material_id for b in Bookmark.query.filter_by(user_id=user.id).all() if b.material_id}
    items = []
    for r in recents:
        if r.material:
            d = _serialize_material(r.material, bookmarked_mat_ids)
            d["subject_title"] = r.material.subject.title
            d["accessed_at"] = r.accessed_at.isoformat()
            items.append(d)
    return jsonify(items), 200
