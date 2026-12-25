import os
from datetime import timedelta
from flask import Flask, render_template, redirect, url_for, session
from dotenv import load_dotenv
from models import db, ensure_schema, User
from mailer import mail
from security import get_current_user
from routes_auth import auth_bp
from routes_learning import learning_bp
from routes_profile import profile_bp
from routes_admin import admin_bp
from routes_notes import notes_bp

load_dotenv()


def create_app(test_config=None):
    app = Flask(__name__)

    app.config["SECRET_KEY"] = os.environ.get("SECRET_KEY") or "mustudy-dev-fallback-key-change-in-prod"
    app.config["SQLALCHEMY_DATABASE_URI"] = os.environ.get("DATABASE_URL") or "sqlite:///mustudy.db"
    app.config["SQLALCHEMY_TRACK_MODIFICATIONS"] = False
    app.config["PERMANENT_SESSION_LIFETIME"] = timedelta(hours=2)
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"

    # Mail configuration from environment
    app.config["MAIL_SERVER"] = os.environ.get("MAIL_SERVER", "")
    app.config["MAIL_PORT"] = int(os.environ.get("MAIL_PORT") or 587)
    app.config["MAIL_USE_TLS"] = str(os.environ.get("MAIL_USE_TLS", "true")).lower() in ("1", "true", "yes")
    app.config["MAIL_USE_SSL"] = str(os.environ.get("MAIL_USE_SSL", "false")).lower() in ("1", "true", "yes")
    app.config["MAIL_USERNAME"] = os.environ.get("MAIL_USERNAME", "")
    app.config["MAIL_PASSWORD"] = os.environ.get("MAIL_PASSWORD", "")
    app.config["MAIL_DEFAULT_SENDER"] = os.environ.get("MAIL_DEFAULT_SENDER") or app.config["MAIL_USERNAME"]
    app.config["RESEND_API_KEY"] = os.environ.get("RESEND_API_KEY", "")

    if test_config:
        app.config.update(test_config)

    db.init_app(app)
    mail.init_app(app)

    with app.app_context():
        ensure_schema()

    app.register_blueprint(auth_bp)
    app.register_blueprint(learning_bp)
    app.register_blueprint(profile_bp)
    app.register_blueprint(admin_bp)
    app.register_blueprint(notes_bp)

    @app.route("/")
    def home():
        user = get_current_user()
        if user and user.is_verified and user.status == "active":
            return redirect(url_for("dashboard"))
        setup_required = User.query.filter_by(role="SUPER_ADMIN", is_verified=True).first() is None
        return render_template("index.html", setup_required=setup_required)

    @app.route("/setup")
    def setup_page():
        if User.query.filter_by(role="SUPER_ADMIN", is_verified=True).first():
            return redirect(url_for("home"))
        return render_template("setup.html")

    @app.route("/dashboard")
    def dashboard():
        user = get_current_user()
        if not user or not user.is_verified or user.status == "suspended":
            session.pop("user_id", None)
            return redirect(url_for("home"))
        return render_template("dashboard.html", current_user=user)

    return app


app = create_app()

if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", 5000)), debug=True)
