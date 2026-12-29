"""When the AI model has no credits, the missing questions are queued and created later.

  * POST /generate returns the stored questions it has and queues the rest (`pending`).
  * The worker creates them once the model answers again; they land in the shared bank.
  * A model that keeps failing is retried with growing waits, and stops the pass early.
  * Only a failure waiting can fix is queued; a rejected key is still a 502.
  * The same request is queued once, each user's open requests are capped, and a
    request can be cancelled. Other users cannot see or cancel it.
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import pytest
from httpx import ASGITransport, AsyncClient

from app.config import settings
from app.main import app as fastapi_app
from app.services import pending as pending_service

from .test_rate_limiting import GENERATE

pytestmark = pytest.mark.asyncio

SHORT = {**GENERATE, "type": "Short", "marks": 2, "difficulty": "medium"}


def later(hours: float = 24) -> datetime:
    return datetime.now(timezone.utc) + timedelta(hours=hours)


@pytest.fixture
async def other_user(client):
    transport = ASGITransport(app=fastapi_app, raise_app_exceptions=False)
    async with AsyncClient(transport=transport, base_url="http://test/api/v1") as c:
        r = await c.post(
            "/auth/signup",
            json={"name": "Other Person", "email": "other@school.test", "password": "Passw0rd-test", "role": "Teacher"},
        )
        assert r.status_code == 201, r.text
        c.headers["Authorization"] = f"Bearer {r.json()['access_token']}"
        yield c


async def test_no_credits_returns_nothing_stored_and_queues_the_request(client, groq_stub):
    groq_stub.rate_limited = True
    r = await client.post("/generate", json={**SHORT, "count": 5})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["questions"] == []
    pending = body["pending"]
    assert (pending["status"], pending["requested"], pending["fulfilled"], pending["missing"]) == ("pending", 5, 0, 5)
    assert "no credits" in pending["message"]

    listed = (await client.get("/generate/pending")).json()
    assert [p["id"] for p in listed] == [pending["id"]]


async def test_stored_questions_are_returned_and_only_the_rest_is_queued(client, groq_stub):
    assert (await client.post("/generate", json={**SHORT, "count": 2})).status_code == 200
    groq_stub.rate_limited = True
    r = await client.post("/generate", json={**SHORT, "count": 5})
    assert r.status_code == 200, r.text
    assert len(r.json()["questions"]) == 2
    assert r.json()["pending"]["missing"] == 3


async def test_questions_are_created_when_credits_come_back(client, groq_stub):
    groq_stub.rate_limited = True
    queued = (await client.post("/generate", json={**SHORT, "count": 5})).json()["pending"]
    calls = len(groq_stub.generation_calls)

    groq_stub.rate_limited = False
    summary = await pending_service.process_pending(now=later())
    assert (summary["checked"], summary["created"], summary["completed"]) == (1, 5, 1)
    assert summary["ai_unavailable"] is False
    assert len(groq_stub.generation_calls) == calls + 1

    done = (await client.get("/generate/pending")).json()[0]
    assert (done["id"], done["status"], done["fulfilled"], done["missing"]) == (queued["id"], "done", 5, 0)

    # The questions are in the shared bank: the same request is now a cache hit.
    calls = len(groq_stub.generation_calls)
    again = await client.post("/generate", json={**SHORT, "count": 5})
    assert (again.json()["cached"], again.json()["generated"], again.json()["pending"]) == (5, 0, None)
    assert len(groq_stub.generation_calls) == calls


async def test_a_pass_that_finds_no_credits_waits_longer_and_stops_early(client, groq_stub):
    groq_stub.rate_limited = True
    await client.post("/generate", json={**SHORT, "count": 3})
    await client.post("/generate", json={**SHORT, "difficulty": "hard", "count": 3})
    calls = len(groq_stub.generation_calls)

    first = await pending_service.process_pending(now=later(1))
    assert (first["checked"], first["created"], first["ai_unavailable"]) == (1, 0, True)  # stopped after one
    assert len(groq_stub.generation_calls) == calls + 1

    row = [p for p in (await client.get("/generate/pending")).json() if p["attempts"] == 1]
    assert len(row) == 1 and row[0]["status"] == "pending" and row[0]["last_error"]
    # Not due again straight away: the wait grew.
    again = await pending_service.process_pending(now=later(1))
    assert again["checked"] == 1  # only the other, untried request was due

    groq_stub.rate_limited = False
    done = await pending_service.process_pending(now=later(24 * 30))
    assert done["completed"] == 2


async def test_a_rejected_key_is_still_an_error_and_nothing_is_queued(client, groq_stub):
    groq_stub.raise_error = True  # a failure waiting cannot fix
    r = await client.post("/generate", json={**SHORT, "count": 3})
    assert r.status_code == 502
    assert (await client.get("/generate/pending")).json() == []


async def test_queueing_can_be_switched_off(client, groq_stub, monkeypatch):
    monkeypatch.setattr(settings, "pending_enabled", False)
    groq_stub.rate_limited = True
    r = await client.post("/generate", json={**SHORT, "count": 3})
    assert r.status_code == 502


async def test_the_same_request_is_queued_once(client, groq_stub):
    groq_stub.rate_limited = True
    first = (await client.post("/generate", json={**SHORT, "count": 4})).json()["pending"]
    second = (await client.post("/generate", json={**SHORT, "count": 4})).json()["pending"]
    assert second["id"] == first["id"]
    assert len((await client.get("/generate/pending")).json()) == 1


async def test_each_user_can_only_have_so_many_open_requests(client, groq_stub, monkeypatch):
    monkeypatch.setattr(settings, "pending_max_open_per_user", 1)
    groq_stub.rate_limited = True
    assert (await client.post("/generate", json={**SHORT, "count": 2})).status_code == 200
    r = await client.post("/generate", json={**SHORT, "difficulty": "hard", "count": 2})
    assert r.status_code == 429
    assert r.json()["error"] == "too_many_pending"


async def test_a_queued_request_can_be_cancelled_and_is_then_skipped(client, groq_stub):
    groq_stub.rate_limited = True
    queued = (await client.post("/generate", json={**SHORT, "count": 3})).json()["pending"]
    cancelled = await client.delete(f"/generate/pending/{queued['id']}")
    assert cancelled.status_code == 200 and cancelled.json()["status"] == "cancelled"

    groq_stub.rate_limited = False
    calls = len(groq_stub.generation_calls)
    assert (await pending_service.process_pending(now=later()))["checked"] == 0
    assert len(groq_stub.generation_calls) == calls


async def test_other_users_cannot_see_or_cancel_a_queued_request(client, other_user, groq_stub):
    groq_stub.rate_limited = True
    queued = (await client.post("/generate", json={**SHORT, "count": 3})).json()["pending"]
    assert (await other_user.get("/generate/pending")).json() == []
    assert (await other_user.delete(f"/generate/pending/{queued['id']}")).status_code == 404


async def test_a_request_that_can_never_work_is_failed_not_retried(client, groq_stub, monkeypatch):
    groq_stub.rate_limited = True
    await client.post("/generate", json={**SHORT, "count": 3})
    # Waiting cannot fix this one: it is refused as a bad request, not unreachable.
    monkeypatch.setattr(settings, "require_textbook", True)
    await pending_service.process_pending(now=later())
    item = (await client.get("/generate/pending")).json()[0]
    assert item["status"] == "failed" and item["last_error"]


async def test_a_request_that_keeps_failing_is_eventually_marked_failed(client, groq_stub, monkeypatch):
    monkeypatch.setattr(settings, "pending_max_attempts", 2)
    groq_stub.rate_limited = True
    await client.post("/generate", json={**SHORT, "count": 3})
    await pending_service.process_pending(now=later(24))
    assert (await client.get("/generate/pending")).json()[0]["status"] == "pending"
    await pending_service.process_pending(now=later(24 * 30))
    assert (await client.get("/generate/pending")).json()[0]["status"] == "failed"


async def test_the_trigger_endpoint_is_guarded_by_a_token(client, groq_stub, monkeypatch):
    # Not configured: the route does not exist.
    assert (await client.post("/internal/pending/process")).status_code == 404

    monkeypatch.setattr(settings, "pending_trigger_token", "s3cret-token")
    assert (await client.post("/internal/pending/process")).status_code == 403
    wrong = await client.post("/internal/pending/process", headers={"X-Trigger-Token": "nope"})
    assert wrong.status_code == 403

    groq_stub.rate_limited = True
    await client.post("/generate", json={**SHORT, "count": 3})
    groq_stub.rate_limited = False
    # Not due yet (it was queued a moment ago), so the pass finds nothing...
    ok = await client.post("/internal/pending/process", headers={"X-Trigger-Token": "s3cret-token"})
    assert ok.status_code == 200 and ok.json()["checked"] == 0
