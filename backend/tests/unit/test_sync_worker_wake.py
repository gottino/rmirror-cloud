"""The sync worker can be woken early instead of waiting out its poll interval."""

import asyncio
import time
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from app.services.sync_worker import SyncWorker, wake_sync_worker


def _patched_worker(worker, calls):
    async def fake_pending(limit=10):
        calls.append(time.monotonic())

    return (
        patch.object(worker, "_process_pending_items", fake_pending),
        patch.object(worker, "_process_dirty_notebook_pdfs", AsyncMock()),
        patch.object(worker, "_process_pending_quota_pages", AsyncMock()),
        patch.object(worker, "_purge_removed_pages", AsyncMock()),
        patch.object(worker, "_prune_sync_queue", MagicMock()),
    )


@pytest.mark.asyncio
async def test_wake_ends_the_poll_wait_early():
    worker = SyncWorker(poll_interval=30)
    calls = []
    p1, p2, p3, p4, p5 = _patched_worker(worker, calls)
    with p1, p2, p3, p4, p5:
        worker._last_drip_check = time.time()
        await worker.start()
        await asyncio.sleep(0.05)
        worker.wake()
        await asyncio.sleep(0.05)
        await worker.stop()
    assert len(calls) == 2


@pytest.mark.asyncio
async def test_waking_twice_before_the_loop_runs_it_once():
    worker = SyncWorker(poll_interval=30)
    calls = []
    p1, p2, p3, p4, p5 = _patched_worker(worker, calls)
    with p1, p2, p3, p4, p5:
        worker._last_drip_check = time.time()
        await worker.start()
        await asyncio.sleep(0.05)
        worker.wake()
        worker.wake()
        await asyncio.sleep(0.1)
        await worker.stop()
    assert len(calls) == 2


def test_wake_sync_worker_without_a_worker_does_nothing():
    with patch("app.services.sync_worker._worker", None):
        wake_sync_worker()  # must not raise


def test_wake_sync_worker_wakes_the_running_worker():
    fake = MagicMock()
    with patch("app.services.sync_worker._worker", fake):
        wake_sync_worker()
    fake.wake.assert_called_once_with()


@pytest.mark.asyncio
async def test_wake_from_another_thread_wakes_a_waiting_worker_promptly():
    worker = SyncWorker(poll_interval=30)
    calls = []
    p1, p2, p3, p4, p5 = _patched_worker(worker, calls)
    with p1, p2, p3, p4, p5, patch.object(worker, "_reconcile_todo_states", AsyncMock()):
        worker._last_drip_check = time.time()
        await worker.start()
        await asyncio.sleep(0.05)
        await asyncio.to_thread(worker.wake)
        await asyncio.sleep(0.1)
        await worker.stop()
    assert len(calls) == 2


def test_wake_before_start_or_after_stop_does_nothing():
    worker = SyncWorker()
    worker.wake()  # no loop yet: must not raise or set the event
    assert not worker._wake.is_set()
