"""Todoist webhook: a task was completed or reopened in Todoist.

Unauthenticated and internet-facing (public path ``/v1/webhooks/todoist``): the only protection is the request
signature (``X-Todoist-Hmac-SHA256``, base64 of HMAC-SHA256 over the raw body,
keyed with the Todoist app's client secret). Nothing here logs the body, the
signature or the secret.
"""

import asyncio
import base64
import hashlib
import hmac
import json
import logging
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.orm import Session

from app.api.webhooks._common import read_capped_body
from app.config import get_settings
from app.database import get_db
from app.middleware.rate_limit import INTEGRATION_WEBHOOK_LIMIT, limiter
from app.services.todo_inbound import apply_remote_completed, find_todo_record

logger = logging.getLogger(__name__)

router = APIRouter()

SIGNATURE_HEADER = "X-Todoist-Hmac-SHA256"
COMPLETED_BY_EVENT = {"item:completed": True, "item:uncompleted": False}


def _signature_is_valid(body: bytes, header: str | None, secret: str) -> bool:
    """Compare the header with the HMAC over the exact bytes received."""
    if not header:
        return False
    expected = base64.b64encode(hmac.new(secret.encode(), body, hashlib.sha256).digest())
    return hmac.compare_digest(header.strip().encode("utf-8", "replace"), expected)


def _safe_rollback(db: Session) -> None:
    try:
        db.rollback()
    except Exception as exc:
        logger.error("Todoist webhook rollback failed: %s", type(exc).__name__)


def _apply(db: Session, task_id: str, completed: bool) -> bool:
    """Look the task up and apply its state. Runs on a worker thread; never raises."""
    try:
        record = find_todo_record(db, "todoist", task_id)
        if record is None:
            return False
        return apply_remote_completed(db, record, completed)
    except Exception as exc:
        _safe_rollback(db)
        logger.error("Todoist webhook could not be applied: %s", type(exc).__name__)
        return False


@router.post("")
@limiter.limit(INTEGRATION_WEBHOOK_LIMIT)  # unauthenticated until the signature check: per IP
async def todoist_webhook(
    request: Request,
    db: Annotated[Session, Depends(get_db)],
):
    """Apply an ``item:completed`` / ``item:uncompleted`` event to the matching todo.

    413 above 64 KB, 503 when the client secret is not configured (empty or
    blank counts as unset), 401 when the signature is missing or wrong (nothing
    changes). After a valid signature the answer is always 200, so Todoist does
    not retry and disable the webhook.
    """
    body = await read_capped_body(request)
    secret = get_settings().todoist_client_secret
    if not isinstance(secret, str) or not secret.strip():
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Webhook not configured")

    if not _signature_is_valid(body, request.headers.get(SIGNATURE_HEADER), secret):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid webhook signature")

    event_name = "ignored"
    changed = False
    try:
        payload = json.loads(body)
        event = payload.get("event_name")
        completed = COMPLETED_BY_EVENT.get(event) if isinstance(event, str) else None
        if completed is not None:
            event_name = event
            event_data = payload.get("event_data")
            task_id = event_data.get("id") if isinstance(event_data, dict) else None
            if task_id is not None:
                changed = await asyncio.to_thread(_apply, db, str(task_id), completed)
    except Exception as exc:
        logger.error("Todoist webhook could not be read: %s", type(exc).__name__)

    logger.info("Todoist webhook event=%s changed=%s", event_name, changed)
    return {"ok": True}
