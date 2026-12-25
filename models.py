import json
from datetime import datetime, timezone
from flask_sqlalchemy import SQLAlchemy
from sqlalchemy import text, inspect
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError, VerificationError, InvalidHashError
from werkzeug.security import check_password_hash as werkzeug_check_password_hash

db = SQLAlchemy()
ph = PasswordHasher(time_cost=2, memory_cost=65536, parallelism=2)


def utcnow():
    return datetime.now(timezone.utc).replace(tzinfo=None)


DEFAULT_PREFERENCES = {
    "appearance": {
        "theme": "light",
        "accent": "ocean",
        "reduce_motion": False,
        "compact_density": False,
    },
    "learning": {
        "default_preview_mode": "side_panel",
        "auto_highlight_concepts": True,
        "show_onboarding_tips": True,
        "default_material_category": "Notes-Books",
    },
    "notifications": {
        "email_security_alerts": True,
        "email_support_updates": True,
        "in_app_reminders": True,
    },
    "privacy": {
        "show_academic_profile": True,
        "track_recent_materials": True,
    },
}


class User(db.Model):
    __tablename__ = "users"

    id = db.Column(db.Integer, primary_key=True)
    fullname = db.Column(db.String(100), nullable=False)
    email = db.Column(db.String(120), unique=True, nullable=False, index=True)
    username = db.Column(db.String(50), unique=True, nullable=False, index=True)
    password_hash = db.Column(db.String(255), nullable=False)
    is_verified = db.Column(db.Boolean, default=False, nullable=False)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)

    # Role & Account Status
    role = db.Column(db.String(20), default="USER", nullable=False, index=True)  # USER, ADMIN, SUPER_ADMIN
    status = db.Column(db.String(20), default="active", nullable=False, index=True)  # active, suspended
    suspended_reason = db.Column(db.String(255), nullable=True)

    # Personal Profile
    first_name = db.Column(db.String(60), nullable=True)
    middle_name = db.Column(db.String(60), nullable=True)
    last_name = db.Column(db.String(60), nullable=True)
    bio = db.Column(db.Text, nullable=True)
    country = db.Column(db.String(80), nullable=True)
    avatar_url = db.Column(db.String(500), nullable=True)

    # Academic Profile
    university = db.Column(db.String(150), nullable=True)
    faculty = db.Column(db.String(150), nullable=True)
    programme = db.Column(db.String(150), nullable=True)
    year_of_study = db.Column(db.String(40), nullable=True)
    academic_interests = db.Column(db.Text, nullable=True)

    # Security & Session Metadata
    last_login_at = db.Column(db.DateTime, nullable=True)
    failed_login_attempts = db.Column(db.Integer, default=0, nullable=False)
    locked_until = db.Column(db.DateTime, nullable=True)
    pending_email = db.Column(db.String(120), nullable=True)
    preferences_json = db.Column(db.Text, nullable=True)

    # Relationships
    subjects = db.relationship("Subject", backref="owner", cascade="all, delete-orphan", lazy=True)
    concepts = db.relationship("Concept", backref="owner", cascade="all, delete-orphan", lazy=True)
    bookmarks = db.relationship("Bookmark", backref="user", cascade="all, delete-orphan", lazy=True)
    recent_accesses = db.relationship("RecentAccess", backref="user", cascade="all, delete-orphan", lazy=True)
    verification_codes = db.relationship("VerificationCode", backref="user", cascade="all, delete-orphan", lazy=True)
    password_reset_tokens = db.relationship("PasswordResetToken", backref="user", cascade="all, delete-orphan", lazy=True)

    def set_password(self, password: str):
        self.password_hash = ph.hash(password)

    def check_password(self, password: str) -> bool:
        if not self.password_hash:
            return False
        if self.password_hash.startswith("$argon2"):
            try:
                valid = ph.verify(self.password_hash, password)
                if valid and ph.check_needs_rehash(self.password_hash):
                    self.password_hash = ph.hash(password)
                return valid
            except (VerifyMismatchError, VerificationError, InvalidHashError):
                return False
        # Legacy werkzeug hash fallback (preserves existing users)
        if werkzeug_check_password_hash(self.password_hash, password):
            # Transparently upgrade to Argon2id
            self.password_hash = ph.hash(password)
            return True
        return False

    def get_preferences(self) -> dict:
        prefs = json.loads(json.dumps(DEFAULT_PREFERENCES))
        if self.preferences_json:
            try:
                stored = json.loads(self.preferences_json)
                for section, vals in stored.items():
                    if section in prefs and isinstance(vals, dict):
                        prefs[section].update(vals)
            except (ValueError, TypeError):
                pass
        return prefs

    def set_preferences(self, updates: dict):
        prefs = self.get_preferences()
        for section, vals in updates.items():
            if section in prefs and isinstance(vals, dict):
                prefs[section].update(vals)
        self.preferences_json = json.dumps(prefs)

    def sync_name_parts(self):
        parts = [p.strip() for p in (self.fullname or "").split() if p.strip()]
        if not self.first_name and parts:
            self.first_name = parts[0]
        if not self.last_name and len(parts) > 1:
            self.last_name = parts[-1]
        if not self.middle_name and len(parts) > 2:
            self.middle_name = " ".join(parts[1:-1])

    def to_safe_dict(self, include_private=False) -> dict:
        self.sync_name_parts()
        data = {
            "id": self.id,
            "fullname": self.fullname,
            "email": self.email,
            "username": self.username,
            "role": self.role,
            "status": self.status,
            "is_verified": bool(self.is_verified),
            "first_name": self.first_name or "",
            "middle_name": self.middle_name or "",
            "last_name": self.last_name or "",
            "bio": self.bio or "",
            "country": self.country or "",
            "avatar_url": self.avatar_url or "",
            "university": self.university or "",
            "faculty": self.faculty or "",
            "programme": self.programme or "",
            "year_of_study": self.year_of_study or "",
            "academic_interests": self.academic_interests or "",
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "last_login_at": self.last_login_at.isoformat() if self.last_login_at else None,
        }
        if include_private:
            data["pending_email"] = self.pending_email
            data["suspended_reason"] = self.suspended_reason
            data["preferences"] = self.get_preferences()
        return data


class VerificationCode(db.Model):
    __tablename__ = "verification_codes"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    purpose = db.Column(db.String(30), nullable=False, default="email_verify")  # email_verify, email_change
    code_hash = db.Column(db.String(255), nullable=False)
    target_email = db.Column(db.String(120), nullable=False)
    expires_at = db.Column(db.DateTime, nullable=False)
    attempts = db.Column(db.Integer, default=0, nullable=False)
    used = db.Column(db.Boolean, default=False, nullable=False)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)


class PasswordResetToken(db.Model):
    __tablename__ = "password_reset_tokens"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    token_hash = db.Column(db.String(255), unique=True, nullable=False, index=True)
    expires_at = db.Column(db.DateTime, nullable=False)
    used = db.Column(db.Boolean, default=False, nullable=False)
    initiated_by_admin_id = db.Column(db.Integer, nullable=True)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)


class Subject(db.Model):
    __tablename__ = "subjects"

    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(100), nullable=False)
    code = db.Column(db.String(30), nullable=True)
    description = db.Column(db.Text, nullable=True)
    color = db.Column(db.String(30), default="blue", nullable=False)
    icon = db.Column(db.String(40), default="book", nullable=False)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)
    updated_at = db.Column(db.DateTime, default=utcnow, onupdate=utcnow)

    # Relationships
    materials = db.relationship("Material", backref="subject", cascade="all, delete-orphan", lazy=True)
    concepts = db.relationship("Concept", backref="subject", cascade="all, delete-orphan", lazy=True)


class Material(db.Model):
    __tablename__ = "materials"

    id = db.Column(db.Integer, primary_key=True)
    title = db.Column(db.String(120), nullable=False)
    url = db.Column(db.String(500), nullable=True)
    category = db.Column(db.String(50), nullable=False)
    material_type = db.Column(db.String(40), default="link", nullable=False)  # lecture_note, pdf, book, website, video, assignment, code, lesson, link
    description = db.Column(db.Text, nullable=True)
    content = db.Column(db.Text, nullable=True)
    tags = db.Column(db.String(255), nullable=True)
    subject_id = db.Column(db.Integer, db.ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)
    updated_at = db.Column(db.DateTime, default=utcnow, onupdate=utcnow)

    # Relationships
    concepts = db.relationship("Concept", backref="material", cascade="all, delete-orphan", lazy=True)
    bookmarks = db.relationship("Bookmark", backref="material", cascade="all, delete-orphan", lazy=True)
    recent_accesses = db.relationship("RecentAccess", backref="material", cascade="all, delete-orphan", lazy=True)


class Concept(db.Model):
    __tablename__ = "concepts"

    id = db.Column(db.Integer, primary_key=True)
    subject_id = db.Column(db.Integer, db.ForeignKey("subjects.id", ondelete="CASCADE"), nullable=False, index=True)
    material_id = db.Column(db.Integer, db.ForeignKey("materials.id", ondelete="CASCADE"), nullable=True, index=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    term = db.Column(db.String(120), nullable=False, index=True)
    aliases = db.Column(db.String(255), nullable=True)
    summary = db.Column(db.Text, nullable=True)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)
    updated_at = db.Column(db.DateTime, default=utcnow, onupdate=utcnow)

    resources = db.relationship("ConceptResource", backref="concept", cascade="all, delete-orphan", lazy=True)
    bookmarks = db.relationship("Bookmark", backref="concept", cascade="all, delete-orphan", lazy=True)


class ConceptResource(db.Model):
    __tablename__ = "concept_resources"

    id = db.Column(db.Integer, primary_key=True)
    concept_id = db.Column(db.Integer, db.ForeignKey("concepts.id", ondelete="CASCADE"), nullable=False, index=True)
    resource_type = db.Column(db.String(30), nullable=False)  # note, website, pdf, video, code
    title = db.Column(db.String(150), nullable=False)
    url = db.Column(db.String(500), nullable=True)
    content = db.Column(db.Text, nullable=True)
    language = db.Column(db.String(40), nullable=True)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)
    updated_at = db.Column(db.DateTime, default=utcnow, onupdate=utcnow)


class Bookmark(db.Model):
    __tablename__ = "bookmarks"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    material_id = db.Column(db.Integer, db.ForeignKey("materials.id", ondelete="CASCADE"), nullable=True, index=True)
    concept_id = db.Column(db.Integer, db.ForeignKey("concepts.id", ondelete="CASCADE"), nullable=True, index=True)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)


class RecentAccess(db.Model):
    __tablename__ = "recent_accesses"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    material_id = db.Column(db.Integer, db.ForeignKey("materials.id", ondelete="CASCADE"), nullable=False, index=True)
    accessed_at = db.Column(db.DateTime, default=utcnow, nullable=False, index=True)


class SupportRequest(db.Model):
    __tablename__ = "support_requests"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    email = db.Column(db.String(120), nullable=False, index=True)
    name = db.Column(db.String(100), nullable=False)
    category = db.Column(db.String(50), default="account_access", nullable=False)
    subject = db.Column(db.String(150), nullable=False)
    description = db.Column(db.Text, nullable=False)
    status = db.Column(db.String(30), default="Open", nullable=False, index=True)  # Open, In Progress, Waiting for User, Resolved, Closed
    priority = db.Column(db.String(20), default="Normal", nullable=False)
    assigned_admin_id = db.Column(db.Integer, nullable=True)
    resolution_summary = db.Column(db.Text, nullable=True)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)
    updated_at = db.Column(db.DateTime, default=utcnow, onupdate=utcnow)

    messages = db.relationship("SupportMessage", backref="request", cascade="all, delete-orphan", lazy=True, order_by="SupportMessage.created_at.asc()")


class SupportMessage(db.Model):
    __tablename__ = "support_messages"

    id = db.Column(db.Integer, primary_key=True)
    request_id = db.Column(db.Integer, db.ForeignKey("support_requests.id", ondelete="CASCADE"), nullable=False, index=True)
    sender_id = db.Column(db.Integer, nullable=True)
    sender_role = db.Column(db.String(20), default="user", nullable=False)  # user, admin, system
    sender_name = db.Column(db.String(100), nullable=False)
    message = db.Column(db.Text, nullable=False)
    is_internal_note = db.Column(db.Boolean, default=False, nullable=False)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)


class AuditLog(db.Model):
    __tablename__ = "audit_logs"

    id = db.Column(db.Integer, primary_key=True)
    event_type = db.Column(db.String(80), nullable=False, index=True)
    actor_id = db.Column(db.Integer, nullable=True, index=True)
    actor_email = db.Column(db.String(120), nullable=True)
    target_user_id = db.Column(db.Integer, nullable=True, index=True)
    target_email = db.Column(db.String(120), nullable=True)
    details = db.Column(db.Text, nullable=True)
    ip_address = db.Column(db.String(64), nullable=True)
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False, index=True)


class Note(db.Model):
    __tablename__ = "notes"

    id = db.Column(db.Integer, primary_key=True)
    user_id = db.Column(db.Integer, db.ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    subject_id = db.Column(db.Integer, db.ForeignKey("subjects.id", ondelete="SET NULL"), nullable=True, index=True)
    title = db.Column(db.String(200), nullable=False)
    content = db.Column(db.Text, nullable=False, default="")
    image_url = db.Column(db.String(500), nullable=True)
    image_position = db.Column(db.String(20), nullable=False, default="top")  # top, bottom, none
    created_at = db.Column(db.DateTime, default=utcnow, nullable=False)
    updated_at = db.Column(db.DateTime, default=utcnow, onupdate=utcnow)

    owner = db.relationship("User", backref=db.backref("notes", cascade="all, delete-orphan", lazy=True))
    subject = db.relationship("Subject", backref=db.backref("notes", lazy=True))


def ensure_schema():
    """Create new tables and safely add new columns to existing SQLite tables without data loss."""
    db.create_all()
    inspector = inspect(db.engine)

    migrations = {
        "users": [
            ("role", "VARCHAR(20) NOT NULL DEFAULT 'USER'"),
            ("status", "VARCHAR(20) NOT NULL DEFAULT 'active'"),
            ("suspended_reason", "VARCHAR(255)"),
            ("first_name", "VARCHAR(60)"),
            ("middle_name", "VARCHAR(60)"),
            ("last_name", "VARCHAR(60)"),
            ("bio", "TEXT"),
            ("country", "VARCHAR(80)"),
            ("avatar_url", "VARCHAR(500)"),
            ("university", "VARCHAR(150)"),
            ("faculty", "VARCHAR(150)"),
            ("programme", "VARCHAR(150)"),
            ("year_of_study", "VARCHAR(40)"),
            ("academic_interests", "TEXT"),
            ("last_login_at", "DATETIME"),
            ("failed_login_attempts", "INTEGER NOT NULL DEFAULT 0"),
            ("locked_until", "DATETIME"),
            ("pending_email", "VARCHAR(120)"),
            ("preferences_json", "TEXT"),
        ],
        "subjects": [
            ("code", "VARCHAR(30)"),
            ("description", "TEXT"),
            ("color", "VARCHAR(30) NOT NULL DEFAULT 'blue'"),
            ("icon", "VARCHAR(40) NOT NULL DEFAULT 'book'"),
            ("updated_at", "DATETIME"),
        ],
        "materials": [
            ("material_type", "VARCHAR(40) NOT NULL DEFAULT 'link'"),
            ("description", "TEXT"),
            ("content", "TEXT"),
            ("tags", "VARCHAR(255)"),
            ("updated_at", "DATETIME"),
        ],
    }

    for table_name, cols in migrations.items():
        if table_name not in inspector.get_table_names():
            continue
        existing_cols = {c["name"] for c in inspector.get_columns(table_name)}
        for col_name, col_def in cols:
            if col_name not in existing_cols:
                db.session.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))
    db.session.commit()