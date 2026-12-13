"""Voice-call providers.

The PDF's Cisco integration (number masking, bridge control, recording,
forced hangup) depends on the exact Cisco product and carrier setup, which
the client still has to confirm. Until then `MockTelephony` stands in: it
"connects" immediately so the rest of the flow (wallet authorisation,
billing, events, forced hangup on low balance) can be built and tested.
"""
import secrets

from .config import settings


class Telephony:
    def start_call(self, customer_phone: str, astrologer_phone: str, max_seconds: int) -> str:
        raise NotImplementedError

    def hangup(self, call_ref: str) -> None:
        raise NotImplementedError


class MockTelephony(Telephony):
    def start_call(self, customer_phone, astrologer_phone, max_seconds):
        return f"mock-call-{secrets.token_hex(6)}"

    def hangup(self, call_ref):
        return None


class CiscoTelephony(Telephony):
    """Fill in once the Cisco product (Webex Calling / CUCM / Webex Connect) is confirmed.

    start_call should bridge both legs through a masked virtual number and pass
    max_seconds as the hard call limit; call events (answered, completed) should
    POST to /consultations/{id}/call-event so billing uses provider timestamps.
    """

    def start_call(self, customer_phone, astrologer_phone, max_seconds):
        raise NotImplementedError("Cisco telephony is not configured yet")

    def hangup(self, call_ref):
        raise NotImplementedError("Cisco telephony is not configured yet")


def provider() -> Telephony:
    return CiscoTelephony() if settings.telephony_provider == "cisco" else MockTelephony()


def calls_available() -> bool:
    """Never present a mock or an unimplemented bridge as a real paid voice call."""
    if settings.telephony_provider == "mock":
        return (settings.mock_calls_enabled and not settings.is_production
                and not settings.razorpay_key_id.startswith("rzp_live_"))
    if settings.telephony_provider == "callerdesk":
        from .callerdesk import configured as callerdesk_ready
        return callerdesk_ready()
    if settings.telephony_provider == "livekit":
        from .voice import configured
        return configured()
    # CiscoTelephony is an integration placeholder, not a working call bridge.
    return False
