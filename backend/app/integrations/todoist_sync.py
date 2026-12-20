"""Todoist sync target implementation for rmirror Cloud."""

import logging
from datetime import datetime, timezone
from typing import Any, Dict, Optional

import httpx

from app.core.sync_engine import SyncItem, SyncResult, SyncTarget
from app.models.sync_record import SyncItemType, SyncStatus

logger = logging.getLogger(__name__)

TODOIST_API_URL = "https://api.todoist.com/api/v1"

# remote_states reads at most STATES_MAX_PAGES pages of STATES_PAGE_SIZE tasks per list.
STATES_PAGE_SIZE = 200
STATES_MAX_PAGES = 25


class TodoistSyncTarget(SyncTarget):
    """
    Todoist implementation for syncing todos as tasks.

    Creates tasks in a user-chosen Todoist project with
    'remarkable' and notebook-name labels.
    """

    def __init__(self, access_token: str, project_id: str):
        super().__init__("todoist")
        self.access_token = access_token
        self.project_id = project_id
        # Set by remote_states when a size cap cut a list short
        self.truncated = False

    def _headers(self) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self.access_token}",
            "Content-Type": "application/json",
        }

    async def sync_item(self, item: SyncItem) -> SyncResult:
        """Sync a todo to Todoist as a task."""
        if item.item_type != SyncItemType.TODO:
            return SyncResult(
                status=SyncStatus.SKIPPED,
                metadata={"reason": "This integration only syncs todos"},
            )

        todo_data = item.data
        todo_text = todo_data.get("text", "") or todo_data.get("todo_text", "")

        if not todo_text.strip():
            return SyncResult(
                status=SyncStatus.SKIPPED,
                metadata={"reason": "Empty todo text"},
            )

        notebook_name = todo_data.get("notebook_name", "")
        page_number = todo_data.get("page_number")

        # Build description
        description_parts = []
        if notebook_name:
            desc = f"From *{notebook_name}*"
            if page_number is not None:
                desc += f", page {page_number}"
            description_parts.append(desc)
        description = "\n".join(description_parts)

        # Build labels
        labels = ["remarkable"]
        if notebook_name:
            labels.append(notebook_name)

        payload = {
            "content": todo_text,
            "project_id": self.project_id,
            "labels": labels,
            "description": description,
        }

        try:
            async with httpx.AsyncClient() as client:
                response = await client.post(
                    f"{TODOIST_API_URL}/tasks",
                    headers=self._headers(),
                    json=payload,
                )

                if response.status_code == 429:
                    return SyncResult(
                        status=SyncStatus.RETRY,
                        error_message="Rate limited by Todoist",
                    )

                response.raise_for_status()
                task_data = response.json()
                task_id = str(task_data["id"])
                self.logger.info(f"Created Todoist task: {task_id} - '{todo_text[:50]}'")

                completed = bool(todo_data.get("completed"))
                if completed:
                    # A checked box arrives as a completed (closed) task.
                    error = await self._set_completed(client, task_id, True)
                    if error:
                        # The task exists: report its id so the worker records
                        # it (as open) and the retry closes it instead of
                        # creating a second task.
                        return SyncResult(
                            status=SyncStatus.RETRY,
                            target_id=task_id,
                            error_message=f"Created task but could not close it: {error}",
                            metadata={"completed": False},
                        )

            return SyncResult(
                status=SyncStatus.SUCCESS,
                target_id=task_id,
                metadata={
                    "action": "task_created",
                    "project_id": self.project_id,
                    "labels": labels,
                    "completed": completed,
                },
            )

        except httpx.HTTPStatusError as e:
            self.logger.error(f"Todoist API error: {e}")
            return SyncResult(status=SyncStatus.FAILED, error_message=str(e))
        except Exception as e:
            self.logger.error(f"Error syncing todo to Todoist: {e}")
            return SyncResult(status=SyncStatus.FAILED, error_message=str(e))

    async def update_item(self, external_id: str, item: SyncItem) -> SyncResult:
        """Update an existing Todoist task."""
        todo_data = item.data
        todo_text = todo_data.get("text", "") or todo_data.get("todo_text", "")
        notebook_name = todo_data.get("notebook_name", "")
        page_number = todo_data.get("page_number")

        description_parts = []
        if notebook_name:
            desc = f"From *{notebook_name}*"
            if page_number is not None:
                desc += f", page {page_number}"
            description_parts.append(desc)

        labels = ["remarkable"]
        if notebook_name:
            labels.append(notebook_name)

        payload = {
            "content": todo_text,
            "labels": labels,
            "description": "\n".join(description_parts),
        }

        completed = bool(todo_data.get("completed"))
        previous_completed = bool(todo_data.get("previous_completed", False))

        try:
            async with httpx.AsyncClient() as client:
                if previous_completed and not completed:
                    # Reopen first: a closed task is reopened, then updated.
                    error = await self._set_completed(client, external_id, False)
                    if error:
                        return SyncResult(status=SyncStatus.RETRY, error_message=error)

                response = await client.post(
                    f"{TODOIST_API_URL}/tasks/{external_id}",
                    headers=self._headers(),
                    json=payload,
                )
                if response.status_code == 429:
                    return SyncResult(
                        status=SyncStatus.RETRY,
                        error_message="Rate limited by Todoist",
                    )
                response.raise_for_status()

                if completed and not previous_completed:
                    error = await self._set_completed(client, external_id, True)
                    if error:
                        return SyncResult(status=SyncStatus.RETRY, error_message=error)

            self.logger.info(f"Updated Todoist task: {external_id}")
            return SyncResult(
                status=SyncStatus.SUCCESS,
                target_id=external_id,
                metadata={"action": "updated", "completed": completed},
            )

        except Exception as e:
            self.logger.error(f"Error updating Todoist task: {e}")
            return SyncResult(status=SyncStatus.FAILED, error_message=str(e))

    async def _set_completed(
        self, client: httpx.AsyncClient, task_id: str, completed: bool
    ) -> Optional[str]:
        """Close (completed) or reopen a task. Returns an error message, or None."""
        action = "close" if completed else "reopen"
        try:
            response = await client.post(
                f"{TODOIST_API_URL}/tasks/{task_id}/{action}",
                headers=self._headers(),
            )
            if response.status_code == 429:
                return "Rate limited by Todoist"
            response.raise_for_status()
        except Exception as e:
            self.logger.error(f"Could not {action} Todoist task {task_id}: {e}")
            return f"Could not {action} task: {e}"
        self.logger.info(f"Todoist task {task_id}: {action}d")
        return None

    async def remote_states(self, since: datetime) -> Dict[str, bool]:
        """Task id -> completed: open tasks of the project, plus tasks completed since ``since``.

        A task in neither list is simply absent (deleted, moved, or completed
        long ago), so the caller leaves it alone. A task that is both open and
        in the completed list was reopened after it was completed: open wins.
        Any failed request (429 included) raises: a half-read answer could
        report a reopened task as completed.
        """
        since_utc = since if since.tzinfo else since.replace(tzinfo=timezone.utc)
        since_utc = since_utc.astimezone(timezone.utc)
        until = datetime.now(timezone.utc)
        fmt = "%Y-%m-%dT%H:%M:%SZ"
        states: Dict[str, bool] = {}
        self.truncated = False

        async with httpx.AsyncClient(timeout=30.0) as client:
            completed_ids: list[str] = []
            async for task in self._paged(
                client,
                f"{TODOIST_API_URL}/tasks",
                {"project_id": self.project_id, "limit": STATES_PAGE_SIZE},
            ):
                if task.get("id") is not None:
                    states[str(task["id"])] = False
            open_truncated = self.truncated
            async for task in self._paged(
                client,
                f"{TODOIST_API_URL}/tasks/completed/by_completion_date",
                {
                    "since": since_utc.strftime(fmt),
                    "until": until.strftime(fmt),
                    "project_id": self.project_id,
                    "limit": STATES_PAGE_SIZE,
                },
            ):
                task_id = task.get("task_id") or task.get("id")
                if task_id is not None:
                    completed_ids.append(str(task_id))

        if open_truncated:
            # Open tasks beyond the cap were not read, so a "completed" entry could be a
            # task that was reopened since: report only what is known to be open.
            return states
        for task_id in completed_ids:
            states.setdefault(task_id, True)
        return states

    async def _paged(self, client: httpx.AsyncClient, url: str, params: Dict[str, Any]):
        """Yield the entries of a cursor-paginated list, bounded to STATES_MAX_PAGES pages."""
        cursor: Optional[str] = None
        for _ in range(STATES_MAX_PAGES):
            page_params = dict(params)
            if cursor:
                page_params["cursor"] = cursor
            response = await client.get(url, headers=self._headers(), params=page_params)
            response.raise_for_status()
            body = response.json()
            for entry in body.get("results") or body.get("items") or []:
                yield entry
            cursor = body.get("next_cursor")
            if not cursor:
                return
        self.truncated = True  # the cap was reached: the caller applies what was read

    async def delete_item(self, external_id: str) -> SyncResult:
        """Delete a Todoist task."""
        try:
            async with httpx.AsyncClient() as client:
                response = await client.delete(
                    f"{TODOIST_API_URL}/tasks/{external_id}",
                    headers=self._headers(),
                )
                response.raise_for_status()

            return SyncResult(
                status=SyncStatus.SUCCESS,
                metadata={"action": "deleted"},
            )

        except Exception as e:
            return SyncResult(status=SyncStatus.FAILED, error_message=str(e))

    async def check_duplicate(self, content_hash: str) -> Optional[str]:
        """Deduplication handled by SyncRecord table, not Todoist queries."""
        return None

    def get_target_info(self) -> Dict[str, Any]:
        return {
            "target_name": self.target_name,
            "connected": True,
            "project_id": self.project_id,
            "capabilities": {"todos": True},
        }
