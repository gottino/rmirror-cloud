"""
Unit tests for cloud_sync module.
"""

from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
import pytest

from app.sync.cloud_sync import (
    AuthenticationRequiredError,
    CloudSync,
    CloudSyncError,
    QuotaExceededError,
    RateLimitError,
)


class TestExceptions:
    """Test exception classes."""

    def test_cloud_sync_error(self):
        """Test CloudSyncError exception."""
        error = CloudSyncError("Test error message")
        assert str(error) == "Test error message"

    def test_rate_limit_error_with_retry_after(self):
        """Test RateLimitError with retry_after."""
        error = RateLimitError("Rate limited", retry_after=30)
        assert str(error) == "Rate limited"
        assert error.retry_after == 30

    def test_rate_limit_error_default_retry_after(self):
        """Test RateLimitError uses default retry_after of 10."""
        error = RateLimitError("Rate limited")
        assert error.retry_after == 10

    def test_quota_exceeded_error_with_status(self):
        """Test QuotaExceededError with quota status."""
        quota_status = {"used": 30, "limit": 30, "reset_at": "2024-02-01"}
        error = QuotaExceededError("Quota exceeded", quota_status=quota_status)
        assert str(error) == "Quota exceeded"
        assert error.quota_status == quota_status

    def test_quota_exceeded_error_no_status(self):
        """Test QuotaExceededError without quota status."""
        error = QuotaExceededError("Quota exceeded")
        assert error.quota_status is None


class TestCloudSyncInit:
    """Test CloudSync initialization."""

    def test_init_creates_instance(self, test_config):
        """Test CloudSync initializes with config."""
        sync = CloudSync(test_config)
        assert sync.config == test_config
        assert sync.client is None
        assert sync.authenticated is False
        assert sync.user_email is None
        assert sync.user_id is None


class TestAuthentication:
    """Test authentication methods."""

    @pytest.mark.asyncio
    async def test_authenticate_with_valid_token(self, test_config_with_token):
        """Test authentication with a valid existing token."""
        sync = CloudSync(test_config_with_token)

        # Mock the HTTP client response for token validation
        mock_response = MagicMock()
        mock_response.status_code = 200
        mock_response.raise_for_status = MagicMock()

        with patch.object(httpx.AsyncClient, "get", new_callable=AsyncMock) as mock_get:
            mock_get.return_value = mock_response

            result = await sync.authenticate()

            assert result is True
            assert sync.authenticated is True

        await sync.close()

    @pytest.mark.asyncio
    async def test_authenticate_401_expired_token_clerk_auth(self, test_config_with_token):
        """Test authentication failure with expired token using Clerk auth."""
        sync = CloudSync(test_config_with_token)

        # Mock 401 response for expired token
        mock_response = MagicMock(spec=httpx.Response)
        mock_response.status_code = 401
        mock_response.raise_for_status.side_effect = httpx.HTTPStatusError(
            "401 Unauthorized",
            request=MagicMock(),
            response=mock_response
        )

        with patch.object(httpx.AsyncClient, "get", new_callable=AsyncMock) as mock_get:
            mock_get.return_value = mock_response

            with pytest.raises(CloudSyncError, match="token expired"):
                await sync.authenticate()

        await sync.close()

    @pytest.mark.asyncio
    async def test_authenticate_without_token_requires_sign_in(self, test_config, mock_keychain):
        """No stored sign-in: the only way in is the browser sign-in (no password fallback)."""
        sync = CloudSync(test_config)

        with patch.object(httpx.AsyncClient, "post", new_callable=AsyncMock) as mock_post:
            with pytest.raises(AuthenticationRequiredError):
                await sync.authenticate()
            mock_post.assert_not_called()

        await sync.close()

    @pytest.mark.asyncio
    async def test_rejected_token_marks_sign_in_rejected(self, test_config_with_token):
        sync = CloudSync(test_config_with_token)
        mock_response = MagicMock(spec=httpx.Response)
        mock_response.status_code = 401
        mock_response.raise_for_status.side_effect = httpx.HTTPStatusError(
            "401 Unauthorized", request=MagicMock(), response=mock_response
        )
        with patch.object(httpx.AsyncClient, "get", new_callable=AsyncMock) as mock_get:
            mock_get.return_value = mock_response
            with pytest.raises(AuthenticationRequiredError):
                await sync.authenticate()
        assert sync.sign_in_rejected is True
        sync.logout()
        assert sync.sign_in_rejected is False
        await sync.close()


class TestUploadFile:
    """Test file upload methods."""

    @pytest.mark.asyncio
    async def test_upload_file_401_re_authenticates(self, test_config_with_token, temp_remarkable_dir):
        """Test upload retries authentication on 401."""
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)

        # Get a test .rm file
        rm_file = list((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))[0]

        call_count = 0

        async def mock_post(*args, **kwargs):
            nonlocal call_count
            call_count += 1
            if call_count == 1:
                # First call fails with 401
                response = MagicMock(spec=httpx.Response)
                response.status_code = 401
                response.text = "Unauthorized"
                raise httpx.HTTPStatusError("401", request=MagicMock(), response=response)
            else:
                # Second call succeeds
                response = MagicMock()
                response.status_code = 200
                response.raise_for_status = MagicMock()
                response.json.return_value = {"success": True, "extracted_text": "Test OCR"}
                return response

        async def mock_re_auth():
            sync.authenticated = True
            test_config_with_token.api._token = "new-token"
            return True

        with patch.object(sync.client, "post", new=mock_post):
            with patch.object(sync, "authenticate", new=mock_re_auth):
                result = await sync.upload_file(rm_file, "test-notebook-uuid-1234", "rm")

                assert result["success"] is True
                assert call_count == 2  # First failed, second succeeded

        await sync.close()

    @pytest.mark.asyncio
    async def test_upload_file_402_quota_exceeded(self, test_config_with_token, temp_remarkable_dir):
        """Test upload raises QuotaExceededError on 402."""
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)

        rm_file = list((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))[0]

        # Mock 402 response
        mock_response = MagicMock(spec=httpx.Response)
        mock_response.status_code = 402
        mock_response.text = '{"error": "quota_exceeded", "quota": {"used": 30, "limit": 30, "reset_at": "2024-02-01"}}'
        mock_response.json.return_value = {
            "error": "quota_exceeded",
            "quota": {"used": 30, "limit": 30, "reset_at": "2024-02-01"}
        }

        async def mock_post(*args, **kwargs):
            raise httpx.HTTPStatusError("402", request=MagicMock(), response=mock_response)

        with patch.object(sync.client, "post", new=mock_post):
            with pytest.raises(QuotaExceededError) as exc_info:
                await sync.upload_file(rm_file, "test-notebook-uuid-1234", "rm")

            assert exc_info.value.quota_status == {"used": 30, "limit": 30, "reset_at": "2024-02-01"}

        await sync.close()

    @pytest.mark.asyncio
    async def test_upload_file_429_rate_limited(self, test_config_with_token, temp_remarkable_dir):
        """Test upload raises RateLimitError on 429."""
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)

        rm_file = list((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))[0]

        # Mock 429 response
        mock_response = MagicMock(spec=httpx.Response)
        mock_response.status_code = 429
        mock_response.text = "Rate limit exceeded"
        mock_response.headers = {"Retry-After": "60"}

        async def mock_post(*args, **kwargs):
            raise httpx.HTTPStatusError("429", request=MagicMock(), response=mock_response)

        with patch.object(sync.client, "post", new=mock_post):
            with pytest.raises(RateLimitError) as exc_info:
                await sync.upload_file(rm_file, "test-notebook-uuid-1234", "rm")

            assert exc_info.value.retry_after == 60

        await sync.close()

    @pytest.mark.asyncio
    async def test_upload_file_timeout(self, test_config_with_token, temp_remarkable_dir):
        """Test upload raises CloudSyncError on timeout."""
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)

        rm_file = list((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))[0]

        async def mock_post(*args, **kwargs):
            raise httpx.TimeoutException("Connection timed out")

        with patch.object(sync.client, "post", new=mock_post):
            with pytest.raises(CloudSyncError, match="timeout"):
                await sync.upload_file(rm_file, "test-notebook-uuid-1234", "rm")

        await sync.close()

    @pytest.mark.asyncio
    async def test_upload_file_not_found(self, test_config_with_token):
        """Test upload raises CloudSyncError for missing file."""
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)

        fake_path = Path("/nonexistent/file.rm")

        with pytest.raises(CloudSyncError, match="File not found"):
            await sync.upload_file(fake_path, "test-uuid", "rm")

        await sync.close()

    @pytest.mark.asyncio
    async def test_upload_skips_unknown_file_type(self, test_config_with_token, tmp_path):
        """Test upload skips unknown file types gracefully."""
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)

        # Create a fake file
        fake_file = tmp_path / "test.unknown"
        fake_file.write_text("test content")

        result = await sync.upload_file(fake_file, "test-uuid", "unknown")

        assert result["success"] is True
        assert result.get("skipped") is True

        await sync.close()


class TestFormatQuotaDisplay:
    """Test quota display formatting."""

    def test_format_quota_display_active(self, test_config):
        """Test formatting active quota status."""
        sync = CloudSync(test_config)
        quota_data = {
            "used": 10,
            "limit": 30,
            "percentage_used": 33.33,
            "reset_at": "2024-02-01",
            "is_exhausted": False,
            "is_near_limit": False,
        }

        result = sync.format_quota_display(quota_data)

        assert "ACTIVE" in result
        assert "10/30" in result
        assert "33%" in result
        assert "20" in result  # Remaining

    def test_format_quota_display_near_limit(self, test_config):
        """Test formatting near-limit quota status."""
        sync = CloudSync(test_config)
        quota_data = {
            "used": 27,
            "limit": 30,
            "percentage_used": 90.0,
            "reset_at": "2024-02-01",
            "is_exhausted": False,
            "is_near_limit": True,
        }

        result = sync.format_quota_display(quota_data)

        assert "APPROACHING LIMIT" in result
        assert "27/30" in result

    def test_format_quota_display_exhausted(self, test_config):
        """Test formatting exhausted quota status."""
        sync = CloudSync(test_config)
        quota_data = {
            "used": 30,
            "limit": 30,
            "percentage_used": 100.0,
            "reset_at": "2024-02-01",
            "is_exhausted": True,
            "is_near_limit": True,
        }

        result = sync.format_quota_display(quota_data)

        assert "QUOTA EXCEEDED" in result
        assert "30/30" in result
        assert "0" in result  # Remaining


class TestLogout:
    """Test logout functionality."""

    def test_logout_clears_state(self, test_config_with_token, mock_keychain):
        """Test logout clears authentication state."""
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.user_email = "test@example.com"
        sync.user_id = 123

        sync.logout()

        assert sync.authenticated is False
        assert sync.user_email is None
        assert sync.user_id is None
        assert test_config_with_token.api._token is None


class TestMetadataParsing:
    """Test metadata file parsing."""

    def test_parse_metadata_file(self, test_config, temp_remarkable_dir):
        """Test parsing .metadata file."""
        sync = CloudSync(test_config)
        metadata_path = temp_remarkable_dir / "test-notebook-uuid-1234.metadata"

        result = sync._parse_metadata_file(metadata_path)

        assert result["notebook_uuid"] == "test-notebook-uuid-1234"
        assert result["visible_name"] == "Test Notebook"
        assert result["document_type"] == "notebook"
        assert "last_modified" in result

    def test_parse_metadata_folder_type(self, test_config, tmp_path):
        """Test parsing folder type metadata."""
        sync = CloudSync(test_config)

        # Create a folder metadata file
        metadata = {
            "visibleName": "Test Folder",
            "type": "CollectionType",
            "parent": "",
        }
        import json
        metadata_path = tmp_path / "folder-uuid.metadata"
        with open(metadata_path, "w") as f:
            json.dump(metadata, f)

        result = sync._parse_metadata_file(metadata_path)

        assert result["document_type"] == "folder"
        assert result["visible_name"] == "Test Folder"


class TestUploadErrorClassification:
    """upload_file marks errors so the sync queue can tell retryable ones apart."""

    async def _upload_with_error(self, config, rm_file, error):
        sync = CloudSync(config)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)

        async def mock_post(*args, **kwargs):
            raise error

        try:
            with patch.object(sync.client, "post", new=mock_post):
                await sync.upload_file(rm_file, "test-notebook-uuid-1234", "rm")
        finally:
            await sync.close()

    @staticmethod
    def _status_error(code):
        response = MagicMock(spec=httpx.Response)
        response.status_code = code
        response.text = "error"
        return httpx.HTTPStatusError(str(code), request=MagicMock(), response=response)

    @pytest.mark.parametrize("code,transient", [(500, True), (503, True), (400, False), (413, False)])
    async def test_http_errors(self, test_config_with_token, temp_remarkable_dir, code, transient):
        rm_file = next((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))
        with pytest.raises(CloudSyncError) as exc_info:
            await self._upload_with_error(test_config_with_token, rm_file, self._status_error(code))
        assert exc_info.value.status_code == code
        assert exc_info.value.transient is transient

    @pytest.mark.parametrize(
        "error", [httpx.ConnectError("refused"), httpx.ReadTimeout("slow"), httpx.RemoteProtocolError("eof")]
    )
    async def test_network_errors_are_transient(self, test_config_with_token, temp_remarkable_dir, error):
        rm_file = next((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))
        with pytest.raises(CloudSyncError) as exc_info:
            await self._upload_with_error(test_config_with_token, rm_file, error)
        assert exc_info.value.transient is True

    async def test_401_with_rejected_token_requires_sign_in(self, test_config_with_token, temp_remarkable_dir):
        rm_file = next((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)

        async def mock_post(*args, **kwargs):
            raise self._status_error(401)

        async def mock_get(*args, **kwargs):
            raise self._status_error(401)

        try:
            with patch.object(sync.client, "post", new=mock_post), patch.object(sync.client, "get", new=mock_get):
                with pytest.raises(AuthenticationRequiredError):
                    await sync.upload_file(rm_file, "test-notebook-uuid-1234", "rm")
        finally:
            await sync.close()
        assert sync.authenticated is False

    async def test_authentication_required_is_a_cloud_sync_error(self):
        assert issubclass(AuthenticationRequiredError, CloudSyncError)


class TestUploadReauthBound:
    async def test_second_401_after_reauth_requires_sign_in(self, test_config_with_token, temp_remarkable_dir):
        rm_file = next((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)
        posts = 0
        reauths = 0

        async def mock_post(*args, **kwargs):
            nonlocal posts
            posts += 1
            response = MagicMock(spec=httpx.Response)
            response.status_code = 401
            response.text = "Unauthorized"
            raise httpx.HTTPStatusError("401", request=MagicMock(), response=response)

        async def mock_re_auth():
            nonlocal reauths
            reauths += 1
            sync.authenticated = True
            return True

        try:
            with patch.object(sync.client, "post", new=mock_post), patch.object(sync, "authenticate", new=mock_re_auth):
                with pytest.raises(AuthenticationRequiredError):
                    await sync.upload_file(rm_file, "test-notebook-uuid-1234", "rm")
        finally:
            await sync.close()
        assert posts == 2
        assert reauths == 1
        assert sync.authenticated is False


class TestNoNoteContentInLogs:
    """OCR text is the user's note content: it must never reach the log files."""

    async def test_ocr_text_is_not_logged(self, test_config_with_token, temp_remarkable_dir, caplog):
        secret_text = "Private handwritten note about something personal"
        sync = CloudSync(test_config_with_token)
        sync.authenticated = True
        sync.client = httpx.AsyncClient(timeout=30.0)
        rm_file = next((temp_remarkable_dir / "test-notebook-uuid-1234").glob("*.rm"))

        async def mock_post(*args, **kwargs):
            response = MagicMock()
            response.status_code = 200
            response.raise_for_status = MagicMock()
            response.json.return_value = {"success": True, "extracted_text": secret_text}
            return response

        caplog.set_level("DEBUG")
        try:
            with patch.object(sync.client, "post", new=mock_post):
                result = await sync.upload_file(rm_file, "test-notebook-uuid-1234", "rm")
        finally:
            await sync.close()

        assert result["extracted_text"] == secret_text
        assert "Private handwritten" not in caplog.text
        assert f"{len(secret_text)} chars" in caplog.text


class TestPageReads:
    """get_notebook_pages / get_page_pdf against a mock transport."""

    @staticmethod
    def _sync(test_config_with_token, handler):
        sync = CloudSync(test_config_with_token)
        sync.client = httpx.AsyncClient(transport=httpx.MockTransport(handler))
        sync.authenticated = True
        return sync

    @pytest.mark.asyncio
    async def test_notebook_pages_maps_backend_names(self, test_config_with_token):
        seen = {}

        def handler(request):
            seen["path"] = request.url.path
            seen["query"] = dict(request.url.params)
            return httpx.Response(200, json={
                "items": [{"id": 12, "notebook_id": 3, "page_number": 1, "ocr_status": "completed",
                           "ocr_text": "Hi", "page_uuid": "u", "pdf_s3_key": "k"}],
                "total": 84, "offset": 10, "limit": 20, "has_more": True,
            })

        sync = self._sync(test_config_with_token, handler)
        data = await sync.get_notebook_pages("nb-1", 10, 20, "desc")
        assert data == {
            "pages": [{"id": 12, "page_number": 1, "ocr_status": "completed", "ocr_text": "Hi"}],
            "total": 84, "has_more": True,
        }
        assert seen["path"].endswith("/sync/notebooks/nb-1/pages")
        assert seen["query"] == {"offset": "10", "limit": "20", "order": "desc"}

    @pytest.mark.asyncio
    async def test_notebook_pages_404_is_none(self, test_config_with_token):
        sync = self._sync(test_config_with_token, lambda r: httpx.Response(404, json={}))
        assert await sync.get_notebook_pages("nope") is None

    @pytest.mark.asyncio
    async def test_notebook_pages_server_error_raises(self, test_config_with_token):
        sync = self._sync(test_config_with_token, lambda r: httpx.Response(500, json={}))
        with pytest.raises(CloudSyncError):
            await sync.get_notebook_pages("nb-1")

    @pytest.mark.asyncio
    async def test_notebook_pages_malformed_raises(self, test_config_with_token):
        sync = self._sync(test_config_with_token, lambda r: httpx.Response(200, json={"nope": 1}))
        with pytest.raises(CloudSyncError):
            await sync.get_notebook_pages("nb-1")

    @pytest.mark.asyncio
    async def test_pdf_bytes(self, test_config_with_token):
        sync = self._sync(test_config_with_token, lambda r: httpx.Response(
            200, content=b"%PDF-1.4", headers={"content-type": "application/pdf"}))
        assert await sync.get_page_pdf(12) == b"%PDF-1.4"

    @pytest.mark.asyncio
    @pytest.mark.parametrize("status", [403, 404])
    async def test_pdf_403_and_404_are_none(self, test_config_with_token, status):
        sync = self._sync(test_config_with_token, lambda r: httpx.Response(status, json={}))
        assert await sync.get_page_pdf(12) is None

    @pytest.mark.asyncio
    @pytest.mark.parametrize("status", [204, 304])
    async def test_pdf_any_status_but_200_is_an_error(self, test_config_with_token, status):
        sync = self._sync(test_config_with_token, lambda r: httpx.Response(status))
        with pytest.raises(CloudSyncError):
            await sync.get_page_pdf(12)

    @pytest.mark.asyncio
    async def test_pdf_server_error_raises(self, test_config_with_token):
        sync = self._sync(test_config_with_token, lambda r: httpx.Response(503, json={}))
        with pytest.raises(CloudSyncError):
            await sync.get_page_pdf(12)
