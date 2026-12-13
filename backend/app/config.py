"""Runtime configuration, read from environment variables (or backend/.env)."""
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: str = "development"  # anything other than "development" is treated as production
    database_url: str = "sqlite:///./astropower24.db"
    jwt_secret: str = "dev-only-secret-change-me-in-production-0000"
    jwt_ttl_days: int = 30
    admin_token_hours: int = 12  # admin sessions expire much sooner than customer ones
    # Fernet key that encrypts ID documents and admin 2FA secrets on disk / in the database.
    # Generate with: python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
    # Keep a copy somewhere safe: losing it makes stored ID documents unreadable.
    data_encryption_key: str = ""
    # Comma-separated browser origins allowed to call the API (the web app's address).
    # "*" is fine for development only; production refuses to start with it.
    cors_origins: str = "*"
    # Set true only when nginx (or another reverse proxy) sits in front and sets X-Forwarded-For;
    # otherwise a client could spoof its address and dodge the rate limits.
    trust_proxy: bool = False
    # Largest JSON/form request body accepted (uploads have their own limit).
    max_body_bytes: int = 256 * 1024

    # Admin portal login (first admin is created from these on startup)
    admin_email: str = "admin@astropower24.local"
    admin_password: str = "admin12345"
    admin_password_min_length: int = 10
    # Optional allowlist for the admin portal: comma-separated IPs or ranges (e.g. "203.0.113.7, 198.51.100.0/24").
    # Empty = any address. With it set, a stolen or phished admin password is useless from anywhere else.
    admin_allowed_ips: str = ""
    login_attempts_per_window: int = 8  # admin password tries per account per window
    login_window_minutes: int = 15

    # OTP delivery. In development the code is returned in the API response
    # so the apps can show it; in production it is only sent over SMTP/SMS.
    otp_debug: bool = True
    otp_ttl_minutes: int = 10
    # App-store review sign-in: Google/Apple reviewers can't receive our SMS, so these exact numbers (comma-separated,
    # e.g. +919000000099) sign in with REVIEW_LOGIN_CODE instead. No SMS is sent; every use is audited. Leave empty to disable.
    review_login_contacts: str = ""
    review_login_code: str = ""
    otp_max_attempts: int = 5
    otp_requests_per_window: int = 5    # per phone/email
    otp_requests_per_ip: int = 30       # per client address
    otp_window_minutes: int = 15
    # Email: BREVO_API_KEY sends through Brevo's transactional API (recommended: no SMTP ports, delivery
    # reports in the Brevo dashboard). Without it, the SMTP settings are used (Brevo's relay works there too).
    brevo_api_key: str = ""
    # Bind Brevo API requests to a known interface/family when its IP allowlist is enabled.
    # "0.0.0.0" selects IPv4; empty keeps the system default.
    brevo_source_address: str = ""
    smtp_host: str = ""
    smtp_port: int = 587
    smtp_user: str = ""
    smtp_password: str = ""
    smtp_from: str = "no-reply@astropower24.com"
    smtp_from_name: str = "AstroPower24"

    # Google sign-in: comma-separated OAuth client IDs (web, Android, iOS) that may sign users in.
    # Empty = the Google button is hidden in the apps.
    google_client_ids: str = ""

    # SMS: "msg91_widget" uses MSG91's default OTP setup; "msg91" uses a DLT-approved Flow template.
    sms_provider: str = ""
    msg91_auth_key: str = ""
    msg91_template_id: str = ""
    msg91_widget_id: str = ""
    msg91_source_address: str = ""  # 0.0.0.0 when the authkey allows only the server's IPv4
    twilio_account_sid: str = ""
    twilio_auth_token: str = ""
    twilio_from: str = ""

    # Direct Android FCM, browser VAPID, and legacy Expo registrations.
    push_enabled: bool = True
    expo_access_token: str = ""
    fcm_service_account_file: str = ""  # private JSON file on the mobile server; never bundled in the app
    fcm_project_id: str = ""
    web_push_private_key_file: str = ""
    web_push_public_key: str = ""
    web_push_subject: str = "https://app.astropower24.com"
    # iOS incoming-call (VoIP / PushKit) pushes, sent straight to Apple. The .p8 key comes from
    # developer.apple.com > Keys (enable "Apple Push Notifications service"); keep it on the server only.
    apns_key_file: str = ""
    apns_key_id: str = ""
    apns_team_id: str = ""
    apns_bundle_id: str = "com.astropower24.app"

    # Razorpay. Leave the keys empty in development to use the mock recharge.
    razorpay_key_id: str = ""
    razorpay_key_secret: str = ""
    razorpay_webhook_secret: str = ""

    # "livekit" for in-app internet voice; "mock" is isolated development only.
    telephony_provider: str = "mock"
    mock_calls_enabled: bool = False  # opt-in for isolated demos/tests, never public paid calls
    # "callerdesk": masked phone calls (click-to-call). Set all three values on the server, never in the app.
    callerdesk_authcode: str = ""        # API key from CallerDesk > API & Integration
    callerdesk_deskphone: str = ""       # the virtual number both sides see
    callerdesk_webhook_token: str = ""   # long random secret; the webhook URL is /api/telephony/callerdesk/<token>
    callerdesk_base_url: str = "https://app.callerdesk.io/api"
    callerdesk_allowed_ips: str = ""     # optional comma-separated addresses CallerDesk sends webhooks from
    callerdesk_group_id: str = ""        # call group astrologers are added to; empty = the account's only/first group
    callerdesk_only_numbers: str = ""    # testing guard: if set, only these mobiles are ever dialled (comma-separated)
    livekit_url: str = ""  # public wss URL
    livekit_internal_url: str = "http://127.0.0.1:7880"
    livekit_api_key: str = ""
    livekit_api_secret: str = ""

    # Private folder for ID documents. Must NOT be served by nginx; the API streams them to admins only.
    uploads_dir: str = "./uploads"

    # Demo server on the internet: when set, the demo logins and on-screen OTP codes are only given
    # to apps that send this key (X-Demo-Key header), not to anyone who finds the address.
    demo_key: str = ""
    # Which accounts the demo quick-login buttons open (by phone); change when the demo accounts get real test numbers.
    demo_customer_phone: str = "+919999999999"
    demo_astrologer_phone: str = "+919000000001"
    demo_enabled: bool = False  # explicitly opt in on an isolated demo; never with live payments

    @property
    def is_production(self) -> bool:
        return self.app_env.strip().lower() != "development"

    @property
    def email_configured(self) -> bool:
        return bool(self.brevo_api_key.strip() or self.smtp_host.strip())

    @property
    def google_client_id_list(self) -> list[str]:
        return [c.strip() for c in self.google_client_ids.split(",") if c.strip()]

    @property
    def show_otp(self) -> bool:
        return self.otp_debug and not self.is_production

    def production_problems(self) -> list[str]:
        """Misconfigurations that must block a production start."""
        problems = []
        if "dev-only" in self.jwt_secret or len(self.jwt_secret) < 32:
            problems.append("JWT_SECRET must be a random string of at least 32 characters")
        if self.admin_password == "admin12345" or len(self.admin_password) < self.admin_password_min_length:
            problems.append(f"ADMIN_PASSWORD must be changed and be at least {self.admin_password_min_length} characters")
        if not self.data_encryption_key.strip():
            problems.append("DATA_ENCRYPTION_KEY must be set (encrypts ID documents and 2FA secrets)")
        if self.otp_debug:
            problems.append("OTP_DEBUG must be false")
        if self.cors_origins.strip() in ("", "*"):
            problems.append("CORS_ORIGINS must list the web app's https origin(s), not *")
        if self.database_url.startswith("sqlite"):
            problems.append("DATABASE_URL should point at PostgreSQL, not SQLite")
        if self.razorpay_key_id and not self.razorpay_webhook_secret:
            problems.append("RAZORPAY_WEBHOOK_SECRET must be set with the Razorpay keys (the signed webhook is the backup credit path)")
        return problems


settings = Settings()
