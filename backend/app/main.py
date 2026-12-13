import asyncio
import logging
from contextlib import asynccontextmanager

from pydantic import BaseModel, Field
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import inspect, text

from . import realtime
from .security import client_ip, limiter
from .config import settings
from .db import Base, SessionLocal, engine
from .notify import email_configured, push, sms_configured, stop_ringing
from .realtime import hub
from .routers import admin, admin_activity, admin_analytics, ads, auth, catalog, consultations, me, panel, revenue, safety, voice_events, waitlist, callerdesk_events, account_deletion
from . import callerdesk, voice
from .schemas import consultation_out
from .payments_safety import run_safety_checks
from .security_watch import record_response, run_security_tick, seal_audit_log, verify_audit_chain
from .seed import seed
from .services import audit, expire_and_cutoff, get_setting, purge_expired, send_daily_horoscopes
from .telephony import calls_available
from .logging_filters import install as install_log_filters

logging.basicConfig(level=logging.INFO)
install_log_filters()
log = logging.getLogger("astropower24")

# Multipart uploads are limited inside their own route; everything else is small JSON.
UPLOAD_PATHS = ("/api/panel/kyc-document",)


def _callerdesk_tick():
    with SessionLocal() as db:
        out = callerdesk.tick(db)
        return [c.id for c in out]


async def billing_loop():
    """Server-side timer: the client never decides when billing stops."""
    ticks = 0
    while True:
        await asyncio.sleep(2)
        ticks += 1
        if ticks % 3 == 0:
            try:
                await voice_events.publish_changes(await asyncio.to_thread(voice.reconcile_calls))
            except Exception:
                log.exception('voice reconciliation failed')
        db = SessionLocal()
        try:
            if ticks % 1800 == 0:  # about once an hour
                purge_expired(db)
            if ticks % 900 == 0:  # every 30 minutes: settle missed payments, prove the ledger
                run_safety_checks(db)
            if ticks % 30 == 0:  # every minute: the security watchdog
                run_security_tick(db)
            if ticks % 300 == 0:  # every 10 minutes: seal and verify the activity log's hash chain
                seal_audit_log(db)
                verify_audit_chain(db)
            if ticks % 30 == 0:  # once a minute: the optional morning horoscope notification
                send_daily_horoscopes(db)
            changed = expire_and_cutoff(db)
            if ticks % 2 == 0:  # phone calls: time-limit warnings and the polling fallback for missed webhooks
                for cid in await asyncio.to_thread(_callerdesk_tick):
                    from .models import Consultation
                    pc = db.get(Consultation, cid)
                    db.refresh(pc)
                    payload = {"type": "consultation", "consultation": consultation_out(pc)}
                    await hub.to_room(pc.id, payload)
                    await hub.to_user(pc.customer_id, payload)
                    await hub.to_user(pc.astrologer.user_id, payload)
            waitlist.tick(db)
            for c in changed:
                if c.status == "missed":
                    push(db, [c.customer_id], f"{c.astrologer.display_name} didn't answer", "Nothing was charged. Try another expert.", "/astrologers")
                    push(db, [c.astrologer.user_id], "You missed a request", "Stay online only while you can answer.", "/astro")
                    if c.kind == "call":
                        stop_ringing(db, c.astrologer.user_id, c.id)
                elif c.status == "ended":
                    push(db, [c.customer_id], "Consultation ended", "Your wallet balance ran out. Recharge to continue.", "/wallet")
                payload = {"type": "consultation", "consultation": consultation_out(c)}
                await hub.to_room(c.id, payload)
                await hub.to_user(c.customer_id, payload)
                await hub.to_user(c.astrologer.user_id, payload)
        except Exception:
            log.exception("billing loop tick failed")
            db.rollback()
        finally:
            db.close()


def add_missing_columns() -> None:
    """Add columns introduced after a database was created (create_all never alters tables)."""
    insp = inspect(engine)
    with engine.begin() as conn:
        for table in Base.metadata.sorted_tables:
            if table.name not in insp.get_table_names():
                continue
            present = {c["name"] for c in insp.get_columns(table.name)}
            for col in table.columns:
                if col.name in present:
                    continue
                ddl = f'ALTER TABLE {table.name} ADD COLUMN {col.name} {col.type.compile(engine.dialect)}'
                if col.server_default is not None:
                    ddl += f" DEFAULT {col.server_default.arg}"
                conn.execute(text(ddl))
                log.info("added column %s.%s", table.name, col.name)
            for index in table.indexes:
                index.create(conn, checkfirst=True)  # indexes added later to an existing table


@asynccontextmanager
async def lifespan(app: FastAPI):
    if settings.is_production:
        problems = settings.production_problems()
        if problems:
            raise RuntimeError("Refusing to start in production:\n  - " + "\n  - ".join(problems))
        if not settings.razorpay_key_id:
            log.warning("RAZORPAY keys are not set: wallet recharges will be refused")
        if not email_configured():
            log.warning("BREVO_API_KEY / SMTP_HOST are not set: email login codes cannot be delivered")
        if not settings.google_client_ids.strip():
            log.warning("GOOGLE_CLIENT_IDS is not set: Google sign-in is hidden")
        if not calls_available():
            log.warning("TELEPHONY_PROVIDER is mock: voice calls are switched off, chat only")
        if not sms_configured():
            log.warning("SMS_PROVIDER is not set: mobile-number login is unavailable, email only")
    realtime.MAIN_LOOP = asyncio.get_running_loop()
    Base.metadata.create_all(engine)
    add_missing_columns()
    with SessionLocal() as db:
        seed(db)
    task = asyncio.create_task(billing_loop())
    yield
    task.cancel()


app = FastAPI(
    title="AstroPower24 API", version="1.0.0", lifespan=lifespan,
    # The interactive API docs stay available in development only.
    docs_url=None if settings.is_production else "/docs",
    redoc_url=None, openapi_url=None if settings.is_production else "/openapi.json",
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[o.strip() for o in settings.cors_origins.split(",") if o.strip()],
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Authorization", "Content-Type", "X-Demo-Key", "X-App-Capabilities"],
    max_age=600,
)


@app.middleware("http")
async def security_headers(request: Request, call_next):
    """Reject oversized bodies early and send browser hardening headers on every response."""
    length = request.headers.get("content-length")
    if length and length.isdigit() and int(length) > settings.max_body_bytes and request.url.path not in UPLOAD_PATHS:
        return JSONResponse({"detail": "Request is too large"}, status_code=413)
    try:
        response = await call_next(request)
    except Exception:
        record_response(request.url.path, 500)  # the watchdog counts crashes the framework turns into a 500
        raise
    record_response(request.url.path, response.status_code)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    if request.url.path.startswith("/api/") and not request.url.path.startswith("/api/pay/"):
        response.headers["Cache-Control"] = "no-store"
    if settings.is_production:
        response.headers["Strict-Transport-Security"] = "max-age=31536000; includeSubDomains"
    return response


for r in (auth.router, ads.public, ads.panel, ads.admin, catalog.router, me.router, consultations.router, consultations.inbox_router,
          panel.router, admin.router, revenue.router, safety.router, admin_analytics.router, admin_activity.router, admin.support_router, voice_events.router, waitlist.router, callerdesk_events.router, account_deletion.router):
    app.include_router(r, prefix="/api")


@app.get("/api/app-info")
def app_info(request: Request):
    """Public settings the apps show: support contacts and registration status."""
    with SessionLocal() as db:
        # The welcome offer is public: the sign-in page shows it only while it is switched on.
        info = {k: get_setting(db, k) for k in ("support_email", "support_phone", "astrologer_signup_open", "min_payout_paise",
                                                "free_first_minutes", "signup_bonus_paise")}
    supported = settings.telephony_provider != 'livekit' or 'internet-voice-v1' in request.headers.get('x-app-capabilities', '').split(',')
    mode = {"callerdesk": "phone", "livekit": "internet"}.get(settings.telephony_provider, "test")
    return {**info, "calls_enabled": calls_available() and supported, "call_mode": mode}


class CrashReport(BaseModel):
    message: str = Field("", max_length=500)
    stack: str = Field("", max_length=4000)
    platform: str = Field("", max_length=40)
    version: str = Field("", max_length=40)
    screen: str = Field("", max_length=200)
    fatal: bool = True


@app.post("/api/app-crash")
def app_crash(body: CrashReport, request: Request):
    """The apps send uncaught errors here so a crash on a customer's phone is visible in the admin
    activity log with its stack trace. Anonymous and rate-limited; nothing personal is included."""
    limiter.check(f"crash-ip:{client_ip(request)}", 30, 3600)
    with SessionLocal() as db:
        audit(db, None, "app.crash", message=body.message, stack=body.stack, platform=body.platform,
              version=body.version, screen=body.screen, fatal=body.fatal)
        db.commit()
    logging.getLogger("astropower24").warning("app crash on %s %s: %s", body.platform, body.version, body.message)
    return {"ok": True}


@app.get("/api/health")
def health():
    return {"ok": True}
