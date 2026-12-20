"""Unit tests for NotionTodosSyncTarget.

Tests cover:
- Constructor with use_status_property flag
- Syncing todos with adaptive Status/Workflow properties
- Update operations
- Validation and error handling
"""

import time

import httpx
import pytest
from datetime import datetime
from unittest.mock import MagicMock, patch

from app.core.sync_engine import SyncItem, SyncResult
from app.models.sync_record import SyncItemType, SyncStatus


class TestNotionTodosSyncTargetInit:
    """Tests for NotionTodosSyncTarget constructor."""

    def test_init_with_use_status_property_true(self):
        """Verify use_status_property=True is stored correctly."""
        with patch("app.integrations.notion_todos_sync.NotionClient"):
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                    use_status_property=True,
                )

                assert target.use_status_property is True
                assert target.database_id == "db-123"
                assert target.target_name == "notion-todos"

    def test_init_with_use_status_property_false(self):
        """Verify use_status_property defaults to False."""
        with patch("app.integrations.notion_todos_sync.NotionClient"):
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                    # use_status_property not specified, should default to False
                )

                assert target.use_status_property is False

    def test_init_with_ssl_verification_disabled(self):
        """Verify SSL verification can be disabled."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion:
            with patch("app.integrations.notion_todos_sync.httpx.Client") as mock_http:
                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                    verify_ssl=False,
                )

                # When verify_ssl=False, httpx.Client should be called with verify=False
                mock_http.assert_called_once_with(verify=False)


class TestNotionTodosSyncTargetSyncTodo:
    """Tests for syncing todos with adaptive properties."""

    @pytest.mark.asyncio
    async def test_sync_todo_uses_workflow_when_use_status_false(self, sample_todo_sync_item):
        """Verify Workflow (select) property is used when use_status_property=False."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.create.return_value = {"id": "todo-page-123"}
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                    use_status_property=False,  # Use Workflow
                )

                result = await target.sync_item(sample_todo_sync_item)

                assert result.status == SyncStatus.SUCCESS
                assert result.target_id == "todo-page-123"

                # Verify Workflow property was used
                call_args = mock_client.pages.create.call_args
                properties = call_args.kwargs["properties"]

                assert "Workflow" in properties
                assert properties["Workflow"] == {"select": {"name": "Not started"}}
                assert "Status" not in properties

    @pytest.mark.asyncio
    async def test_sync_todo_uses_status_when_use_status_true(self, sample_todo_sync_item):
        """Verify Status (status type) property is used when use_status_property=True."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.create.return_value = {"id": "todo-page-456"}
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                    use_status_property=True,  # Use Status
                )

                result = await target.sync_item(sample_todo_sync_item)

                assert result.status == SyncStatus.SUCCESS

                # Verify Status property was used
                call_args = mock_client.pages.create.call_args
                properties = call_args.kwargs["properties"]

                assert "Status" in properties
                assert properties["Status"] == {"status": {"name": "Not started"}}
                assert "Workflow" not in properties

    @pytest.mark.asyncio
    async def test_sync_todo_includes_completed_checkbox(self, sample_todo_sync_item):
        """Verify Completed checkbox property is always included."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.create.return_value = {"id": "todo-page-789"}
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                await target.sync_item(sample_todo_sync_item)

                call_args = mock_client.pages.create.call_args
                properties = call_args.kwargs["properties"]

                assert "Completed" in properties
                assert properties["Completed"] == {"checkbox": False}

    @pytest.mark.asyncio
    async def test_sync_todo_includes_tags(self, sample_todo_sync_item):
        """Verify remarkable tag is included in Tags property."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.create.return_value = {"id": "todo-page-abc"}
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                await target.sync_item(sample_todo_sync_item)

                call_args = mock_client.pages.create.call_args
                properties = call_args.kwargs["properties"]

                assert "Tags" in properties
                assert properties["Tags"] == {"multi_select": [{"name": "remarkable"}]}

    @pytest.mark.asyncio
    async def test_sync_todo_optional_fields(self):
        """Verify optional fields (Page, Confidence, Date Written, Link to Source) are included when present."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.create.return_value = {"id": "todo-page-opt"}
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                # Create item with all optional fields
                item = SyncItem(
                    item_type=SyncItemType.TODO,
                    item_id="todo-opt",
                    content_hash="hash-opt",
                    data={
                        "text": "Todo with all fields",
                        "is_completed": True,
                        "notebook_uuid": "nb-opt",
                        "notebook_name": "Optional Notebook",
                        "page_number": 5,
                        "confidence": 0.87,
                        "date_extracted": "2026-01-20T14:30:00",
                        "source_link": "https://example.com/source",
                    },
                    source_table="todos",
                    created_at=datetime.utcnow(),
                    updated_at=datetime.utcnow(),
                )

                await target.sync_item(item)

                call_args = mock_client.pages.create.call_args
                properties = call_args.kwargs["properties"]

                # Verify optional fields
                assert "Page" in properties
                assert properties["Page"] == {"number": 5}

                assert "Confidence" in properties
                assert properties["Confidence"] == {"number": 0.87}

                assert "Date Written" in properties
                assert properties["Date Written"] == {"date": {"start": "2026-01-20T14:30:00"}}

                assert "Link to Source" in properties
                assert properties["Link to Source"] == {"url": "https://example.com/source"}

                # Completed should be True
                assert properties["Completed"] == {"checkbox": True}

                # Workflow should show "Done" since completed
                assert properties["Workflow"] == {"select": {"name": "Done"}}

    @pytest.mark.asyncio
    async def test_sync_todo_skips_empty_text(self):
        """Verify todos with empty text are skipped."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                item = SyncItem(
                    item_type=SyncItemType.TODO,
                    item_id="empty-todo",
                    content_hash="hash-empty",
                    data={
                        "text": "   ",  # Empty/whitespace only
                        "notebook_uuid": "nb-123",
                        "notebook_name": "Test",
                    },
                    source_table="todos",
                    created_at=datetime.utcnow(),
                    updated_at=datetime.utcnow(),
                )

                result = await target.sync_item(item)

                assert result.status == SyncStatus.SKIPPED
                assert "Empty todo text" in result.metadata.get("reason", "")
                mock_client.pages.create.assert_not_called()

    @pytest.mark.asyncio
    async def test_sync_todo_truncates_long_text(self):
        """Verify todo text is truncated to 2000 chars (Notion limit)."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.create.return_value = {"id": "todo-long"}
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                long_text = "A" * 3000  # Exceeds 2000 char limit

                item = SyncItem(
                    item_type=SyncItemType.TODO,
                    item_id="long-todo",
                    content_hash="hash-long",
                    data={
                        "text": long_text,
                        "notebook_uuid": "nb-123",
                        "notebook_name": "Test",
                    },
                    source_table="todos",
                    created_at=datetime.utcnow(),
                    updated_at=datetime.utcnow(),
                )

                await target.sync_item(item)

                call_args = mock_client.pages.create.call_args
                properties = call_args.kwargs["properties"]

                # Task title should be truncated
                task_content = properties["Task"]["title"][0]["text"]["content"]
                assert len(task_content) == 2000

    @pytest.mark.asyncio
    async def test_sync_todo_skips_non_todo_items(self, sample_notebook_sync_item):
        """Verify non-TODO items are skipped."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                result = await target.sync_item(sample_notebook_sync_item)

                assert result.status == SyncStatus.SKIPPED
                assert "only syncs todos" in result.metadata.get("reason", "")


class TestNotionTodosSyncTargetUpdateTodo:
    """Tests for updating existing todos."""

    @pytest.mark.asyncio
    async def test_update_todo_error_handling(self, sample_todo_sync_item):
        """Test error handling during todo update."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.retrieve.return_value = {"id": "nonexistent-todo", "properties": {}}
                mock_client.pages.update.side_effect = Exception("API Error: Page not found")
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                result = await target.update_item("nonexistent-todo", sample_todo_sync_item)

                assert result.status == SyncStatus.FAILED
                assert "API Error" in result.error_message

    @pytest.mark.asyncio
    async def test_update_todo_rejects_non_todo_items(self, sample_notebook_sync_item):
        """Verify update rejects non-TODO items."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                result = await target.update_item("page-123", sample_notebook_sync_item)

                assert result.status == SyncStatus.FAILED
                assert "not supported" in result.error_message


class TestNotionTodosSyncTargetValidation:
    """Tests for connection validation."""

    @pytest.mark.asyncio
    async def test_validate_connection_success(self):
        """Test successful connection validation."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.databases.retrieve.return_value = {"id": "db-123"}
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                result = await target.validate_connection()

                assert result is True
                mock_client.databases.retrieve.assert_called_once_with(database_id="db-123")

    @pytest.mark.asyncio
    async def test_validate_connection_failure(self):
        """Test failed connection validation."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.databases.retrieve.side_effect = Exception("Database not found")
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="invalid-db",
                )

                result = await target.validate_connection()

                assert result is False


class TestNotionTodosSyncTargetDeleteItem:
    """Tests for deleting/archiving todos."""

    @pytest.mark.asyncio
    async def test_delete_item_archives_page(self):
        """Verify delete_item archives the Notion page."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.update.return_value = {"id": "todo-to-delete", "archived": True}
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                result = await target.delete_item("todo-to-delete")

                assert result.status == SyncStatus.SUCCESS
                assert result.metadata.get("action") == "archived"

                mock_client.pages.update.assert_called_once_with(
                    page_id="todo-to-delete",
                    archived=True,
                )

    @pytest.mark.asyncio
    async def test_delete_item_handles_error(self):
        """Test error handling during deletion."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.pages.update.side_effect = Exception("Cannot archive page")
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                result = await target.delete_item("problem-todo")

                assert result.status == SyncStatus.FAILED
                assert "Cannot archive" in result.error_message


class TestNotionTodosSyncTargetGetInfo:
    """Tests for get_target_info method."""

    def test_get_target_info_connected(self):
        """Test get_target_info when connected."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.databases.retrieve.return_value = {
                    "id": "db-123",
                    "title": [{"text": {"content": "My Todos"}}],
                }
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                info = target.get_target_info()

                assert info["connected"] is True
                assert info["target_name"] == "notion-todos"
                assert info["database_id"] == "db-123"
                assert info["database_title"] == "My Todos"
                assert info["capabilities"]["todos"] is True

    def test_get_target_info_disconnected(self):
        """Test get_target_info when disconnected."""
        with patch("app.integrations.notion_todos_sync.NotionClient") as mock_notion_class:
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                mock_client = MagicMock()
                mock_client.databases.retrieve.side_effect = Exception("Connection failed")
                mock_notion_class.return_value = mock_client

                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                target = NotionTodosSyncTarget(
                    access_token="test-token",
                    database_id="db-123",
                )

                info = target.get_target_info()

                assert info["connected"] is False
                assert "error" in info


# ---------------------------------------------------------------------------
# Notion keeps its own status ("In progress" survives) and read_completed
# ---------------------------------------------------------------------------

DEFAULT_GROUPS = {
    "To-do": ["Not started"],
    "In progress": ["In progress"],
    "Complete": ["Done"],
}


class FakeNotion:
    """Scripted Notion SDK client: one page, one data source schema."""

    def __init__(self, use_status=True, groups=None, workflow_options=None):
        self.use_status = use_status
        self.groups = DEFAULT_GROUPS if groups is None else groups
        self.workflow_options = (
            ["Not started", "In progress", "Done"] if workflow_options is None else workflow_options
        )
        self.client = MagicMock()
        self.client.databases.retrieve.side_effect = lambda **kw: {
            "id": kw["database_id"],
            "data_sources": [{"id": "ds-1"}],
        }
        self.client.data_sources.retrieve.side_effect = lambda **kw: self._schema()
        self.client.pages.update.return_value = {"id": "page-1"}
        self.page()

    def _schema(self):
        if self.use_status:
            options, groups = [], []
            for group, names in self.groups.items():
                for name in names:
                    options.append({"id": f"opt-{name}", "name": name})
                groups.append(
                    {"id": f"grp-{group}", "name": group, "option_ids": [f"opt-{n}" for n in names]}
                )
            return {"properties": {"Status": {"type": "status", "status": {"options": options, "groups": groups}}}}
        return {
            "properties": {
                "Workflow": {
                    "type": "select",
                    "select": {"options": [{"name": n} for n in self.workflow_options]},
                }
            }
        }

    def page(self, status=None, completed=False, ids=None, in_trash=False, archived=False, has_status=True):
        ids = ids or {}
        props = {"Completed": {"id": ids.get("Completed", "cb"), "type": "checkbox", "checkbox": completed}}
        if has_status:
            if self.use_status:
                props["Status"] = {
                    "id": ids.get("Status", "st"),
                    "type": "status",
                    "status": {"name": status} if status else None,
                }
            else:
                props["Workflow"] = {
                    "id": ids.get("Workflow", "wf"),
                    "type": "select",
                    "select": {"name": status} if status else None,
                }
        self.client.pages.retrieve.side_effect = None
        self.client.pages.retrieve.return_value = {
            "id": "page-1",
            "archived": archived,
            "in_trash": in_trash,
            "properties": props,
        }


def notion_error(status_code, code):
    """The error the real SDK raises for an API failure."""
    from notion_client.errors import APIResponseError

    response = httpx.Response(status_code, request=httpx.Request("GET", "https://api.notion.com/v1/pages/page-1"))
    return APIResponseError(response, f"notion said {code}", code)


def make_target(fake):
    with patch("app.integrations.notion_todos_sync.NotionClient", return_value=fake.client):
        with patch("app.integrations.notion_todos_sync.httpx.Client"):
            from app.integrations.notion_todos_sync import NotionTodosSyncTarget

            return NotionTodosSyncTarget(
                access_token="test-token",
                database_id="db-123",
                use_status_property=fake.use_status,
            )


def todo_item(completed=False, text="Buy groceries"):
    return SyncItem(
        item_type=SyncItemType.TODO,
        item_id="todo-1",
        content_hash="h",
        data={"text": text, "is_completed": completed, "notebook_name": "Shopping"},
        source_table="todos",
        created_at=datetime.utcnow(),
        updated_at=datetime.utcnow(),
    )


def sent_properties(fake):
    return fake.client.pages.update.call_args.kwargs["properties"]


@pytest.mark.parametrize(
    "use_status,prop,wrap",
    [
        (True, "Status", lambda n: {"status": {"name": n}}),
        (False, "Workflow", lambda n: {"select": {"name": n}}),
    ],
    ids=["status", "workflow"],
)
class TestNotionTodosKeepsOwnStatus:
    @pytest.mark.asyncio
    async def test_update_of_open_todo_leaves_in_progress_alone(self, use_status, prop, wrap):
        fake = FakeNotion(use_status=use_status)
        fake.page(status="In progress", completed=False)
        result = await make_target(fake).update_item("page-1", todo_item(completed=False, text="new text"))
        assert result.status == SyncStatus.SUCCESS
        sent = sent_properties(fake)
        assert prop not in sent
        assert sent["Completed"] == {"checkbox": False}
        assert sent["Task"]["title"][0]["text"]["content"] == "new text"

    @pytest.mark.asyncio
    async def test_completing_sets_status_done(self, use_status, prop, wrap):
        fake = FakeNotion(use_status=use_status)
        fake.page(status="In progress", completed=False)
        await make_target(fake).update_item("page-1", todo_item(completed=True))
        assert sent_properties(fake)[prop] == wrap("Done")
        assert sent_properties(fake)["Completed"] == {"checkbox": True}

    @pytest.mark.asyncio
    async def test_reopening_sets_status_not_started(self, use_status, prop, wrap):
        fake = FakeNotion(use_status=use_status)
        fake.page(status="Done", completed=True)
        await make_target(fake).update_item("page-1", todo_item(completed=False))
        assert sent_properties(fake)[prop] == wrap("Not started")

    @pytest.mark.asyncio
    async def test_already_done_page_is_not_rewritten(self, use_status, prop, wrap):
        fake = FakeNotion(use_status=use_status)
        fake.page(status="Done", completed=True)
        await make_target(fake).update_item("page-1", todo_item(completed=True))
        assert prop not in sent_properties(fake)


class TestNotionTodosStatusSchema:
    @pytest.mark.asyncio
    async def test_custom_status_in_complete_group_counts_as_done(self):
        fake = FakeNotion(groups={"Complete": ["Shipped"], "In progress": ["Doing"], "To-do": ["Backlog"]})
        fake.page(status="Shipped", completed=False)
        target = make_target(fake)
        assert await target.read_completed("page-1") is True
        await target.update_item("page-1", todo_item(completed=True))
        assert "Status" not in sent_properties(fake)

    @pytest.mark.asyncio
    async def test_complete_group_without_done_uses_its_first_option(self):
        fake = FakeNotion(groups={"Complete": ["Shipped", "Dropped"], "In progress": ["Doing"], "To-do": ["Backlog"]})
        fake.page(status="Doing", completed=False)
        await make_target(fake).update_item("page-1", todo_item(completed=True))
        assert sent_properties(fake)["Status"] == {"status": {"name": "Shipped"}}

    @pytest.mark.asyncio
    async def test_done_is_preferred_within_complete_group(self):
        fake = FakeNotion(groups={"Complete": ["Shipped", "Done"], "To-do": ["Backlog"]})
        fake.page(status="Backlog", completed=False)
        await make_target(fake).update_item("page-1", todo_item(completed=True))
        assert sent_properties(fake)["Status"] == {"status": {"name": "Done"}}

    @pytest.mark.asyncio
    async def test_reopen_without_not_started_uses_first_todo_option(self):
        fake = FakeNotion(groups={"Complete": ["Shipped"], "In progress": ["Doing"], "To-do": ["Backlog", "Later"]})
        fake.page(status="Shipped", completed=True)
        await make_target(fake).update_item("page-1", todo_item(completed=False))
        assert sent_properties(fake)["Status"] == {"status": {"name": "Backlog"}}

    @pytest.mark.asyncio
    async def test_renamed_done_option_in_workflow_select_is_never_invented(self):
        fake = FakeNotion(use_status=False, workflow_options=["Not started", "Finished"])
        fake.page(status="Not started", completed=False)
        result = await make_target(fake).update_item("page-1", todo_item(completed=True))
        assert result.status == SyncStatus.SUCCESS
        assert "Workflow" not in sent_properties(fake)
        assert sent_properties(fake)["Completed"] == {"checkbox": True}

    @pytest.mark.asyncio
    async def test_empty_complete_group_never_sends_an_option(self):
        fake = FakeNotion(groups={"Complete": [], "To-do": ["Backlog"]})
        fake.page(status="Backlog", completed=False)
        await make_target(fake).update_item("page-1", todo_item(completed=True))
        assert "Status" not in sent_properties(fake)

    @pytest.mark.asyncio
    async def test_page_without_status_property_gets_only_the_checkbox(self):
        fake = FakeNotion()
        fake.page(completed=False, has_status=False)
        target = make_target(fake)
        await target.update_item("page-1", todo_item(completed=True))
        sent = sent_properties(fake)
        assert "Status" not in sent and "Workflow" not in sent
        assert sent["Completed"] == {"checkbox": True}
        fake.page(completed=True, has_status=False)
        assert await target.read_completed("page-1") is True

    @pytest.mark.asyncio
    async def test_schema_is_fetched_once_per_target(self):
        fake = FakeNotion()
        fake.page(status="In progress", completed=False)
        target = make_target(fake)
        await target.update_item("page-1", todo_item(completed=True))
        await target.update_item("page-1", todo_item(completed=True))
        await target.read_completed("page-1")
        assert fake.client.data_sources.retrieve.call_count == 1

    @pytest.mark.asyncio
    async def test_update_of_archived_page_fails_as_archived(self):
        fake = FakeNotion()
        fake.page(status="Done", completed=True, archived=True)
        result = await make_target(fake).update_item("page-1", todo_item(completed=False))
        assert result.status == SyncStatus.FAILED
        assert "archived" in result.error_message
        fake.client.pages.update.assert_not_called()


class TestNotionTodosReadCompleted:
    @pytest.mark.asyncio
    async def test_checkbox_decides_when_it_is_the_changed_property(self):
        fake = FakeNotion()
        fake.page(status="In progress", completed=True, ids={"Completed": "abc", "Status": "xyz"})
        assert await make_target(fake).read_completed("page-1", ["abc"]) is True

    @pytest.mark.asyncio
    async def test_status_decides_when_it_is_the_changed_property(self):
        fake = FakeNotion()
        fake.page(status="In progress", completed=True, ids={"Completed": "abc", "Status": "xyz"})
        assert await make_target(fake).read_completed("page-1", ["xyz"]) is False

    @pytest.mark.asyncio
    async def test_status_decides_when_both_or_neither_are_listed(self):
        fake = FakeNotion()
        fake.page(status="Done", completed=False, ids={"Completed": "abc", "Status": "xyz"})
        target = make_target(fake)
        assert await target.read_completed("page-1", ["abc", "xyz"]) is True
        assert await target.read_completed("page-1", []) is True
        assert await target.read_completed("page-1", None) is True
        assert await target.read_completed("page-1", ["other"]) is True

    @pytest.mark.asyncio
    async def test_agreeing_properties_return_that_value(self):
        fake = FakeNotion()
        fake.page(status="Done", completed=True)
        assert await make_target(fake).read_completed("page-1") is True
        fake.page(status="In progress", completed=False)
        assert await make_target(fake).read_completed("page-1") is False

    @pytest.mark.asyncio
    async def test_workflow_select_done_means_named_done(self):
        fake = FakeNotion(use_status=False)
        fake.page(status="Done", completed=False)
        assert await make_target(fake).read_completed("page-1") is True

    @pytest.mark.asyncio
    async def test_read_completed_of_trashed_page_is_none(self):
        fake = FakeNotion()
        fake.page(in_trash=True)
        assert await make_target(fake).read_completed("page-1") is None

    @pytest.mark.asyncio
    async def test_read_completed_of_archived_page_is_none(self):
        fake = FakeNotion()
        fake.page(archived=True)
        assert await make_target(fake).read_completed("page-1") is None

    @pytest.mark.asyncio
    async def test_read_completed_of_missing_page_is_none(self):
        fake = FakeNotion()
        fake.client.pages.retrieve.side_effect = notion_error(404, "object_not_found")
        assert await make_target(fake).read_completed("page-1") is None

    @pytest.mark.asyncio
    @pytest.mark.parametrize("failure", [notion_error(429, "rate_limited"), notion_error(503, "service_unavailable"), httpx.ConnectError("down"), RuntimeError("boom")])
    async def test_read_completed_lets_transient_failures_raise(self, failure):
        fake = FakeNotion()
        fake.client.pages.retrieve.side_effect = failure
        with pytest.raises(type(failure)):
            await make_target(fake).read_completed("page-1")


# ---------------------------------------------------------------------------
# Shared schema cache and remote_states (the hourly reconcile)
# ---------------------------------------------------------------------------


@pytest.fixture(autouse=True)
def _fresh_schema_cache():
    from app.integrations.notion_todos_sync import clear_schema_cache

    clear_schema_cache()
    yield
    clear_schema_cache()


class TestSchemaCache:
    @pytest.mark.asyncio
    async def test_two_targets_for_the_same_database_fetch_the_schema_once(self):
        fake = FakeNotion()
        fake.page(status="In progress", completed=False)
        await make_target(fake).read_completed("page-1")
        await make_target(fake).update_item("page-1", todo_item(completed=True))
        assert fake.client.data_sources.retrieve.call_count == 1

    @pytest.mark.asyncio
    async def test_another_token_or_database_does_not_share_the_entry(self):
        fake = FakeNotion()
        fake.page(status="In progress", completed=False)
        await make_target(fake).read_completed("page-1")
        with patch("app.integrations.notion_todos_sync.NotionClient", return_value=fake.client):
            with patch("app.integrations.notion_todos_sync.httpx.Client"):
                from app.integrations.notion_todos_sync import NotionTodosSyncTarget

                other = NotionTodosSyncTarget(access_token="other-token", database_id="db-123")
        await other.read_completed("page-1")
        assert fake.client.data_sources.retrieve.call_count == 2

    @pytest.mark.asyncio
    async def test_entries_expire(self):
        import app.integrations.notion_todos_sync as mod

        fake = FakeNotion()
        fake.page(status="In progress", completed=False)
        await make_target(fake).read_completed("page-1")
        with patch.object(mod.time, "monotonic", return_value=time.monotonic() + mod.SCHEMA_TTL_SECONDS + 1):
            await make_target(fake).read_completed("page-1")
        assert fake.client.data_sources.retrieve.call_count == 2

    def test_cache_is_bounded_and_never_holds_the_token(self):
        import app.integrations.notion_todos_sync as mod

        for n in range(mod.SCHEMA_CACHE_MAX + 10):
            mod._schema_cache_put((f"db-{n}", "hash"), {"complete": []})
        assert len(mod._SCHEMA_CACHE) == mod.SCHEMA_CACHE_MAX
        fake = FakeNotion()
        fake.page(status="In progress")
        make_target(fake)._load_schema()
        assert all("test-token" not in repr(key) for key in mod._SCHEMA_CACHE)


def _query_response(pages, has_more=False, next_cursor=None, status_code=200):
    response = MagicMock()
    response.status_code = status_code
    response.json.return_value = {"results": pages, "has_more": has_more, "next_cursor": next_cursor}
    if status_code >= 400:
        response.raise_for_status.side_effect = RuntimeError(f"HTTP {status_code}")
    return response


class TestRemoteStates:
    @staticmethod
    def _page(fake, page_id, status, completed=False, **kw):
        fake.page(status=status, completed=completed, **kw)
        page = dict(fake.client.pages.retrieve.return_value)
        page["id"] = page_id
        return page

    @pytest.mark.asyncio
    async def test_uses_the_done_rule_and_follows_the_cursor(self):
        fake = FakeNotion()
        p1 = self._page(fake, "p1", "In progress")
        p2 = self._page(fake, "p2", "Done", completed=True)
        p3 = self._page(fake, "p3", None, completed=True, has_status=False)
        with patch(
            "app.integrations.notion_todos_sync.httpx.post",
            side_effect=[_query_response([p1, p2], True, "next"), _query_response([p3])],
        ) as post:
            states = await make_target(fake).remote_states(datetime(2026, 12, 20, 10, 0, 0))
        assert states == {"p1": False, "p2": True, "p3": True}
        first, second = post.call_args_list
        assert first.args[0].endswith("/databases/db-123/query")
        assert first.kwargs["json"]["filter"] == {
            "timestamp": "last_edited_time",
            "last_edited_time": {"on_or_after": "2026-12-20T10:00:00Z"},
        }
        assert second.kwargs["json"]["start_cursor"] == "next"

    @pytest.mark.asyncio
    async def test_archived_pages_are_left_out(self):
        fake = FakeNotion()
        gone = self._page(fake, "gone", "Done", completed=True, in_trash=True)
        ok = self._page(fake, "ok", "Done", completed=True)
        with patch("app.integrations.notion_todos_sync.httpx.post", return_value=_query_response([gone, ok])):
            states = await make_target(fake).remote_states(datetime(2026, 12, 20, 10, 0, 0))
        assert states == {"ok": True}

    @pytest.mark.asyncio
    async def test_a_failed_query_raises(self):
        fake = FakeNotion()
        with patch("app.integrations.notion_todos_sync.httpx.post", return_value=_query_response([], status_code=429)):
            with pytest.raises(Exception):
                await make_target(fake).remote_states(datetime(2026, 12, 20, 10, 0, 0))

    @pytest.mark.asyncio
    async def test_a_page_whose_checkbox_and_status_disagree_is_left_out(self):
        fake = FakeNotion()
        disagree = self._page(fake, "d", "In progress", completed=True)
        agree = self._page(fake, "a", "Done", completed=True)
        with patch("app.integrations.notion_todos_sync.httpx.post", return_value=_query_response([disagree, agree])):
            states = await make_target(fake).remote_states(datetime(2026, 12, 20, 10, 0, 0))
        assert states == {"a": True}

    @pytest.mark.asyncio
    async def test_reaching_the_page_cap_returns_what_was_read_and_flags_it(self):
        import app.integrations.notion_todos_sync as mod

        fake = FakeNotion()
        page = self._page(fake, "p", "Done", completed=True)
        with patch.object(mod, "REMOTE_STATES_MAX_PAGES", 2), patch(
            "app.integrations.notion_todos_sync.httpx.post",
            return_value=_query_response([page], True, "more"),
        ):
            target = make_target(fake)
            states = await target.remote_states(datetime(2026, 12, 20, 10, 0, 0))
        assert states == {"p": True} and target.truncated is True


class TestValidationErrorEvictsSchema:
    @pytest.mark.asyncio
    async def test_a_400_from_update_evicts_the_cached_schema(self):
        fake = FakeNotion()
        fake.page(status="In progress", completed=False)
        target = make_target(fake)
        await target.update_item("page-1", todo_item(completed=True))
        assert fake.client.data_sources.retrieve.call_count == 1

        class Validation(Exception):
            status = 400

        fake.client.pages.update.side_effect = Validation("validation_error")
        result = await target.update_item("page-1", todo_item(completed=True))
        assert not result.success
        fake.client.pages.update.side_effect = None
        await make_target(fake).update_item("page-1", todo_item(completed=True))
        assert fake.client.data_sources.retrieve.call_count == 2
