"""Queued generation requests (see services/pending.py).

  GET    /generate/pending        the caller's queued / finished requests
  DELETE /generate/pending/{id}   cancel a queued request
  POST   /internal/pending/process   run one worker pass now (cron trigger; token-guarded)
"""
from __future__ import annotations

import secrets
import uuid

from fastapi import APIRouter, Depends, Header
from sqlalchemy.ext.asyncio import AsyncSession

from ..config import settings
from ..db import get_session
from ..deps import get_current_user
from ..errors import ForbiddenError, NotFoundError
from ..models import User
from ..schemas import PendingOut
from ..services import pending as pending_service

router = APIRouter(tags=["pending"])
internal_router = APIRouter(tags=["internal"])


@router.get(
    "/generate/pending",
    response_model=list[PendingOut],
    summary="Questions waiting for the AI model to have credits",
)
async def list_pending(
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> list[PendingOut]:
    rows = await pending_service.list_for_user(session, user.id)
    return [PendingOut.from_model(r) for r in rows]


@router.delete(
    "/generate/pending/{pending_id}",
    response_model=PendingOut,
    summary="Cancel a queued request",
)
async def cancel_pending(
    pending_id: uuid.UUID,
    session: AsyncSession = Depends(get_session),
    user: User = Depends(get_current_user),
) -> PendingOut:
    row = await pending_service.cancel(session, user.id, pending_id)
    return PendingOut.from_model(row)


@internal_router.post(
    "/internal/pending/process",
    summary="Run one pass over the queued requests (cron trigger)",
    include_in_schema=False,
)
async def process_now(x_trigger_token: str | None = Header(default=None)) -> dict:
    """Guarded by PENDING_TRIGGER_TOKEN; with no token configured the route does not exist."""
    expected = settings.pending_trigger_token
    if not expected:
        raise NotFoundError("Not found")
    if not x_trigger_token or not secrets.compare_digest(x_trigger_token, expected):
        raise ForbiddenError("Invalid trigger token.")
    return await pending_service.process_pending(max_items=10)
