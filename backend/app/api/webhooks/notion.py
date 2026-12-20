"""Notion webhook: a todo page's properties changed.

Unauthenticated and internet-facing (public path ``/v1/webhooks/notion``): the
only protection is the request signature (``X-Notion-Signature``, ``sha256=`` +
hex HMAC-SHA256 over the raw body, keyed with the subscription's verification
token). Nothing here logs the body, the signature or the token.

One-time handshake: when the subscription is created Notion posts
``{"verification_token": "..."}`` without a signature. It is accepted only
while ``notion_webhook_verification_token`` is not configured AND the URL
carries a valid, unexpired ``?setup=<nonce>`` (from
``GET /v1/admin/notion-webhook-setup-url``). The first token wins; a different
later one gets 409 and is counted. The token is held in this process's memory
only and handed to the admin once by ``GET /v1/admin/notion-webhook-token``.
With several uvicorn processes it sits in whichever one received the request.
"""

import asyncio
import hashlib
import hmac
import logging
import secrets
import threading
import time
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.webhooks._common import parse_json_or_none, read_capped_body
from app.auth import signing
from app.config import get_settings
from app.database import get_db
from app.integrations.registry import create_target
from app.middleware.rate_limit import INTEGRATION_WEBHOOK_LIMIT, limiter
from app.models.sync_record import IntegrationConfig, SyncRecord
from app.services.todo_inbound import apply_remote_completed, find_todo_record

logger = logging.getLogger(__name__)

router = APIRouter()

SIGNATURE_HEADER = "X-Notion-Signature"
HANDLED_EVENT = "page.properties_updated"
TARGET_NAME = "notion-todos"
MAX_VERIFICATION_TOKEN_LEN = 512
MAX_PAGE_ID_LEN = 64
MAX_UPDATED_PROPERTIES = 100

SETUP_NONCE_TTL = 30 * 60

_pending_token: str | None = None
_refused_attempts = 0
_pending_lock = threading.Lock()


def make_setup_nonce() -> str:
    """A signed nonce that lets one handshake through for the next 30 minutes."""
    payload = {"n": secrets.token_urlsafe(8), "exp": int(time.time()) + SETUP_NONCE_TTL}
    return signing.sign(payload, signing.derive_key(signing.NOTION_WEBHOOK_SETUP_PURPOSE))


def _setup_nonce_is_valid(nonce: str | None) -> bool:
    if not nonce:
        return False
    return signing.verify(nonce, [signing.derive_key(signing.NOTION_WEBHOOK_SETUP_PURPOSE)]) is not None


def clear_pending_verification_token() -> None:
    global _pending_token, _refused_attempts
    with _pending_lock:
        _pending_token = None
        _refused_attempts = 0


def take_pending_verification_token() -> tuple[str, int] | None:
    """The handshake token held by this process and the refused attempts; forgets both."""
    global _pending_token, _refused_attempts
    with _pending_lock:
        token, refused = _pending_token, _refused_attempts
        _pending_token, _refused_attempts = None, 0
    return (token, refused) if token is not None else None


def _store_handshake_token(token: str) -> bool:
    """First token wins. True when stored (or the same token again); False counts a refusal."""
    global _pending_token, _refused_attempts
    with _pending_lock:
        if _pending_token is None or _pending_token == token:
            _pending_token = token
            return True
        _refused_attempts += 1
        return False


def _configured_token() -> str | None:
    value = get_settings().notion_webhook_verification_token
    if not isinstance(value, str) or not value.strip():
        return None
    return value


def _signature_is_valid(body: bytes, header: str | None, token: str) -> bool:
    if not header:
        return False
    expected = "sha256=" + hmac.new(token.encode(), body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(header.encode("utf-8", "replace"), expected.encode())


def _safe_rollback(db: Session) -> None:
    try:
        db.rollback()
    except Exception as exc:
        logger.error("Notion webhook rollback failed: %s", type(exc).__name__)


def _parse(body: bytes):
    """(page_id, updated_property_ids) of a handled event, else None."""
    payload = parse_json_or_none(body)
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
    """(record id, user id, target config) for the page, or None.

    Runs on a worker thread. Copies what it needs into plain values and ends the
    transaction, so no connection is held while Notion is called.
    """
    try:
        record = find_todo_record(db, TARGET_NAME, page_id)
        if record is None:
            return None
        record_id, user_id = record.id, record.user_id
        config = (
            db.query(IntegrationConfig)
            .filter(
                IntegrationConfig.user_id == user_id,
                IntegrationConfig.target_name == TARGET_NAME,
                IntegrationConfig.is_enabled == True,  # noqa: E712
            )
            .first()
        )
        cfg = config.get_config_or_none() if config is not None else None
        return (record_id, user_id, cfg) if cfg else None
    except Exception as exc:
        logger.error("Notion webhook lookup failed: %s", type(exc).__name__)
        return None
    finally:
        _safe_rollback(db)


def _apply(db: Session, record_id: int, completed: bool) -> bool:
    try:
        record = db.get(SyncRecord, record_id)
        if record is None:
            return False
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
        payload = parse_json_or_none(body)
        if not (isinstance(payload, dict) and "verification_token" in payload):
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Webhook not configured")
        if not _setup_nonce_is_valid(request.query_params.get("setup")):
            raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid webhook signature")
        handshake = payload["verification_token"]
        if not (
            isinstance(handshake, str)
            and 0 < len(handshake) <= MAX_VERIFICATION_TOKEN_LEN
            and not handshake.isspace()
        ):
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid verification token")
        if not _store_handshake_token(handshake):
            logger.warning("Notion webhook handshake refused: a token is already pending")
            raise HTTPException(status.HTTP_409_CONFLICT, "A verification token is already pending")
        logger.info("Notion webhook verification token received")
        return {"ok": True}

    clear_pending_verification_token()  # configured: any held handshake token is stale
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
    record_id, _user_id, cfg = found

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
        changed = await asyncio.to_thread(_apply, db, record_id, completed)
    logger.info("Notion webhook changed=%s", changed)
    return {"ok": True}
