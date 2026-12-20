"""Helpers shared by the unauthenticated webhook routes."""

import json
from typing import Any

from fastapi import HTTPException, Request, status

MAX_WEBHOOK_BODY = 64 * 1024


async def read_capped_body(request: Request, limit: int = MAX_WEBHOOK_BODY) -> bytes:
    """Read the request body, answering 413 when it is larger than ``limit`` bytes.

    The declared ``Content-Length`` is checked first, then the bytes actually
    received (a chunked or lying request has no trustworthy header). Call this
    before any signature work: nginx in front allows far larger bodies.
    """
    declared = request.headers.get("content-length")
    if declared is not None:
        try:
            too_big = int(declared) > limit
        except ValueError:
            too_big = False
        if too_big:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Payload too large")
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise HTTPException(status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, "Payload too large")
        chunks.append(chunk)
    return b"".join(chunks)


def parse_json_or_none(body: bytes) -> Any:
    """``json.loads`` that returns None instead of raising on a body that cannot be parsed.

    Besides invalid JSON this covers a deeply nested body under the size cap,
    which raises ``RecursionError`` (not a ``ValueError``).
    """
    try:
        return json.loads(body)
    except (ValueError, RecursionError):
        return None
