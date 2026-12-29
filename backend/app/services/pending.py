"""Questions queued while the AI model has no credits, and the worker that creates them.

POST /generate answers right away with the stored questions it has. When the model
cannot be reached for the rest because Groq is out of credits, rate limited or down,
the missing questions are saved here as a *pending generation*. A background worker
(and, on a host that sleeps, the cron job through POST /internal/pending/process)
retries them: as soon as the model answers, the questions are created and stored in
the shared question bank, where the same request finds them next time.

Behaviour, on purpose:
  * Only a model that is unreachable *for a while* is queued (429 / 402 / 5xx /
    timeouts). A rejected API key, a bad request or a validation failure is an
    error as before; waiting would not fix it.
  * Asking for the same questions again while they are queued does not queue them
    twice, and each user may have a limited number of open requests
    (PENDING_MAX_OPEN_PER_USER).
  * A failed attempt waits longer before the next one (doubling, up to 6 hours),
    and the worker stops its pass at the first "model unavailable" instead of
    hammering the API once per queued request.
  * A request that keeps failing is marked `failed` after PENDING_MAX_ATTEMPTS.
  * The worker runs inside the API process, one pass at a time (an in-process
    lock). Run a single instance, or only the trigger endpoint, if that matters.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import uuid
from collections.abc import Callable
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from generation_engine.config import settings as engine_settings

from ..config import settings
from ..db import SessionLocal
from ..errors import APIError, BadRequestError, NotFoundError, UpstreamError
from ..models import PendingGeneration, User
from ..schemas import GenerateIn
from . import generation as generation_service

logger = logging.getLogger("backend.pending")

OPEN = "pending"
MAX_BACKOFF = timedelta(hours=6)

_lock = asyncio.Lock()
_session_factory: Callable[[], AsyncSession] = SessionLocal


def set_session_factory(factory: Callable[[], AsyncSession] | None) -> None:
    global _session_factory
    _session_factory = factory or SessionLocal


class TooManyPendingError(APIError):
    status_code = 429
    error = "too_many_pending"


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _request_of(payload: GenerateIn) -> dict:
    """The request without how many / whether to refresh: what makes two requests 'the same'."""
    return payload.model_dump(mode="json", exclude={"count", "refresh"})


def _signature(request: dict) -> str:
    return hashlib.sha256(json.dumps(request, sort_keys=True).encode()).hexdigest()


def _backoff(attempts: int) -> timedelta:
    wait = timedelta(seconds=settings.pending_poll_seconds * (2 ** min(attempts, 10)))
    return min(wait, MAX_BACKOFF)


# --- Queueing and the user-facing side ---------------------------------------


async def enqueue(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    payload: GenerateIn,
    missing: int,
    error: str | None,
) -> PendingGeneration | None:
    """Queue `missing` questions for later; None if queueing is switched off."""
    if not settings.pending_enabled or missing <= 0:
        return None
    request = _request_of(payload)
    signature = _signature(request)
    error = (error or "")[:500] or None

    existing = await session.scalar(
        select(PendingGeneration).where(
            PendingGeneration.user_id == user_id,
            PendingGeneration.signature == signature,
            PendingGeneration.status == OPEN,
        )
    )
    if existing is not None:
        existing.requested = max(existing.requested, existing.fulfilled + missing)
        existing.last_error = error or existing.last_error
        await session.flush()
        return existing

    open_count = await session.scalar(
        select(func.count(PendingGeneration.id)).where(
            PendingGeneration.user_id == user_id, PendingGeneration.status == OPEN
        )
    )
    if (open_count or 0) >= settings.pending_max_open_per_user:
        raise TooManyPendingError(
            f"You already have {open_count} queued requests waiting for the AI model. "
            "Wait for them to finish, or cancel some, before queueing more.",
        )

    row = PendingGeneration(
        user_id=user_id,
        payload=request,
        signature=signature,
        requested=missing,
        fulfilled=0,
        status=OPEN,
        attempts=0,
        last_error=error,
        next_attempt_at=_now() + timedelta(seconds=settings.pending_poll_seconds),
    )
    session.add(row)
    await session.flush()
    await session.refresh(row)
    return row


async def list_for_user(session: AsyncSession, user_id: uuid.UUID) -> list[PendingGeneration]:
    result = await session.scalars(
        select(PendingGeneration)
        .where(PendingGeneration.user_id == user_id)
        .order_by(PendingGeneration.created_at.desc())
        .limit(50)
    )
    return list(result)


async def cancel(session: AsyncSession, user_id: uuid.UUID, pending_id: uuid.UUID) -> PendingGeneration:
    row = await session.get(PendingGeneration, pending_id)
    if row is None or row.user_id != user_id:
        raise NotFoundError("No such queued request.")
    if row.status == OPEN:
        row.status = "cancelled"
        row.next_attempt_at = None
        await session.flush()
        await session.refresh(row)
    return row


# --- The worker --------------------------------------------------------------


async def process_pending(*, max_items: int = 5, now: datetime | None = None) -> dict:
    """Create the missing questions for queued requests that are due.

    Returns a summary: requests looked at, questions created, requests finished,
    and whether the model was unavailable (which ends the pass early).
    """
    summary = {"checked": 0, "created": 0, "completed": 0, "ai_unavailable": False}
    if not settings.pending_enabled:
        return summary
    now = now or _now()
    async with _lock:
        async with _session_factory() as session:
            due = await session.scalars(
                select(PendingGeneration.id)
                .where(
                    PendingGeneration.status == OPEN,
                    or_(
                        PendingGeneration.next_attempt_at.is_(None),
                        PendingGeneration.next_attempt_at <= now,
                    ),
                )
                .order_by(PendingGeneration.created_at)
                .limit(max_items)
            )
            ids = list(due)
        for item_id in ids:
            created, completed, unavailable = await _process_one(item_id, now)
            summary["checked"] += 1
            summary["created"] += created
            summary["completed"] += int(completed)
            if unavailable:
                summary["ai_unavailable"] = True
                break
    if summary["checked"]:
        logger.info("pending pass: %s", summary)
    return summary


async def _process_one(item_id: uuid.UUID, now: datetime) -> tuple[int, bool, bool]:
    """Try one queued request. Returns (questions created, finished, model unavailable)."""
    async with _session_factory() as session:
        item = await session.get(PendingGeneration, item_id)
        if item is None or item.status != OPEN:
            return 0, False, False

        user = await session.get(User, item.user_id)
        if user is None or not user.is_active:
            item.status = "cancelled"
            item.last_error = "The account that asked for these questions is no longer active."
            item.next_attempt_at = None
            await session.commit()
            return 0, False, False

        n = min(item.requested - item.fulfilled, engine_settings.max_batch_count)
        try:
            payload = GenerateIn(**item.payload, count=max(n, 1), refresh=True)
            _, _, created, _ = await generation_service.generate_questions(
                session, payload, user_id=item.user_id
            )
        except BadRequestError as exc:
            # e.g. the chapter left the syllabus: waiting will never fix this.
            await session.rollback()
            item = await session.get(PendingGeneration, item_id)
            item.status = "failed"
            item.last_error = exc.detail[:500]
            item.next_attempt_at = None
            await session.commit()
            return 0, False, False
        except UpstreamError as exc:
            await session.rollback()
            await _record_failure(session, item_id, exc.detail, now)
            return 0, False, True
        except Exception as exc:  # validation failure, bad output, a database blip ...
            await session.rollback()
            logger.warning("pending %s failed: %s", item_id, exc)
            await _record_failure(session, item_id, str(getattr(exc, "detail", exc)), now)
            return 0, False, False

        item.fulfilled += created
        item.last_error = None
        if item.fulfilled >= item.requested:
            item.status = "done"
            item.next_attempt_at = None
            item.attempts = 0
        elif created > 0:
            item.attempts = 0
            item.next_attempt_at = now  # more to do: next pass, no waiting
        else:
            # Nothing new came out (e.g. every question was a duplicate): back off.
            item.attempts += 1
            item.next_attempt_at = now + _backoff(item.attempts)
            if item.attempts >= settings.pending_max_attempts:
                item.status = "failed"
        await session.commit()
        return created, item.status == "done", False


async def _record_failure(
    session: AsyncSession, item_id: uuid.UUID, detail: str, now: datetime
) -> None:
    item = await session.get(PendingGeneration, item_id)
    if item is None:
        return
    item.attempts += 1
    item.last_error = (detail or "")[:500] or None
    item.next_attempt_at = now + _backoff(item.attempts)
    if item.attempts >= settings.pending_max_attempts:
        item.status = "failed"
        item.next_attempt_at = None
    await session.commit()


async def run_forever() -> None:
    """Background loop started with the app: one pass every PENDING_POLL_SECONDS."""
    await asyncio.sleep(30)  # let the app finish starting
    while True:
        try:
            await process_pending()
        except asyncio.CancelledError:
            raise
        except Exception:  # never let the worker die
            logger.exception("pending worker pass failed")
        await asyncio.sleep(settings.pending_poll_seconds)
