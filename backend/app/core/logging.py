"""Structured JSON logging with 152-FZ PII and secret redaction."""

import logging
import re
from typing import Any

import structlog
from structlog.types import EventDict, Processor

REDACTED = "[REDACTED]"

FORBIDDEN_LOG_KEYS = frozenset(
    {
        "password",
        "password_hash",
        "pass",
        "pwd",
        "secret",
        "jwt_secret_key",
        "bootstrap_token",
        "x_bootstrap_token",
        "x-bootstrap-token",
        "token",
        "access_token",
        "refresh_token",
        "pf_refresh_token",
        "authorization",
        "cookie",
        "set-cookie",
        "invite_code",
        "code_hash",
        "token_hash",
        "fio",
        "full_name",
        "first_name",
        "last_name",
        "middle_name",
        "surname",
        "patronymic",
        "email",
        "e_mail",
        "e-mail",
        "phone",
        "telephone",
        "mobile",
        "passport",
        "telegram",
        "ip",
        "ip_address",
        "client_ip",
        "remote_addr",
        "x-forwarded-for",
        "x_forwarded_for",
        "x-real-ip",
        "x_real_ip",
    }
)

_BEARER_RE = re.compile(r"Bearer\s+[A-Za-z0-9\-._~+/]+=*", re.IGNORECASE)
_EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
_IPV4_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b")


def _is_forbidden_key(key: str) -> bool:
    normalized = key.strip().lower()
    if normalized in FORBIDDEN_LOG_KEYS:
        return True
    return any(
        marker in normalized
        for marker in (
            "password",
            "secret",
            "token",
            "authorization",
            "invite_code",
            "passport",
            "fio",
            "full_name",
            "phone",
            "email",
            "ip_address",
        )
    )


def _sanitize_value(value: Any, *, key_hint: str | None = None) -> Any:
    if key_hint is not None and _is_forbidden_key(key_hint):
        return REDACTED
    if isinstance(value, dict):
        return {str(k): _sanitize_value(v, key_hint=str(k)) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_sanitize_value(item) for item in value]
    if isinstance(value, str):
        masked = _BEARER_RE.sub("Bearer [REDACTED]", value)
        masked = _EMAIL_RE.sub("[REDACTED_EMAIL]", masked)
        masked = _IPV4_RE.sub("[REDACTED_IP]", masked)
        return masked
    return value


def sanitize_pii_processor(logger: Any, method_name: str, event_dict: EventDict) -> EventDict:
    """Mask sensitive fields, tokens, emails, and raw IP addresses from log records."""
    sanitized: EventDict = {}
    for key, value in event_dict.items():
        sanitized[key] = _sanitize_value(value, key_hint=str(key))
    return sanitized


def configure_logging(log_level: str = "INFO") -> None:
    """Configure structlog and standard library logging for JSON output."""
    shared_processors: list[Processor] = [
        structlog.contextvars.merge_contextvars,
        structlog.stdlib.add_log_level,
        structlog.stdlib.add_logger_name,
        structlog.processors.TimeStamper(fmt="iso", utc=True),
        sanitize_pii_processor,
    ]

    structlog.configure(
        processors=[
            *shared_processors,
            structlog.stdlib.ProcessorFormatter.wrap_for_formatter,
        ],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=True,
    )

    formatter = structlog.stdlib.ProcessorFormatter(
        foreign_pre_chain=shared_processors,
        processors=[
            structlog.stdlib.ProcessorFormatter.remove_processors_meta,
            structlog.processors.JSONRenderer(),
        ],
    )

    handler = logging.StreamHandler()
    handler.setFormatter(formatter)

    root_logger = logging.getLogger()
    root_logger.handlers = [handler]
    root_logger.setLevel(getattr(logging, log_level.upper(), logging.INFO))

    for uvicorn_logger_name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        uv_logger = logging.getLogger(uvicorn_logger_name)
        uv_logger.handlers = []
        uv_logger.propagate = True
