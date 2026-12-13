"""Server-side recovery commands, run on the VPS by the operator (never exposed over HTTP).

    venv/bin/python -m app.manage reset-2fa admin@astropower24.com
    venv/bin/python -m app.manage reset-password admin@astropower24.com
    venv/bin/python -m app.manage encrypt-old-documents
    venv/bin/python -m app.manage backfill-activity   # write activity-log events for records made before the log existed
    venv/bin/python -m app.manage encrypt-bank-details  # encrypt experts' bank account and ID numbers saved before encryption existed

Each action signs the admin out everywhere and is written to the activity log.
"""
import getpass
import os
import sys

from .db import SessionLocal
from .models import Astrologer, User
from .security import hash_password, password_problem, revoke_all_sessions
from .services import audit, write_document


def _admin(db, email: str) -> User:
    user = db.query(User).filter(User.email == email.strip().lower(), User.role == "admin").first()
    if not user:
        sys.exit(f"No admin with email {email}")
    return user


def reset_2fa(email: str) -> None:
    with SessionLocal() as db:
        user = _admin(db, email)
        user.totp_secret, user.totp_last_step = None, None
        revoke_all_sessions(user)
        audit(db, None, "admin.2fa_reset_by_operator", user_id=user.id)
        db.commit()
    print("Two-step sign-in turned off. Sign in with the password and turn it on again in Settings.")


def reset_password(email: str) -> None:
    new = getpass.getpass("New password: ")
    problem = password_problem(new)
    if problem:
        sys.exit(problem)
    if new != getpass.getpass("Repeat: "):
        sys.exit("Passwords don't match")
    with SessionLocal() as db:
        user = _admin(db, email)
        user.password_hash = hash_password(new)
        revoke_all_sessions(user)
        audit(db, None, "admin.password_reset_by_operator", user_id=user.id)
        db.commit()
    print("Password changed; every session for this admin was signed out.")


def encrypt_old_documents() -> None:
    """Encrypt ID documents uploaded before encryption at rest was added."""
    done = 0
    with SessionLocal() as db:
        for a in db.query(Astrologer).filter(Astrologer.kyc_document != ""):
            path = a.kyc_document
            if path.endswith(".enc") or not os.path.exists(path):
                continue
            stem, ext = os.path.splitext(os.path.basename(path))
            with open(path, "rb") as fh:
                a.kyc_document = write_document(os.path.dirname(path), stem, ext.lower(), fh.read())
            db.commit()
            os.remove(path)
            done += 1
    print(f"Encrypted {done} document(s).")


if __name__ == "__main__":
    cmd, args = (sys.argv[1], sys.argv[2:]) if len(sys.argv) > 1 else ("", [])
    if cmd == "reset-2fa" and args:
        reset_2fa(args[0])
    elif cmd == "reset-password" and args:
        reset_password(args[0])
    elif cmd == "encrypt-old-documents":
        encrypt_old_documents()
    elif cmd == "encrypt-bank-details":
        from .bank import ENCRYPTED_PREFIX, set_bank_account, set_kyc_number
        with SessionLocal() as db:
            banks = [a for a in db.query(Astrologer).all() if a.bank_account and not a.bank_account.startswith(ENCRYPTED_PREFIX)]
            for a in banks:
                set_bank_account(a, a.bank_account)
            ids = [a for a in db.query(Astrologer).all() if a.kyc_id_number and not a.kyc_id_number.startswith(ENCRYPTED_PREFIX)]
            for a in ids:
                set_kyc_number(a, a.kyc_id_number)
            db.commit()
        print(f"{len(banks)} bank account number(s) and {len(ids)} ID number(s) encrypted")
    elif cmd == "backfill-activity":
        from .seed import backfill_activity
        with SessionLocal() as db:
            n = backfill_activity(db)
            db.commit()
        print(f"{n} activity rows added" if n else "Activity log already has session events; nothing to do.")
    else:
        sys.exit(__doc__)
