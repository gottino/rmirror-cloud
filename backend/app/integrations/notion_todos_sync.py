"""Notion Todos sync target implementation for rmirror Cloud."""

import hashlib
import logging
import threading
import time
from datetime import datetime, timezone
from typing import Any, Dict, Optional

import httpx
from notion_client import Client as NotionClient
from notion_client.errors import APIErrorCode, APIResponseError

from app.core.sync_engine import SyncItem, SyncResult, SyncTarget
from app.models.sync_record import SyncItemType, SyncStatus
from app.utils.concurrency import run_off_loop

logger = logging.getLogger(__name__)

# The worker builds a target per queue item, and each used to fetch the data
# source schema again (three Notion calls per todo update). The schema changes
# rarely, so it is shared per (database, token) for a few minutes. The key holds
# a hash of the token, never the token. Failures are not cached.
SCHEMA_TTL_SECONDS = 300
SCHEMA_CACHE_MAX = 64
_SCHEMA_CACHE: Dict[tuple, tuple[float, Dict[str, Any]]] = {}
_SCHEMA_CACHE_LOCK = threading.Lock()

# remote_states reads at most this many pages of 100 todos per run.
REMOTE_STATES_MAX_PAGES = 20
NOTION_QUERY_VERSION = "2022-06-28"


def _schema_cache_key(database_id: str, access_token: str) -> tuple:
    return (database_id, hashlib.sha256((access_token or "").encode()).hexdigest())


def _schema_cache_get(key: tuple) -> Optional[Dict[str, Any]]:
    with _SCHEMA_CACHE_LOCK:
        entry = _SCHEMA_CACHE.get(key)
        if entry is None:
            return None
        if time.monotonic() - entry[0] > SCHEMA_TTL_SECONDS:
            del _SCHEMA_CACHE[key]
            return None
        return entry[1]


def _schema_cache_put(key: tuple, schema: Dict[str, Any]) -> None:
    with _SCHEMA_CACHE_LOCK:
        _SCHEMA_CACHE.pop(key, None)
        while len(_SCHEMA_CACHE) >= SCHEMA_CACHE_MAX:
            _SCHEMA_CACHE.pop(next(iter(_SCHEMA_CACHE)))  # oldest first
        _SCHEMA_CACHE[key] = (time.monotonic(), schema)


def _schema_cache_evict(key: tuple) -> None:
    with _SCHEMA_CACHE_LOCK:
        _SCHEMA_CACHE.pop(key, None)


def clear_schema_cache() -> None:
    with _SCHEMA_CACHE_LOCK:
        _SCHEMA_CACHE.clear()


class NotionTodosSyncTarget(SyncTarget):
    """
    Notion implementation for syncing todos to a dedicated database.

    This integration syncs todos as separate pages in a Notion database,
    making them proper tasks that can be managed independently from notebooks.

    Supports adaptive property usage:
    - For newly created databases: uses Workflow (select type)
    - For existing databases with Status (status type): uses Status
    """

    def __init__(
        self,
        access_token: str,
        database_id: str,
        verify_ssl: bool = True,
        use_status_property: bool = False,
    ):
        """
        Initialize Notion todos sync target.

        Args:
            access_token: Notion OAuth access token or integration API token
            database_id: Notion database ID for todos
            verify_ssl: Whether to verify SSL certificates (default: True)
            use_status_property: If True, use Status (status type) instead of Workflow (select)
                               This is True for existing databases with Status property
        """
        super().__init__("notion-todos")
        self.access_token = access_token
        self.database_id = database_id
        self.use_status_property = use_status_property
        self._schema: Optional[Dict[str, Any]] = None
        self.verify_ssl = verify_ssl
        # Set by remote_states when the page cap cut the query short
        self.truncated = False

        # Create httpx client with SSL verification control
        if not verify_ssl:
            self.logger.warning("⚠️ SSL verification disabled for Notion API calls")
            http_client = httpx.Client(verify=False)
            self.client = NotionClient(auth=access_token, client=http_client)
        else:
            self.client = NotionClient(auth=access_token)

        self.logger.info(
            f"Initialized Notion Todos sync target with database {database_id} "
            f"(use_status_property={use_status_property})"
        )

    @run_off_loop
    async def sync_item(self, item: SyncItem) -> SyncResult:
        """Sync a single item to Notion todos database."""
        try:
            if item.item_type != SyncItemType.TODO:
                return SyncResult(
                    status=SyncStatus.SKIPPED,
                    metadata={"reason": "This integration only syncs todos"},
                )

            return await self._sync_todo(item)

        except Exception as e:
            self.logger.error(f"Error syncing {item.item_type} to Notion todos: {e}")
            return SyncResult(status=SyncStatus.FAILED, error_message=str(e))

    async def _sync_todo(self, item: SyncItem) -> SyncResult:
        """
        Create a page in the todos database for this todo.

        Unlike the notebook integration which adds todos as blocks,
        this creates a proper database entry that can be tracked and managed.

        Adapts to database configuration:
        - If use_status_property=True: uses Status (status type) property
        - If use_status_property=False: uses Workflow (select type) property
        """
        try:
            todo_data = item.data
            todo_text = todo_data.get("text", "") or todo_data.get("todo_text", "")
            is_completed = todo_data.get("is_completed", False) or todo_data.get("completed", False)
            notebook_uuid = todo_data.get("notebook_uuid", "")
            notebook_name = todo_data.get("notebook_name", "")
            page_number = todo_data.get("page_number")
            confidence = todo_data.get("confidence")
            date_extracted = todo_data.get("date_extracted")
            source_link = todo_data.get("source_link")

            if not todo_text.strip():
                return SyncResult(
                    status=SyncStatus.SKIPPED,
                    metadata={"reason": "Empty todo text"},
                )

            # Determine workflow/status value based on completion
            workflow_value = "Done" if is_completed else "Not started"

            # Build base properties for the todo page
            properties = {
                "Task": {"title": [{"text": {"content": todo_text[:2000]}}]},  # Notion limit
                "Completed": {"checkbox": is_completed},
                "Notebook": {"rich_text": [{"text": {"content": notebook_name[:2000]}}]},
                "Notebook UUID": {"rich_text": [{"text": {"content": notebook_uuid}}]},
                "Tags": {"multi_select": [{"name": "remarkable"}]},
                "Synced At": {"date": {"start": datetime.utcnow().isoformat()}},
            }

            # Use Status (status type) or Workflow (select type) based on database
            if self.use_status_property:
                # Existing database with smart Status property
                properties["Status"] = {"status": {"name": workflow_value}}
            else:
                # New database with Workflow select property
                properties["Workflow"] = {"select": {"name": workflow_value}}

            # Add page number if available
            if page_number is not None:
                properties["Page"] = {"number": page_number}

            # Add confidence if available
            if confidence is not None:
                properties["Confidence"] = {"number": confidence}

            # Add date written if available
            if date_extracted:
                properties["Date Written"] = {"date": {"start": date_extracted}}

            # Add source link if available
            if source_link:
                properties["Link to Source"] = {"url": source_link}

            # Create page in todos database
            response = self.client.pages.create(
                parent={"database_id": self.database_id},
                properties=properties
            )

            page_id = response["id"]
            self.logger.info(f"Created todo page: {page_id} - '{todo_text[:50]}...'")

            return SyncResult(
                status=SyncStatus.SUCCESS,
                target_id=page_id,
                metadata={
                    "action": "todo_page_created",
                    "workflow": workflow_value,
                    "completed": is_completed,
                    "notebook": notebook_name,
                    "page_number": page_number,
                    "use_status_property": self.use_status_property,
                }
            )

        except Exception as e:
            self.logger.error(f"Error syncing todo: {e}")
            return SyncResult(status=SyncStatus.FAILED, error_message=str(e))

    # ------------------------------------------------------------------
    # Notion's own status: read the page and the data source schema
    # ------------------------------------------------------------------

    def _load_schema(self) -> Dict[str, Any]:
        """Option names of the status/select property, shared through a short-lived cache.

        Returns ``{"complete": [...], "todo": [...], "options": [...]}``. With the
        Notion API 2025-09-03 the property schema lives on the data source, so
        the database is retrieved first to find it.
        """
        if self._schema is not None:
            return self._schema
        key = _schema_cache_key(self.database_id, self.access_token)
        cached = _schema_cache_get(key)
        if cached is not None:
            self._schema = cached
            return cached

        database = self.client.databases.retrieve(database_id=self.database_id)
        data_sources = database.get("data_sources") or []
        if data_sources:
            properties = self.client.data_sources.retrieve(
                data_source_id=data_sources[0]["id"]
            ).get("properties", {})
        else:
            properties = database.get("properties", {})

        schema: Dict[str, Any] = {"complete": [], "todo": [], "options": []}

        status = (properties.get("Status") or {}).get("status")
        if status:
            names_by_id = {o.get("id"): o.get("name") for o in status.get("options", [])}
            for group in status.get("groups", []):
                names = [
                    names_by_id[i] for i in group.get("option_ids", []) if i in names_by_id
                ]
                group_name = (group.get("name") or "").strip().lower()
                if group_name == "complete":
                    schema["complete"] = names
                elif group_name == "to-do":
                    schema["todo"] = names
            schema["options"] = list(names_by_id.values())

        workflow = (properties.get("Workflow") or {}).get("select")
        if workflow:
            schema["workflow_options"] = [o.get("name") for o in workflow.get("options", [])]

        self._schema = schema
        _schema_cache_put(key, schema)
        return schema

    @staticmethod
    def _status_property(page: Dict[str, Any]) -> tuple[Optional[str], Optional[Dict[str, Any]]]:
        """The page's ``Status`` (status type) or ``Workflow`` (select) property."""
        properties = page.get("properties", {})
        status = properties.get("Status")
        if status and status.get("type") == "status":
            return "Status", status
        workflow = properties.get("Workflow")
        if workflow and workflow.get("type") == "select":
            return "Workflow", workflow
        return None, None

    def _status_done(self, page: Dict[str, Any]) -> Optional[bool]:
        """Done-ness according to the page's status, None without a status property."""
        name, prop = self._status_property(page)
        if name is None:
            return None
        if name == "Workflow":
            option = (prop.get("select") or {}).get("name")
            return option == "Done"
        option = (prop.get("status") or {}).get("name")
        return option in self._load_schema()["complete"]

    def _status_value_for(self, name: str, completed: bool) -> Optional[Dict[str, Any]]:
        """Property value that sets done/open, using only options the schema has."""
        schema = self._load_schema()
        if name == "Status":
            if completed:
                options = schema["complete"]
                choice = "Done" if "Done" in options else (options[0] if options else None)
            else:
                options = schema["todo"]
                choice = "Not started" if "Not started" in options else (options[0] if options else None)
            return {"status": {"name": choice}} if choice else None

        options = schema.get("workflow_options", [])
        if completed:
            choice = "Done" if "Done" in options else None
        elif "Not started" in options:
            choice = "Not started"
        else:
            choice = next((o for o in options if o not in ("Done", "In progress")), None)
        return {"select": {"name": choice}} if choice else None

    @staticmethod
    def _is_gone(page: Dict[str, Any]) -> bool:
        return bool(page.get("archived") or page.get("in_trash"))

    @run_off_loop
    async def read_completed(
        self, page_id: str, changed_property_ids: list[str] | None = None
    ) -> bool | None:
        """Done-ness of a Notion todo page.

        None only for a page that is archived, in trash, deleted or not shared with
        the integration (nothing to apply, and a retry would not change that). Any
        other failure (429, 5xx, network) raises, so the webhook answers 503 and
        Notion resends the event.
        """
        try:
            page = self.client.pages.retrieve(page_id=page_id)
        except APIResponseError as e:
            if e.code in (APIErrorCode.ObjectNotFound, APIErrorCode.RestrictedResource):
                self.logger.warning(f"Notion todo page {page_id} is gone or not shared: {e.code}")
                return None
            raise
        return self._page_done(page, changed_property_ids)

    def _page_done(
        self,
        page: Dict[str, Any],
        changed_property_ids: list[str] | None = None,
        *,
        unknown_when_disagreeing: bool = False,
    ) -> bool | None:
        """Done-ness of a page as read: None when archived or trashed.

        The checkbox and the status agree (or there is no status): that is the
        answer. When they disagree, the one that changed decides; with no
        information about what changed, the status does.
        """
        if self._is_gone(page):
            return None
        checkbox_prop = page.get("properties", {}).get("Completed") or {}
        checkbox = bool(checkbox_prop.get("checkbox"))
        status = self._status_done(page)
        if status is None or status == checkbox:
            return checkbox
        if unknown_when_disagreeing:
            # Only the page's last_edited_time is known here, which cannot say whether the
            # checkbox or the status changed last: report nothing rather than guess.
            return None

        changed = set(changed_property_ids or [])
        _, status_prop = self._status_property(page)
        checkbox_changed = checkbox_prop.get("id") in changed
        status_changed = (status_prop or {}).get("id") in changed
        if checkbox_changed and not status_changed:
            return checkbox
        return status

    @run_off_loop
    async def remote_states(self, since: datetime) -> Dict[str, bool]:
        """Page id -> done, for pages of the database edited since ``since``.

        A page whose done-ness is unknown (archived, trashed, or checkbox and status disagreeing) is left out. A
        failed query or schema fetch raises, so the caller never mistakes a
        failed read for "nothing changed".
        """
        moment = since if since.tzinfo else since.replace(tzinfo=timezone.utc)
        body: Dict[str, Any] = {
            "page_size": 100,
            "filter": {
                "timestamp": "last_edited_time",
                "last_edited_time": {
                    "on_or_after": moment.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
                },
            },
        }
        self._load_schema()  # raises when unreadable; cached for the pages below
        states: Dict[str, bool] = {}
        self.truncated = False
        for _ in range(REMOTE_STATES_MAX_PAGES):
            # Same query endpoint (and version) the notebook target uses: the SDK's
            # data_sources.query() does not work with databases created through
            # databases.create().
            response = httpx.post(
                f"https://api.notion.com/v1/databases/{self.database_id}/query",
                headers={
                    "Authorization": f"Bearer {self.access_token}",
                    "Notion-Version": NOTION_QUERY_VERSION,
                    "Content-Type": "application/json",
                },
                json=body,
                verify=self.verify_ssl,
                timeout=30.0,
            )
            response.raise_for_status()
            data = response.json()
            for page in data.get("results", []):
                done = self._page_done(page, unknown_when_disagreeing=True)
                if done is not None and page.get("id"):
                    states[page["id"]] = done
            if not data.get("has_more") or not data.get("next_cursor"):
                return states
            body["start_cursor"] = data["next_cursor"]
        self.truncated = True  # the cap was reached: the caller applies what was read
        return states

    async def check_duplicate(self, content_hash: str) -> Optional[str]:
        """
        Check if content with this hash already exists in Notion.

        For todos, we use the content hash to avoid duplicates.
        """
        # TODO: Implement duplicate checking using a hash property
        # For now, we'll let the sync manager handle this
        return None

    @run_off_loop
    async def update_item(self, external_id: str, item: SyncItem) -> SyncResult:
        """Update an existing todo in Notion."""
        try:
            if item.item_type != SyncItemType.TODO:
                return SyncResult(
                    status=SyncStatus.FAILED,
                    error_message=f"Update not supported for {item.item_type}",
                )

            todo_data = item.data
            todo_text = todo_data.get("text", "") or todo_data.get("todo_text", "")
            is_completed = todo_data.get("is_completed", False) or todo_data.get("completed", False)
            notebook_name = todo_data.get("notebook_name", "")
            page_number = todo_data.get("page_number")
            confidence = todo_data.get("confidence")
            date_extracted = todo_data.get("date_extracted")
            source_link = todo_data.get("source_link")

            # Read the page first: Notion's own status ("In progress", custom
            # options) is only touched when its done-ness differs from the todo's.
            page = self.client.pages.retrieve(page_id=external_id)
            if self._is_gone(page):
                return SyncResult(
                    status=SyncStatus.FAILED,
                    error_message="Can't edit block that is archived: the Notion page is archived or in trash",
                )

            properties = {
                "Task": {"title": [{"text": {"content": todo_text[:2000]}}]},
                "Completed": {"checkbox": is_completed},
                "Notebook": {"rich_text": [{"text": {"content": notebook_name[:2000]}}]},
                "Synced At": {"date": {"start": datetime.utcnow().isoformat()}},
            }

            workflow_value = None
            status_name, _ = self._status_property(page)
            if status_name is not None and self._status_done(page) != is_completed:
                value = self._status_value_for(status_name, is_completed)
                if value is not None:
                    properties[status_name] = value
                    workflow_value = next(iter(value.values()))["name"]

            if page_number is not None:
                properties["Page"] = {"number": page_number}

            if confidence is not None:
                properties["Confidence"] = {"number": confidence}

            if date_extracted:
                properties["Date Written"] = {"date": {"start": date_extracted}}

            if source_link:
                properties["Link to Source"] = {"url": source_link}

            self.client.pages.update(page_id=external_id, properties=properties)

            self.logger.info(f"Updated todo page: {external_id}")
            return SyncResult(
                status=SyncStatus.SUCCESS,
                target_id=external_id,
                metadata={
                    "action": "updated",
                    "workflow": workflow_value,
                    "completed": is_completed,
                    "use_status_property": self.use_status_property,
                },
            )

        except Exception as e:
            if getattr(e, "status", None) == 400:
                # A validation error may mean the property options changed: read the schema again.
                self._schema = None
                _schema_cache_evict(_schema_cache_key(self.database_id, self.access_token))
            self.logger.error(f"Error updating todo: {e}")
            return SyncResult(status=SyncStatus.FAILED, error_message=str(e))

    @run_off_loop
    async def delete_item(self, external_id: str) -> SyncResult:
        """Delete (archive) a todo from Notion."""
        try:
            # Notion doesn't really support deletion, but we can archive
            self.client.pages.update(page_id=external_id, archived=True)
            return SyncResult(
                status=SyncStatus.SUCCESS,
                metadata={
                    "action": "archived",
                    "note": "Notion pages archived, not deleted",
                },
            )
        except Exception as e:
            return SyncResult(status=SyncStatus.FAILED, error_message=str(e))

    @run_off_loop
    async def validate_connection(self) -> bool:
        """
        Validate connection to Notion todos database.

        Returns:
            True if connection is valid, False otherwise
        """
        try:
            # Test connection by querying the database
            self.client.databases.retrieve(database_id=self.database_id)
            return True
        except Exception as e:
            self.logger.error(f"Failed to validate Notion todos connection: {e}")
            return False

    def get_target_info(self) -> Dict[str, Any]:
        """Get information about this Notion todos target."""
        try:
            # Test connection by querying the database
            response = self.client.databases.retrieve(database_id=self.database_id)

            return {
                "target_name": self.target_name,
                "connected": True,
                "database_id": self.database_id,
                "database_title": response.get("title", [{}])[0]
                .get("text", {})
                .get("content", "Unknown"),
                "capabilities": {
                    "todos": True,
                },
            }
        except Exception as e:
            return {
                "target_name": self.target_name,
                "connected": False,
                "error": str(e),
            }
