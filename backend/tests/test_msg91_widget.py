import httpx
import pytest
from fastapi import HTTPException


@pytest.fixture
def provider(monkeypatch):
    from app import msg91_widget as widget
    monkeypatch.setattr(widget.settings, "msg91_auth_key", "test-only-authkey")
    monkeypatch.setattr(widget.settings, "msg91_widget_id", "widget-test")
    monkeypatch.setattr(widget.settings, "msg91_source_address", "")
    return widget


def responses(monkeypatch, provider, items):
    calls = []
    pending = iter(items)

    def post(url, *, headers, json, timeout):
        calls.append((url, headers, json))
        status, body = next(pending)
        return httpx.Response(status, json=body, request=httpx.Request("POST", url))

    monkeypatch.setattr(provider.httpx, "post", post)
    return calls


@pytest.mark.parametrize("body", [
    {"type": "error", "code": 201, "message": "authentication failed"},
    {"type": "success", "message": ""},
    {"type": "success", "message": {"reqId": "unexpected-shape"}},
    [],
])
def test_send_fails_closed_for_provider_errors(monkeypatch, provider, body):
    responses(monkeypatch, provider, [(200, body)])
    with pytest.raises(HTTPException) as error:
        provider.send("+919824000001")
    assert error.value.status_code == 503


def test_send_uses_private_authkey_and_normalized_number(monkeypatch, provider):
    calls = responses(monkeypatch, provider, [(200, {"type": "success", "message": "req-1"})])
    assert provider.send("+919824000001") == "req-1"
    assert calls == [(provider.BASE_URL + "sendOtp",
                      {"authkey": "test-only-authkey", "accept": "application/json"},
                      {"widgetId": "widget-test", "identifier": "919824000001"})]


@pytest.mark.parametrize("phone", ["+33123456789", "+14155552671", "+911234567890", "+91982400000"])
def test_non_indian_or_invalid_mobile_rejected_before_provider_call(monkeypatch, provider, phone):
    calls = responses(monkeypatch, provider, [])
    with pytest.raises(HTTPException) as error:
        provider.send(phone)
    assert error.value.status_code == 400
    assert calls == []


@pytest.mark.parametrize("code,status", [(705, 400), ("704", 400), (201, 503)])
def test_verify_distinguishes_invalid_code_from_service_failure(monkeypatch, provider, code, status):
    calls = responses(monkeypatch, provider, [(200, {"type": "error", "code": code})])
    with pytest.raises(HTTPException) as error:
        provider.verify("+919824000001", "req-1", "widget-at-send", "123456")
    assert error.value.status_code == status
    assert len(calls) == 1
    assert calls[0][2]["widgetId"] == "widget-at-send"


@pytest.mark.parametrize("identity,accepted", [
    ({"type": "success", "message": "919824000001"}, True),
    ({"type": "success", "message": "919824000002"}, False),
    ({"type": "success", "message": "someone@example.com"}, False),
    ({"type": "success", "message": None}, False),
    ({"type": "error", "message": "already verified"}, False),
])
def test_verified_identity_must_match_requested_phone(monkeypatch, provider, identity, accepted):
    calls = responses(monkeypatch, provider, [
        (200, {"type": "success", "message": "provider-access-token"}), (200, identity)])
    if accepted:
        provider.verify("+919824000001", "req-1", "widget-test", "123456")
    else:
        with pytest.raises(HTTPException) as error:
            provider.verify("+919824000001", "req-1", "widget-test", "123456")
        assert error.value.status_code == 400
    assert calls[1][0].endswith("/verifyAccessToken")
    assert calls[1][2] == {"access-token": "provider-access-token"}


def test_timeout_does_not_log_sensitive_payload(monkeypatch, provider, caplog):
    def timeout(*args, **kwargs):
        raise httpx.ReadTimeout("sensitive-code-and-key-must-not-be-logged")
    monkeypatch.setattr(provider.httpx, "post", timeout)
    with pytest.raises(HTTPException) as error:
        provider.verify("+919824000001", "private-request-id", "widget-test", "123456")
    assert error.value.status_code == 503
    assert "sensitive-code" not in caplog.text
    assert "123456" not in caplog.text
    assert "private-request-id" not in caplog.text


def test_configured_ipv4_transport(monkeypatch, provider):
    bindings = []
    def transport(**kwargs):
        bindings.append(kwargs)
        return httpx.MockTransport(lambda request: httpx.Response(
            200, json={"type": "success", "message": "req-v4"}))
    monkeypatch.setattr(provider.settings, "msg91_source_address", "0.0.0.0")
    monkeypatch.setattr(provider.httpx, "HTTPTransport", transport)
    assert provider.send("+919824000001") == "req-v4"
    assert bindings == [{"local_address": "0.0.0.0"}]
