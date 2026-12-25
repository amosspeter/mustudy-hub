import re
import pytest
from app import create_app
from models import db, User, AuditLog
from security import reset_rate_limits


@pytest.fixture
def client(tmp_path):
    db_file = tmp_path / "test_mustudy.db"
    app = create_app({
        "TESTING": True,
        "SQLALCHEMY_DATABASE_URI": f"sqlite:///{db_file}",
        "MAIL_SUPPRESS_SEND": True,
        "SECRET_KEY": "test-secret-key-for-pytest",
    })
    reset_rate_limits()
    with app.test_client() as client:
        yield client, app


def _last_otp_from_outbox(app):
    outbox = app.extensions.get("mustudy_outbox", [])
    assert outbox, "Expected email in outbox"
    text = outbox[-1]["text"]
    m = re.search(r"\b(\d{6})\b", text)
    assert m, f"Expected 6-digit OTP in email: {text}"
    return m.group(1)


def _last_reset_token_from_outbox(app):
    outbox = app.extensions.get("mustudy_outbox", [])
    assert outbox, "Expected reset email in outbox"
    text = outbox[-1]["text"]
    m = re.search(r"reset_token=([A-Za-z0-9_\-]+)", text)
    assert m, f"Expected reset_token in email: {text}"
    return m.group(1)


def test_setup_super_admin_once_and_lock(client):
    c, app = client
    assert c.get("/api/setup/status").get_json()["setup_required"] is True

    # Weak password rejected
    res = c.post("/api/setup/init", json={
        "fullname": "Platform Owner",
        "email": "owner@mustudy.edu",
        "password": "weak",
        "confirm_password": "weak",
    })
    assert res.status_code == 400

    # Valid setup request
    res = c.post("/api/setup/init", json={
        "fullname": "Platform Owner",
        "email": "owner@mustudy.edu",
        "password": "Owner@Password123!",
        "confirm_password": "Owner@Password123!",
    })
    assert res.status_code == 201
    otp = _last_otp_from_outbox(app)

    # Verify email activates SUPER_ADMIN
    res = c.post("/api/verify-email", json={"email": "owner@mustudy.edu", "code": otp})
    assert res.status_code == 200
    assert res.get_json()["user"]["role"] == "SUPER_ADMIN"

    # Setup is now permanently disabled
    assert c.get("/api/setup/status").get_json()["setup_required"] is False
    res2 = c.post("/api/setup/init", json={
        "fullname": "Attacker",
        "email": "attacker@mustudy.edu",
        "password": "Owner@Password123!",
        "confirm_password": "Owner@Password123!",
    })
    assert res2.status_code == 403
    assert c.get("/setup").status_code == 302


def test_auth_registration_otp_reset_and_rbac(client):
    c, app = client

    # Register student
    res = c.post("/api/register", json={
        "fullname": "Amos Student",
        "email": "amos@student.edu",
        "password": "Student@Password1!",
        "confirm_password": "Student@Password1!",
    })
    assert res.status_code == 201
    otp = _last_otp_from_outbox(app)

    # Unverified login blocked
    res = c.post("/api/login", json={"identifier": "amos@student.edu", "password": "Student@Password1!"})
    assert res.status_code == 403
    assert res.get_json()["code"] == "EMAIL_NOT_VERIFIED"

    # Verify OTP
    res = c.post("/api/verify-email", json={"email": "amos@student.edu", "code": otp})
    assert res.status_code == 200

    # Student cannot access admin routes
    assert c.get("/api/admin/overview").status_code == 403

    # Forgot password never discloses existence
    res_unknown = c.post("/api/forgot-password", json={"email": "nobody@unknown.edu"})
    res_known = c.post("/api/forgot-password", json={"email": "amos@student.edu"})
    assert res_unknown.status_code == 200
    assert res_known.status_code == 200
    assert res_unknown.get_json()["message"] == res_known.get_json()["message"]

    token = _last_reset_token_from_outbox(app)
    res_reset = c.post("/api/reset-password", json={
        "token": token,
        "password": "NewStudent@Password2!",
        "confirm_password": "NewStudent@Password2!",
    })
    assert res_reset.status_code == 200

    # Single-use token rejected second time
    assert c.post("/api/reset-password", json={
        "token": token,
        "password": "NewStudent@Password3!",
        "confirm_password": "NewStudent@Password3!",
    }).status_code == 400

    # Login with new password succeeds
    c.post("/api/logout")
    assert c.post("/api/login", json={"identifier": "amos@student.edu", "password": "NewStudent@Password2!"}).status_code == 200


def test_learning_concepts_bookmarks_profile_support_and_admin(client):
    c, app = client

    # 1. Setup SUPER_ADMIN
    c.post("/api/setup/init", json={
        "fullname": "Super Owner",
        "email": "super@mustudy.edu",
        "password": "Super@Password1!",
        "confirm_password": "Super@Password1!",
    })
    c.post("/api/verify-email", json={"email": "super@mustudy.edu", "code": _last_otp_from_outbox(app)})

    # 2. Subject, Material, Concept, ConceptResource, Bookmarks, Library
    sub_res = c.post("/api/subjects", json={"title": "Algorithms", "code": "CS201", "description": "Core CS"})
    assert sub_res.status_code == 201
    sub_id = sub_res.get_json()["id"]

    mat_res = c.post("/api/materials", json={
        "subject_id": sub_id,
        "title": "Recursion Lecture",
        "category": "Notes-Books",
        "material_type": "lecture_note",
        "content": "Recursion solves problems by breaking them into smaller subproblems.",
    })
    assert mat_res.status_code == 201
    mat_id = mat_res.get_json()["id"]

    con_res = c.post("/api/concepts", json={
        "subject_id": sub_id,
        "material_id": mat_id,
        "term": "Recursion",
        "summary": "A function calling itself with a base case.",
        "resources": [
            {"resource_type": "note", "title": "Base Case Note", "content": "Always define a base case."},
            {"resource_type": "video", "title": "MIT Video", "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ"},
        ],
    })
    assert con_res.status_code == 201
    con_id = con_res.get_json()["concept"]["id"]

    assert c.post(f"/api/materials/{mat_id}/access").status_code == 200
    assert len(c.get("/api/recent").get_json()) == 1

    assert c.post("/api/bookmarks/toggle", json={"concept_id": con_id}).get_json()["bookmarked"] is True
    assert len(c.get("/api/bookmarks").get_json()["concepts"]) == 1

    lib = c.get("/api/library?q=Recursion").get_json()
    assert len(lib["materials"]) == 1 and len(lib["concepts"]) == 1

    # 3. Profile & Preferences
    assert c.put("/api/profile/personal", json={"first_name": "Super", "last_name": "Owner", "country": "Tanzania"}).status_code == 200
    assert c.put("/api/profile/academic", json={"university": "MUST", "programme": "CS"}).status_code == 200
    assert c.put("/api/settings/preferences", json={"appearance": {"theme": "dark"}}).status_code == 200

    # 4. Create ADMIN & regular user, test support & audit logs
    assert c.post("/api/admin/create-admin", json={
        "fullname": "Junior Admin",
        "email": "admin@mustudy.edu",
        "role": "ADMIN",
        "password": "Admin@Password1!",
    }).status_code == 201

    c.post("/api/logout")
    c.post("/api/register", json={
        "fullname": "Jane Doe",
        "email": "jane@student.edu",
        "password": "Jane@Password1!",
        "confirm_password": "Jane@Password1!",
    })
    c.post("/api/verify-email", json={"email": "jane@student.edu", "code": _last_otp_from_outbox(app)})

    # Support ticket
    sup = c.post("/api/support/requests", json={
        "category": "account_access",
        "subject": "Need help",
        "description": "Testing support flow",
    })
    assert sup.status_code == 201
    req_id = sup.get_json()["request_id"]

    # Login as ADMIN
    c.post("/api/logout")
    c.post("/api/login", json={"identifier": "admin@mustudy.edu", "password": "Admin@Password1!"})

    # ADMIN cannot create another ADMIN
    assert c.post("/api/admin/create-admin", json={
        "fullname": "X", "email": "x@mustudy.edu", "role": "ADMIN", "password": "Admin@Password1!"
    }).status_code == 403

    # ADMIN updates support ticket with internal note + public reply
    assert c.post(f"/api/admin/support/{req_id}/update", json={
        "status": "Resolved",
        "message": "Internal check done",
        "is_internal_note": True,
    }).status_code == 200
    assert c.post(f"/api/admin/support/{req_id}/update", json={
        "status": "Resolved",
        "message": "Issue resolved for you.",
        "is_internal_note": False,
    }).status_code == 200

    # Verify audit logs exist and contain no sensitive tokens/passwords
    logs = c.get("/api/admin/audit-logs").get_json()
    assert len(logs) >= 3
    for l in logs:
        assert "Password1" not in (l.get("details") or "")


def test_in_app_otp_fallback_when_smtp_unavailable(tmp_path):
    db_file = tmp_path / "test_fallback.db"
    app = create_app({
        "TESTING": False,
        "SQLALCHEMY_DATABASE_URI": f"sqlite:///{db_file}",
        "MAIL_SUPPRESS_SEND": False,
        "MAIL_SERVER": "",
        "MAIL_USERNAME": "",
        "MAIL_PASSWORD": "",
        "RESEND_API_KEY": "",
        "SECRET_KEY": "test-fallback-key",
    })
    reset_rate_limits()
    with app.test_client() as c:
        res = c.post("/api/setup/init", json={
            "fullname": "Fallback Owner",
            "email": "owner@fallback.edu",
            "password": "Owner@Password123!",
            "confirm_password": "Owner@Password123!",
        })
        assert res.status_code == 201
        data = res.get_json()
        assert data["email_sent"] is False
        assert len(data["fallback_code"]) == 6

        ver = c.post("/api/verify-email", json={"email": "owner@fallback.edu", "code": data["fallback_code"]})
        assert ver.status_code == 200
        assert ver.get_json()["user"]["role"] == "SUPER_ADMIN"

        c.post("/api/logout")
        reg = c.post("/api/register", json={
            "fullname": "Fallback Student",
            "email": "student@fallback.edu",
            "password": "Student@Password1!",
            "confirm_password": "Student@Password1!",
        })
        assert reg.status_code == 201
        reg_data = reg.get_json()
        assert reg_data["email_sent"] is False
        assert len(reg_data["fallback_code"]) == 6

        ver2 = c.post("/api/verify-email", json={"email": "student@fallback.edu", "code": reg_data["fallback_code"]})
        assert ver2.status_code == 200
        assert ver2.get_json()["user"]["is_verified"] is True


def test_notion_style_notes_crud_and_images(client):
    c, app = client
    c.post("/api/register", json={
        "fullname": "Notes User",
        "email": "notes@example.com",
        "password": "Notes@Password1!",
        "confirm_password": "Notes@Password1!",
    })
    c.post("/api/verify-email", json={"email": "notes@example.com", "code": _last_otp_from_outbox(app)})

    # Create note with bottom picture, code, math formula, and embedded link
    res = c.post("/api/notes", json={
        "title": "Physics & Python Notes",
        "content": "# Energy\n$$E = mc^2$$\n```python\nprint('hello')\n```\n[[link|MIT OCW|https://ocw.mit.edu]]",
        "image_url": "https://example.com/diagram.png",
        "image_position": "bottom",
    })
    assert res.status_code == 201
    note = res.get_json()["note"]
    assert note["image_position"] == "bottom"
    note_id = note["id"]

    # Update to top picture
    upd = c.put(f"/api/notes/{note_id}", json={
        "title": "Updated Physics Notes",
        "content": note["content"],
        "image_url": "https://example.com/diagram.png",
        "image_position": "top",
    })
    assert upd.status_code == 200
    assert upd.get_json()["note"]["image_position"] == "top"

    # Search notes
    listed = c.get("/api/notes?q=Physics").get_json()
    assert len(listed) == 1

    # Delete note
    assert c.delete(f"/api/notes/{note_id}").status_code == 200
    assert len(c.get("/api/notes").get_json()) == 0

