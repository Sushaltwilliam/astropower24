import logging

from app.logging_filters import RedactCredentials


def test_websocket_credentials_are_redacted_without_losing_request_context():
    for query in ('token=private-session', 'access_token=private-session&protocol=18'):
        record = logging.LogRecord('uvicorn.error', logging.INFO, '', 0,
                                   '%s - "WebSocket %s" [accepted]',
                                   ('127.0.0.1', '/api/ws?' + query), None)
        assert RedactCredentials().filter(record)
        rendered = record.getMessage()
        assert 'private-session' not in rendered
        assert '[REDACTED]' in rendered
        assert '127.0.0.1' in rendered and '[accepted]' in rendered
        if 'protocol' in query:
            assert '&protocol=18' in rendered


def test_access_log_records_keep_the_five_values_uvicorn_formats():
    record = logging.LogRecord('uvicorn.access', logging.INFO, '', 0, '%s - "%s %s HTTP/%s" %d',
                               ('10.0.0.1', 'GET', '/api/consultations/1/ws?token=private-session', '1.1', 200), None)
    assert RedactCredentials().filter(record)
    assert len(record.args) == 5 and 'private-session' not in record.args[2] and '[REDACTED]' in record.args[2]
    assert record.args[4] == 200 and record.getMessage().count('REDACTED') == 1
