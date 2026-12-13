"""Secrets that travel in URLs never reach the logs: WebSocket tokens (query), the CallerDesk API key (query, on
outgoing requests) and the CallerDesk webhook secret (path)."""
import logging
import re


PATTERN = re.compile(r'([?&](?:token|access_token|authcode)=|/telephony/callerdesk/)[^\s&"\'/?]+')


class RedactCredentials(logging.Filter):
    def filter(self, record):
        if record.name == 'uvicorn.access' and isinstance(record.args, tuple) and len(record.args) == 5:
            # uvicorn's access formatter unpacks these five values itself: redact inside them, keep the tuple.
            record.args = tuple(PATTERN.sub(r'\1[REDACTED]', a) if isinstance(a, str) else a for a in record.args)
            return True
        record.msg = PATTERN.sub(r'\1[REDACTED]', record.getMessage())
        record.args = ()
        return True


def install():
    # Outgoing request lines (they carry API keys) are not needed in the log at all.
    for name in ('httpx', 'httpcore'):
        logging.getLogger(name).setLevel(logging.WARNING)
    for name in ('uvicorn.error', 'uvicorn.access', 'uvicorn', 'httpx'):
        logger = logging.getLogger(name)
        if not any(isinstance(item, RedactCredentials) for item in logger.filters):
            logger.addFilter(RedactCredentials())
