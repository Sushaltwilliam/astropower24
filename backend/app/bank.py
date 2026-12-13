"""Experts' bank account and government ID numbers: encrypted at rest, masked wherever they are only displayed.

The full number is needed in exactly two places: the expert's own profile form and the admin's
transfer screen (where reading it is written to the activity log). Everything else shows "••••1234".
Rows written before encryption existed are still readable; `manage.py encrypt-bank-details` converts them.
"""
from .crypto import decrypt_text, encrypt_text

ENCRYPTED_PREFIX = "gAAAA"  # every Fernet token starts like this; a bare account number never does


def bank_number(a) -> str:
    raw = a.bank_account or ""
    if raw.startswith(ENCRYPTED_PREFIX):
        try:
            return decrypt_text(raw)
        except ValueError:
            return ""
    return raw


def masked_bank(a) -> str:
    number = bank_number(a)
    return f"••••{number[-4:]}" if number else ""


def set_bank_account(a, number: str) -> None:
    number = (number or "").strip()
    a.bank_account = encrypt_text(number) if number else ""


def kyc_number(a) -> str:
    raw = a.kyc_id_number or ""
    if raw.startswith(ENCRYPTED_PREFIX):
        try:
            return decrypt_text(raw)
        except ValueError:
            return ""
    return raw


def masked_kyc(a) -> str:
    number = kyc_number(a)
    return f"••••{number[-4:]}" if number else ""


def set_kyc_number(a, number: str) -> None:
    number = (number or "").strip()
    a.kyc_id_number = encrypt_text(number) if number else ""
