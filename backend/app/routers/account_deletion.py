"""Public "delete my account" page for the Google Play listing (Data safety > account deletion URL).

Anyone can ask here without installing the app. The answer is the same whether or not an account exists, so the
page can't be used to find out who has an account. A matching request becomes a support ticket that admins see,
and an admin deletes the account from the user's admin page (the same erase as in-app deletion).
In the app itself, customers delete instantly from Me > Delete account.
"""
from html import escape

from fastapi import APIRouter, Depends, Form, HTTPException, Request
from fastapi.responses import HTMLResponse
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Ticket, User
from ..notify import alert_admin
from ..security import client_ip, limiter
from ..services import audit, get_setting
from .auth import normalize_contact

router = APIRouter(tags=["account-deletion"])

STYLE = """
body{margin:0;background:#FBF7EF;color:#241A14;font:16px/1.55 -apple-system,Segoe UI,Roboto,sans-serif}
main{max-width:560px;margin:0 auto;padding:28px 18px}
h1{font-size:26px;margin:0 0 8px;color:#7A0E15}h2{font-size:18px;margin:26px 0 6px}
.card{background:#fff;border:1px solid #EADFCC;border-radius:14px;padding:18px;margin-top:14px}
label{display:block;font-weight:600;margin:12px 0 4px}
input,textarea{width:100%;box-sizing:border-box;border:1px solid #D9CBB2;border-radius:10px;padding:11px;font:inherit}
button{margin-top:16px;width:100%;background:#7A0E15;color:#F5D58A;border:0;border-radius:12px;padding:13px;font:700 16px inherit}
li{margin:4px 0}.muted{color:#6E6258;font-size:14px}
"""


def page(body: str) -> HTMLResponse:
    return HTMLResponse(f"""<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Delete your AstroPower24 account</title>
<style>{STYLE}</style></head><body><main>{body}</main></body></html>""",
                        headers={"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'"})


@router.get("/account-deletion", response_class=HTMLResponse)
def deletion_page(db: Session = Depends(get_db)):
    support = escape(get_setting(db, "support_email") or "")
    contact = f' or email <a href="mailto:{support}">{support}</a>' if support else ""
    return page(f"""
<h1>Delete your AstroPower24 account</h1>
<p>You can delete your account and personal data at any time.</p>
<h2>In the app (instant)</h2>
<ol><li>Open AstroPower24 and sign in.</li><li>Go to <b>Me</b> &gt; <b>Delete account</b>.</li><li>Confirm. You are signed out everywhere.</li></ol>
<h2>Without the app</h2>
<p>Send a request below{contact}. We confirm it is you, then delete the account within 7 days.</p>
<div class="card"><form method="post" action="account-deletion">
<label for="contact">Mobile number or email on your account</label>
<input id="contact" name="contact" required maxlength="120" autocomplete="tel">
<label for="note">Anything we should know (optional)</label>
<textarea id="note" name="note" rows="3" maxlength="1000"></textarea>
<button type="submit">Request deletion</button></form></div>
<h2>What is deleted</h2>
<ul><li>Your name, phone, email, birth details and family profiles</li><li>Your chat messages (replaced with "message deleted")</li>
<li>Sign-in sessions, notification tokens and saved preferences</li><li>For astrologers: ID documents and bank details</li></ul>
<h2>What we keep</h2>
<p class="muted">Payment, wallet and consultation records (amounts, dates and durations) are kept, without your name or
contact details, because Indian tax and accounting law requires it. The security log keeps a record that the account
was deleted.</p>
""")


@router.post("/account-deletion", response_class=HTMLResponse)
def deletion_request(request: Request, contact: str = Form(..., max_length=120), note: str = Form("", max_length=1000),
                     db: Session = Depends(get_db)):
    ip = client_ip(request)
    limiter.check(f"deletion-ip:{ip}", 5, 3600)
    done = page("""<h1>Request received</h1><p>If an account uses that number or email, our team will contact you to confirm
and then delete it within 7 days. You can also delete it instantly in the app: <b>Me</b> &gt; <b>Delete account</b>.</p>""")
    try:
        kind, value = normalize_contact(contact)
    except HTTPException:
        return done
    user = db.query(User).filter(getattr(User, kind) == value).first()
    if user and not db.query(Ticket).filter(Ticket.user_id == user.id, Ticket.status == "open",
                                           Ticket.subject == "Account deletion request").first():
        t = Ticket(user_id=user.id, subject="Account deletion request",
                   message=f"Asked on the public deletion page. {note.strip()}".strip())
        db.add(t)
        db.flush()
        audit(db, None, "account.deletion_requested", user_id=user.id, ticket_id=t.id, ip=ip)
        db.commit()
        alert_admin("Account deletion request", f"User #{user.id} asked to delete their account (ticket #{t.id}). Confirm with them, then delete from their admin page.")
    else:
        audit(db, None, "account.deletion_requested_unknown", ip=ip)
        db.commit()
    return done
