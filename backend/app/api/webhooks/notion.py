"""Notion webhook: a todo page's properties changed.

Unauthenticated and internet-facing (public path ``/v1/webhooks/notion``): the
only protection is the request signature (``X-Notion-Signature``, ``sha256=`` +
hex HMAC-SHA256 over the raw body, keyed with the subscription's verification
token). Nothing here logs the body, the signature or the token.

One-time handshake: when the subscription is created Notion posts
``{"verification_token": "..."}`` without a signature. It is accepted only
while ``notion_webhook_verification_token`` is not configured, held in this
process's memory only, and handed to the admin once by
``GET /v1/admin/notion-webhook-token``. With several uvicorn processes the
token sits in whichever one received the request.
"""

import asyncio
import hashlib
import hmac
import json
import logging
import threading
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.webhooks._common import read_capped_body
from app.config import get_settings
from app.database import get_db
from app.integrations.registry import create_target
from app.middleware.rate_limit import INTEGRATION_WEBHOOK_LIMIT, limiter
from app.models.sync_record import IntegrationConfig
from app.services.todo_inbound import apply_remote_completed, find_todo_record

logger = logging.getLogger(__name__)

router = APIRouter()

SIGNATURE_HEADER = "X-Notion-Signature"
HANDLED_EVENT = "page.properties_updated"
TARGET_NAME = "notion-todos"
MAX_VERIFICATION_TOKEN_LEN = 512
MAX_PAGE_ID_LEN = 64
MAX_UPDATED_PROPERTIES = 100

_pending_token: str | None = None
_pending_lock = threading.Lock()


def set_pending_verification_token(token: str) -> None:
    global _pending_token
    with _pending_lock:
        _pending_token = token


def clear_pending_verification_token() -> None:
    global _pending_token
    with _pending_lock:
        _pending_token = None


def take_pending_verification_token() -> str | None:
    """Return the handshake token held by this process and forget it."""
    global _pending_token
    with _pending_lock:
        token, _pending_token = _pending_token, None
    return token


def _configured_token() -> str | None:
    value = get_settings().notion_webhook_verification_token
    if not isinstance(value, str) or not value.strip():
        return None
    return value


def _signature_is_valid(body: bytes, header: str | None, token: str) -> bool:
    if not header:
        return False
    expected = "sha256=" + hmac.new(token.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(header.strip().encode("utf-8", "replace"), expected.encode())


def _safe_rollback(db: Session) -> None:
    try:
        db.rollback()
    except Exception as exc:
        logger.error("Notion webhook rollback failed: %s", type(exc).__name__)


def _parse(body: bytes):
    """(page_id, updated_property_ids) of a handled event, else None."""
    try:
        payload = json.loads(body)
    except ValueError:
        return None
    if not isinstance(payload, dict) or payload.get("type") != HANDLED_EVENT:
        return None
    entity = payload.get("entity")
    if not isinstance(entity, dict) or entity.get("type") != "page":
        return None
    page_id = entity.get("id")
    if not isinstance(page_id, str) or not page_id or len(page_id) > MAX_PAGE_ID_LEN:
        return None
    data = payload.get("data")
    props = data.get("updated_properties") if isinstance(data, dict) else None
    if not (
        isinstance(props, list)
        and len(props) <= MAX_UPDATED_PROPERTIES
        and all(isinstance(p, str) for p in props)
    ):
        props = None
    return page_id, props


def _find_target_config(db: Session, page_id: str):
    """(record, target config) for the page, or None. Runs on a worker thread."""
    try:
        record = find_todo_record(db, TARGET_NAME, page_id)
        if record is None:
            return None
        config = (
            db.query(IntegrationConfig)
            .filter(
                IntegrationConfig.user_id == record.user_id,
                IntegrationConfig.target_name == TARGET_NAME,
                IntegrationConfig.is_enabled == True,  # noqa: E712
            )
            .first()
        )
        cfg = config.get_config_or_none() if config is not None else None
        return (record, cfg) if cfg else None
    except Exception as exc:
        _safe_rollback(db)
        logger.error("Notion webhook lookup failed: %s", type(exc).__name__)
        return None


def _apply(db: Session, record, completed: bool) -> bool:
    try:
        return apply_remote_completed(db, record, completed, requeue_sender=True)
    except Exception as exc:
        _safe_rollback(db)
        logger.error("Notion webhook could not be applied: %s", type(exc).__name__)
        return False


@router.post("")
@limiter.limit(INTEGRATION_WEBHOOK_LIMIT)  # unauthenticated until the signature check: per IP
async def notion_webhook(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
):
    """Apply a changed Notion todo page's done-ness to the matching todo.

    503 when the verification token is not configured (except for the one-time
    handshake), 401 when the signature is missing or wrong. After a valid
    signature the answer is 200, except 503 when reading the page from Notion
    fails, so Notion delivers again.
    """
    body = await read_capped_body(request)
    token = _configured_token()

    if token is None:
        try:
            payload = json.loads(body)
        except ValueError:
            payload = None
        handshake = payload.get("verification_token") if isinstance(payload, dict) else None
        if (
            isinstance(handshake, str)
            and 0 < len(handshake) <= MAX_VERIFICATION_TOKEN_LEN
            and not handshake.isspace()
        ):
            set_pending_verification_token(handshake)
            logger.info("Notion webhook verification token received")
            return {"ok": True}
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Webhook not configured")

    if not _signature_is_valid(body, request.headers.get(SIGNATURE_HEADER), token):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid webhook signature")

    parsed = _parse(body)
    if parsed is None:
        logger.info("Notion webhook event ignored")
        return {"ok": True}
    page_id, props = parsed

    found = await asyncio.to_thread(_find_target_config, db, page_id)
    if found is None:
        logger.info("Notion webhook event for an unknown page")
        return {"ok": True}
    record, cfg = found

    try:
        target = create_target(TARGET_NAME, cfg)
    except Exception as exc:
        logger.error("Notion webhook could not build the target: %s", type(exc).__name__)
        return {"ok": True}
    try:
        completed = await target.read_completed(page_id, props)
    except Exception as exc:
        logger.error("Notion webhook could not read the page: %s", type(exc).__name__)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Could not read the page")

    changed = False
    if completed is not None:
        changed = await asyncio.to_thread(_apply, db, record, completed)
    logger.info("Notion webhook changed=%s", changed)
    return {"ok": True}
