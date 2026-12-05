"""
Cloud sync client for uploading reMarkable files to rMirror Cloud backend.
"""

import json
import logging
from datetime import datetime
from pathlib import Path
from typing import Optional
from urllib.parse import quote

import httpx

from app.config import Config

logger = logging.getLogger(__name__)


class CloudSyncError(Exception):
    """Cloud sync error.

    ``transient`` is True for failures worth retrying later (network errors,
    timeouts, 5xx responses). ``status_code`` is the HTTP status when there was one.
    """

    def __init__(self, message: str, *, status_code: int | None = None, transient: bool = False):
        super().__init__(message)
        self.status_code = status_code
        self.transient = transient


class AuthenticationRequiredError(CloudSyncError):
    """The stored token was rejected (or is missing); the user has to sign in again."""


class StoredPagesUnavailableError(CloudSyncError):
    """The backend has no ``GET /sync/stored-pages`` (an older backend answered 404 or 405)."""


class RateLimitError(Exception):
    """Rate limit exceeded error (429)."""

    def __init__(self, message: str, retry_after: Optional[int] = None):
        super().__init__(message)
        self.retry_after = retry_after or 10  # Default 10 seconds


class QuotaExceededError(Exception):
    """Quota exceeded error."""

    def __init__(self, message: str, quota_status: Optional[dict] = None):
        super().__init__(message)
        self.quota_status = quota_status


_MISSING_ROUTE_BODIES = {404: {"detail": "Not Found"}, 405: {"detail": "Method Not Allowed"}}


def _is_missing_route(response: httpx.Response) -> bool:
    """True if a 404/405 is FastAPI's own answer for a route that does not exist."""
    try:
        return response.json() == _MISSING_ROUTE_BODIES.get(response.status_code)
    except ValueError:
        return False


class CloudSync:
    """Client for syncing files to rMirror Cloud backend."""

    def __init__(self, config: Config):
        """Initialize cloud sync client."""
        self.config = config
        self.client: Optional[httpx.AsyncClient] = None
        self.authenticated = False
        self.user_email: Optional[str] = None
        self.user_id: Optional[int] = None
        # True after the backend rejected the stored sign-in (401), until the next
        # successful sign-in; False after the user signed out themselves.
        self.sign_in_rejected = False

    @property
    def _verify_ssl(self) -> bool:
        """Get SSL verification setting based on dev mode.

        Returns True (verify SSL) by default for production builds.
        Returns False only if RMIRROR_DEV_MODE=true for development/corporate proxy testing.
        """
        return not self.config.dev.dev_mode

    def ensure_client(self) -> httpx.AsyncClient:
        """Return the long-lived HTTP client, creating it on first use.

        The client belongs to the agent's event loop (app.agent_loop): call this
        only from coroutines running there. It is closed by close() at shutdown.
        """
        if self.client is None:
            # SSL verification controlled by RMIRROR_DEV_MODE env var
            # Default: verify=True (secure). Set RMIRROR_DEV_MODE=true for corporate proxies
            self.client = httpx.AsyncClient(timeout=300.0, verify=self._verify_ssl)
            ssl_status = "enabled" if self._verify_ssl else "disabled (dev mode)"
            logger.debug(f"Created HTTP client with 300s timeout (SSL verification {ssl_status})")
        return self.client

    async def authenticate(self) -> bool:
        """
        Verify the stored sign-in (agent token from the dashboard) with the backend.

        Password sign-in (``POST /auth/login``) was removed from the backend; the
        only way to sign in is the browser flow (/auth/bridge -> /auth/callback).

        Returns:
            True if the stored token is valid.

        Raises:
            AuthenticationRequiredError: no token stored, or the backend rejected it.
            CloudSyncError: the token could not be checked (network or server error).
        """
        self.ensure_client()

        if not self.config.api.token:
            raise AuthenticationRequiredError(
                "Please sign in via the web interface at http://localhost:5555"
            )

        try:
            logger.debug("Verifying existing JWT token")
            response = await self.client.get(
                f"{self.config.api.url}/sync/stats",
                headers={"Authorization": f"Bearer {self.config.api.token}"}
            )
            response.raise_for_status()
        except httpx.HTTPStatusError as e:
            if e.response.status_code == 401:
                logger.warning("JWT token expired or invalid")
                self._sign_out("backend rejected the stored token (401)")
                raise AuthenticationRequiredError(
                    "Authentication token expired. Please sign in again via the web interface.",
                    status_code=401,
                )
            raise CloudSyncError(
                f"Token verification failed: {e}",
                status_code=e.response.status_code,
                transient=e.response.status_code >= 500,
            )
        except Exception as e:
            logger.error(f"Token verification error: {type(e).__name__}: {e}", exc_info=True)
            raise CloudSyncError(
                f"Token verification failed: {e}",
                transient=isinstance(e, httpx.TransportError),
            )

        self.authenticated = True
        self.sign_in_rejected = False
        logger.info("✓ Authenticated with rMirror Cloud using existing token")
        print("✓ Authenticated with rMirror Cloud using existing token")
        return True

    async def ensure_authenticated(self) -> None:
        """Ensure we have a valid authentication token and HTTP client."""
        self.ensure_client()

        # Re-authenticate if needed
        if not self.authenticated or not self.config.api.token:
            await self.authenticate()

    def _get_headers(self) -> dict[str, str]:
        """Get HTTP headers with authentication token."""
        if not self.config.api.token:
            raise CloudSyncError("Not authenticated")

        return {"Authorization": f"Bearer {self.config.api.token}"}

    def _parse_metadata_file(self, file_path: Path) -> Optional[dict]:
        """
        Parse a .metadata file and convert to backend format.

        Args:
            file_path: Path to the .metadata file

        Returns:
            Dictionary with metadata in backend format, or None if not a syncable type
        """
        with open(file_path) as f:
            metadata = json.load(f)

        # Skip templates - they are not user notebooks
        doc_type = metadata.get("type", "DocumentType")
        if doc_type == "TemplateType":
            logger.debug(f"Skipping template: {metadata.get('visibleName', file_path.stem)}")
            return None

        # Extract notebook UUID from filename
        notebook_uuid = file_path.stem

        # Convert reMarkable timestamps (milliseconds) to ISO 8601
        def convert_timestamp(timestamp_ms: str) -> Optional[str]:
            """Convert millisecond timestamp to ISO 8601."""
            if not timestamp_ms:
                return None
            try:
                timestamp_sec = int(timestamp_ms) / 1000.0
                dt = datetime.fromtimestamp(timestamp_sec)
                return dt.isoformat()
            except (ValueError, TypeError) as e:
                logger.warning(f"Failed to convert timestamp {timestamp_ms}: {e}")
                return None

        # Map reMarkable document types to backend types
        doc_type_map = {
            "DocumentType": "notebook",
            "CollectionType": "folder",
        }

        # Build metadata request
        metadata_request = {
            "notebook_uuid": notebook_uuid,
            "visible_name": metadata.get("visibleName", "Untitled"),
            "document_type": doc_type_map.get(doc_type, "notebook"),
        }

        # Add optional fields
        parent = metadata.get("parent", "")
        if parent and parent != "":
            metadata_request["parent_uuid"] = parent

        if "lastModified" in metadata:
            metadata_request["last_modified"] = convert_timestamp(metadata["lastModified"])

        if "lastOpened" in metadata:
            metadata_request["last_opened"] = convert_timestamp(metadata["lastOpened"])

        if "lastOpenedPage" in metadata:
            metadata_request["last_opened_page"] = metadata["lastOpenedPage"]

        if "version" in metadata:
            metadata_request["version"] = metadata["version"]

        if "pinned" in metadata:
            metadata_request["pinned"] = metadata["pinned"]

        if "deleted" in metadata:
            metadata_request["deleted"] = metadata["deleted"]

        return metadata_request

    async def upload_file(
        self, file_path: Path, notebook_uuid: str, file_type: str, _reauthenticated: bool = False
    ) -> dict:
        """
        Upload a single file to the backend.

        Args:
            file_path: Path to the file to upload
            notebook_uuid: UUID of the notebook this file belongs to
            file_type: Type of file (.rm, .metadata, .content, etc.)

        Returns:
            Response data from the API

        Raises:
            CloudSyncError: If upload fails
        """
        await self.ensure_authenticated()

        if not file_path.exists():
            logger.error(f"File not found: {file_path}")
            raise CloudSyncError(f"File not found: {file_path}")

        try:
            # For .rm files, use the /processing/rm-file endpoint
            if file_type == "rm":
                logger.info(f"📤 Starting upload of .rm file: {file_path.name}")

                # Look for corresponding .metadata file
                metadata_path = file_path.parent.parent / f"{notebook_uuid}.metadata"

                files_to_upload = {
                    "rm_file": (file_path.name, open(file_path, "rb"), "application/octet-stream")
                }

                # Add metadata file if it exists
                if metadata_path.exists():
                    logger.debug(f"Including metadata file: {metadata_path.name}")
                    files_to_upload["metadata_file"] = (
                        metadata_path.name,
                        open(metadata_path, "rb"),
                        "application/json"
                    )
                else:
                    logger.warning(f"Metadata file not found: {metadata_path}")

                try:
                    logger.debug(f"POST {self.config.api.url}/processing/rm-file (timeout=300s)")
                    logger.debug(f"Files: {list(files_to_upload.keys())}")

                    response = await self.client.post(
                        f"{self.config.api.url}/processing/rm-file",
                        files=files_to_upload,
                        headers=self._get_headers(),
                    )

                    logger.debug(f"Response status: {response.status_code}")
                    logger.debug(f"Response headers: {dict(response.headers)}")

                    response.raise_for_status()

                    response_data = response.json()
                    # Never log the OCR text itself: it is the user's note content
                    logger.debug(
                        f"Response data: { {k: v for k, v in response_data.items() if k != 'extracted_text'} }"
                    )
                    if response_data.get('extracted_text'):
                        logger.info(
                            f"✓ OCR text received for page {file_path.stem}: "
                            f"{len(response_data['extracted_text'])} chars"
                        )

                finally:
                    # Close all file handles
                    for file_tuple in files_to_upload.values():
                        file_tuple[1].close()

                logger.info(f"✓ Upload complete: {file_path.name}")
                print(f"✓ Uploaded: {file_path.name}")
                return response_data

            # For .content files, upload to the content endpoint
            elif file_type == "content":
                logger.info(f"📤 Starting upload of .content file: {file_path.name}")

                try:
                    with open(file_path, "rb") as f:
                        files_to_upload = {
                            "content_file": (file_path.name, f, "application/json")
                        }

                        logger.debug(f"POST {self.config.api.url}/notebooks/{notebook_uuid}/content")

                        response = await self.client.post(
                            f"{self.config.api.url}/notebooks/{notebook_uuid}/content",
                            files=files_to_upload,
                            headers=self._get_headers(),
                        )

                        logger.debug(f"Response status: {response.status_code}")
                        response.raise_for_status()

                        response_data = response.json()
                        logger.debug(f"Response data: {response_data}")

                        if response_data.get('success'):
                            pages_mapped = response_data.get('pages_mapped', 0)
                            logger.info(f"✓ Content file processed: {pages_mapped} pages mapped")
                            print(f"✓ Content file uploaded: {pages_mapped} pages mapped")

                        return response_data

                except httpx.HTTPStatusError as e:
                    # If 404, the notebook doesn't exist yet - this is OK, skip silently
                    if e.response.status_code == 404:
                        logger.debug("Notebook not found for .content file (will be created when pages are uploaded)")
                        return {"success": True, "skipped": True, "reason": "notebook_not_found"}
                    raise

            # For .metadata files, upload to the metadata update endpoint
            elif file_type == "metadata":
                logger.info(f"📤 Starting upload of .metadata file: {file_path.name}")

                try:
                    # Parse metadata file (returns None for templates)
                    metadata_request = self._parse_metadata_file(file_path)
                    if metadata_request is None:
                        return {"success": True, "skipped": True, "reason": "template"}

                    logger.debug(f"POST {self.config.api.url}/processing/metadata/update")
                    logger.debug(f"Metadata: {metadata_request}")

                    response = await self.client.post(
                        f"{self.config.api.url}/processing/metadata/update",
                        json=metadata_request,
                        headers=self._get_headers(),
                    )

                    logger.debug(f"Response status: {response.status_code}")
                    response.raise_for_status()

                    response_data = response.json()
                    logger.debug(f"Response data: {response_data}")

                    logger.info(f"✓ Metadata update complete: {file_path.name}")
                    print(f"✓ Metadata updated: {metadata_request['visible_name']}")
                    return response_data

                except httpx.HTTPStatusError as e:
                    # If 404, the notebook doesn't exist yet - this is OK
                    if e.response.status_code == 404:
                        logger.debug("Notebook not found for .metadata file (will be created when pages are uploaded)")
                        print("⏭️  Notebook not found yet (will sync when created)")
                        return {"success": True, "skipped": True, "reason": "notebook_not_found"}
                    raise

            # For other file types (pagedata), we currently skip them
            # as they'll be included with the .rm file upload
            else:
                logger.debug(f"Skipping {file_type} file (handled with .rm upload)")
                print(f"⏭️  Skipping {file_type} file (handled with .rm upload)")
                return {"success": True, "skipped": True}

        except httpx.HTTPStatusError as e:
            logger.error(
                f"HTTP error during upload of {file_path.name}: "
                f"status={e.response.status_code}, body={e.response.text}"
            )

            if e.response.status_code == 401:
                self.authenticated = False
                if _reauthenticated:
                    # Re-auth succeeded but the upload is still rejected: retry only once
                    self._sign_out("upload rejected with 401 after re-authentication")
                    raise AuthenticationRequiredError(
                        f"Upload of {file_path.name} rejected after re-authentication. Please sign in again.",
                        status_code=401,
                    )
                # Token expired, re-authenticate and retry once
                logger.info("Token expired, re-authenticating...")
                await self.authenticate()
                return await self.upload_file(file_path, notebook_uuid, file_type, _reauthenticated=True)

            if e.response.status_code == 402:
                # Quota exceeded
                try:
                    error_data = e.response.json()
                    quota_info = error_data.get('quota', {})

                    # Format user-friendly message
                    used = quota_info.get('used', '?')
                    limit = quota_info.get('limit', '?')
                    reset_at = quota_info.get('reset_at', 'unknown')

                    message = (
                        f"⚠️  Monthly quota exceeded ({used}/{limit} pages used).\n"
                        f"   Quota resets: {reset_at}\n"
                        f"   Your notebooks continue syncing, but OCR transcription\n"
                        f"   and integrations are paused until quota resets."
                    )

                    logger.warning(message)
                    print(message)

                    raise QuotaExceededError(message, quota_status=quota_info)
                except (ValueError, KeyError):
                    # Couldn't parse error response, use generic message
                    message = "Monthly quota exceeded. Quota will reset at the start of next month."
                    logger.warning(message)
                    print(f"⚠️  {message}")
                    raise QuotaExceededError(message)

            if e.response.status_code == 429:
                # Rate limit exceeded - raise specific error for retry handling
                retry_after = int(e.response.headers.get("Retry-After", 10))
                logger.warning(f"Rate limit exceeded. Retry-After: {retry_after}s")
                raise RateLimitError(
                    f"Rate limit exceeded for {file_path.name}",
                    retry_after=retry_after
                )

            raise CloudSyncError(
                f"Upload failed for {file_path.name}: {e}",
                status_code=e.response.status_code,
                transient=e.response.status_code >= 500,
            )
        except httpx.TimeoutException as e:
            logger.error(f"Upload timeout for {file_path.name}: {e}")
            raise CloudSyncError(
                f"Upload timeout for {file_path.name}: Request took longer than 300 seconds",
                transient=True,
            )
        except Exception as e:
            logger.error(f"Upload error for {file_path.name}: {e}", exc_info=True)
            raise CloudSyncError(
                f"Upload error for {file_path.name}: {e}",
                transient=isinstance(e, httpx.TransportError),
            )

    async def sync_notebook(self, notebook_uuid: str, notebook_dir: Path) -> dict:
        """
        Sync all files for a notebook.

        Args:
            notebook_uuid: UUID of the notebook
            notebook_dir: Directory containing the notebook files

        Returns:
            Sync statistics

        Raises:
            CloudSyncError: If sync fails
        """
        await self.ensure_authenticated()

        if not notebook_dir.exists():
            raise CloudSyncError(f"Notebook directory not found: {notebook_dir}")

        stats = {
            "uploaded": 0,
            "failed": 0,
            "skipped": 0,
        }

        # File patterns to sync - separated into pages and metadata
        # We'll upload pages first, then the .content file to map them
        page_patterns = {
            "*.rm": "rm",
            "*.pagedata": "pagedata",
        }

        metadata_patterns = {
            "*.metadata": "metadata",
            "*.content": "content",
        }

        # Collect page files
        page_files = []
        for pattern, file_type in page_patterns.items():
            for file_path in notebook_dir.glob(pattern):
                page_files.append((file_path, file_type))

        # Collect metadata files
        metadata_files = []
        for pattern, file_type in metadata_patterns.items():
            for file_path in notebook_dir.glob(pattern):
                metadata_files.append((file_path, file_type))

        # Upload page files first
        for file_path, file_type in page_files:
            try:
                await self.upload_file(file_path, notebook_uuid, file_type)
                stats["uploaded"] += 1
            except CloudSyncError as e:
                print(f"✗ Failed to upload {file_path.name}: {e}")
                stats["failed"] += 1

        # Then upload metadata files (.content must come after pages are uploaded)
        for file_path, file_type in metadata_files:
            try:
                await self.upload_file(file_path, notebook_uuid, file_type)
                stats["uploaded"] += 1
            except CloudSyncError as e:
                print(f"✗ Failed to upload {file_path.name}: {e}")
                stats["failed"] += 1

        return stats

    async def trigger_ocr(self, notebook_uuid: str) -> dict:
        """
        Trigger OCR processing for a notebook.

        Args:
            notebook_uuid: UUID of the notebook

        Returns:
            Response data from the API

        Raises:
            CloudSyncError: If OCR trigger fails
        """
        await self.ensure_authenticated()

        try:
            response = await self.client.post(
                f"{self.config.api.url}/notebooks/uuid/{notebook_uuid}/ocr",
                headers=self._get_headers(),
            )
            response.raise_for_status()

            print(f"✓ Triggered OCR for notebook {notebook_uuid}")
            return response.json()

        except httpx.HTTPStatusError as e:
            if e.response.status_code == 401:
                # Token expired, re-authenticate and retry
                self.authenticated = False
                await self.authenticate()
                return await self.trigger_ocr(notebook_uuid)

            raise CloudSyncError(f"OCR trigger failed: {e}")
        except Exception as e:
            raise CloudSyncError(f"OCR trigger error: {e}")

    async def get_sync_status(self) -> dict:
        """
        Get sync status from the backend.

        Returns:
            Sync status data

        Raises:
            CloudSyncError: If request fails
        """
        await self.ensure_authenticated()

        try:
            response = await self.client.get(
                f"{self.config.api.url}/sync/stats",
                headers=self._get_headers(),
            )
            response.raise_for_status()

            return response.json()

        except httpx.HTTPStatusError as e:
            if e.response.status_code == 401:
                # Token expired, re-authenticate and retry
                self.authenticated = False
                await self.authenticate()
                return await self.get_sync_status()

            raise CloudSyncError(f"Status request failed: {e}")
        except Exception as e:
            raise CloudSyncError(f"Status request error: {e}")

    async def get_quota_status(self) -> dict:
        """
        Get quota status from the backend.

        Returns:
            Quota status data with fields:
            - quota_type: str (e.g., "ocr")
            - used: int (pages used)
            - limit: int (pages allowed)
            - is_exhausted: bool
            - is_near_limit: bool
            - percentage_used: float
            - reset_at: str (ISO datetime)

        Raises:
            CloudSyncError: If request fails
        """
        await self.ensure_authenticated()

        try:
            response = await self.client.get(
                f"{self.config.api.url}/quota/status",
                headers=self._get_headers(),
            )
            response.raise_for_status()

            quota_data = response.json()
            logger.debug(f"Quota status: {quota_data}")
            return quota_data

        except httpx.HTTPStatusError as e:
            if e.response.status_code == 401:
                # Token expired, re-authenticate and retry
                self.authenticated = False
                await self.authenticate()
                return await self.get_quota_status()

            logger.error(f"Quota status request failed: status={e.response.status_code}")
            raise CloudSyncError(f"Quota status request failed: {e}")
        except Exception as e:
            logger.error(f"Quota status request error: {e}")
            raise CloudSyncError(f"Quota status request error: {e}")

    async def get_user_info(self) -> dict:
        """
        Get current user info from the backend.

        Returns:
            User info with fields:
            - id: int
            - email: str
            - full_name: str (optional)

        Raises:
            CloudSyncError: If request fails
        """
        await self.ensure_authenticated()

        try:
            response = await self.client.get(
                f"{self.config.api.url}/users/me",
                headers=self._get_headers(),
            )
            response.raise_for_status()

            user_data = response.json()
            # Cache user info
            self.user_email = user_data.get('email')
            self.user_id = user_data.get('id')
            logger.debug(f"User info received for user id {self.user_id}")
            return user_data

        except httpx.HTTPStatusError as e:
            if e.response.status_code == 401:
                # Token expired or revoked
                self._sign_out("backend rejected the stored token (401)")
                raise AuthenticationRequiredError(
                    "Authentication expired. Please sign in again.", status_code=401
                )

            logger.error(f"User info request failed: status={e.response.status_code}")
            raise CloudSyncError(f"User info request failed: {e}")
        except Exception as e:
            logger.error(f"User info request error: {e}")
            raise CloudSyncError(f"User info request error: {e}")

    def _sign_out(self, reason: str) -> None:
        """Drop all authenticated state: memory, keychain and cached user info.

        Used by logout() and when the backend answers 401 (token revoked or
        expired). The HTTP client carries no credentials of its own (the bearer
        header is built per request from the token), so removing the token is
        enough to stop authenticated requests. The sync queue pauses itself with
        "Sign in required" on the next AuthenticationRequiredError.

        The backend revoke endpoint is never called from here (agent tokens
        cannot revoke themselves).
        """
        self.authenticated = False
        self.sign_in_rejected = True
        self.user_email = None
        self.user_id = None
        self.config.api.clear_token()
        try:
            self.config.save()
        except Exception as e:
            logger.warning(f"Could not save config after sign-out: {e}")
        logger.info(f"Signed out, token cleared ({reason})")

    def logout(self) -> None:
        """Clear authentication state and stored token."""
        self._sign_out("user signed out")
        self.sign_in_rejected = False

    def format_quota_display(self, quota_data: dict) -> str:
        """
        Format quota data for display.

        Args:
            quota_data: Quota status from get_quota_status()

        Returns:
            Formatted string for display
        """
        used = quota_data.get('used', 0)
        limit = quota_data.get('limit', 30)
        percentage = quota_data.get('percentage_used', 0.0)
        reset_at = quota_data.get('reset_at', 'unknown')
        is_exhausted = quota_data.get('is_exhausted', False)
        is_near_limit = quota_data.get('is_near_limit', False)

        # Color-code based on usage (for terminal output)
        if is_exhausted:
            status_emoji = "🔴"
            status_text = "QUOTA EXCEEDED"
        elif is_near_limit:
            status_emoji = "🟡"
            status_text = "APPROACHING LIMIT"
        else:
            status_emoji = "🟢"
            status_text = "ACTIVE"

        # Format the display
        remaining = max(0, limit - used)
        return (
            f"{status_emoji} Quota Status: {status_text}\n"
            f"   Pages used: {used}/{limit} ({percentage:.0f}%)\n"
            f"   Pages remaining: {remaining}\n"
            f"   Resets: {reset_at}"
        )

    async def get_stored_pages(self, _reauthenticated: bool = False) -> dict:
        """What the backend has stored for this account (``GET /sync/stored-pages``).

        Used once per API host and account by the first-contact catch-up
        (``app.sync.catch_up``). Returns the decoded JSON object.

        Raises:
            StoredPagesUnavailableError: the backend does not have the endpoint (404/405).
            AuthenticationRequiredError: the sign-in was rejected (401, also after one re-check).
            CloudSyncError: anything else; ``transient`` for network errors, 429 and 5xx.
        """
        await self.ensure_authenticated()
        try:
            response = await self.client.get(
                f"{self.config.api.url}/sync/stored-pages",
                headers=self._get_headers(),
            )
        except httpx.HTTPError as e:
            raise CloudSyncError(f"Stored pages request failed: {type(e).__name__}", transient=True)

        status = response.status_code
        if status == 401:
            self.authenticated = False
            if _reauthenticated:
                self._sign_out("stored pages rejected with 401 after re-authentication")
                raise AuthenticationRequiredError("Stored pages request rejected", status_code=401)
            await self.authenticate()  # raises AuthenticationRequiredError if the token is gone
            return await self.get_stored_pages(_reauthenticated=True)
        if status in (404, 405) and _is_missing_route(response):
            raise StoredPagesUnavailableError(
                f"Backend has no stored-pages endpoint (status={status})", status_code=status
            )
        if status >= 400:
            # Any other 404 (e.g. "User not found", a proxy page) is retried like a 5xx
            raise CloudSyncError(
                f"Stored pages request failed (status={status})",
                status_code=status,
                transient=status in (404, 429) or status >= 500,
            )
        try:
            data = response.json()
        except ValueError:
            raise CloudSyncError("Stored pages response is not JSON", status_code=status)
        if not isinstance(data, dict):
            raise CloudSyncError("Stored pages response is not an object", status_code=status)
        return data

    async def get_deleted_notebooks(self) -> list[dict]:
        """Fetch notebooks deleted on the server that need agent acknowledgement."""
        await self.ensure_authenticated()
        try:
            response = await self.client.get(
                f"{self.config.api.url}/sync/deleted-notebooks",
                headers={"Authorization": f"Bearer {self.config.api.token}"},
            )
            response.raise_for_status()
            return response.json().get("deleted_notebooks", [])
        except httpx.HTTPStatusError as e:
            logger.warning(f"Failed to fetch deleted notebooks: {e.response.status_code}")
            return []
        except Exception as e:
            logger.warning(f"Failed to fetch deleted notebooks: {e}")
            return []

    async def acknowledge_deleted_notebook(self, notebook_uuid: str, action: str) -> dict:
        """Acknowledge a deleted notebook tombstone.

        Args:
            notebook_uuid: UUID of the deleted notebook
            action: 'resync' to allow re-sync, 'dismiss' to keep excluded
        """
        await self.ensure_authenticated()
        response = await self.client.post(
            f"{self.config.api.url}/sync/deleted-notebooks/{notebook_uuid}/acknowledge",
            json={"action": action},
            headers={"Authorization": f"Bearer {self.config.api.token}"},
        )
        response.raise_for_status()
        return response.json()

    async def _get_with_reauth(self, path: str, params: Optional[dict] = None) -> httpx.Response:
        """GET ``path`` under the API URL; a 401 re-authenticates once and retries.

        Raises:
            AuthenticationRequiredError: the sign-in was rejected again after re-checking it.
            httpx.HTTPError: network failure or timeout (mapped by the local API's ``_on_loop``).
        """
        await self.ensure_authenticated()
        response = await self.client.get(
            f"{self.config.api.url}{path}", params=params, headers=self._get_headers()
        )
        if response.status_code == 401:
            self.authenticated = False
            await self.authenticate()  # raises AuthenticationRequiredError if the token is gone
            response = await self.client.get(
                f"{self.config.api.url}{path}", params=params, headers=self._get_headers()
            )
            if response.status_code == 401:
                self._sign_out("request rejected with 401 after re-authentication")
                raise AuthenticationRequiredError("Request rejected", status_code=401)
        return response

    async def get_notebook_pages(
        self, notebook_uuid: str, offset: int = 0, limit: int = 50, order: str = "asc"
    ) -> Optional[dict]:
        """One window of a notebook's pages (``GET /sync/notebooks/{uuid}/pages``).

        Returns ``{"pages": [{"id", "page_number", "ocr_status", "ocr_text"}], "total", "has_more"}``
        (the backend's ``items`` list is renamed ``pages`` and trimmed to those fields), or None
        when the server has no such notebook (404). Page text is never logged.

        Raises:
            AuthenticationRequiredError: the sign-in was rejected.
            CloudSyncError: any other HTTP error status or an unreadable body.
        """
        response = await self._get_with_reauth(
            f"/sync/notebooks/{quote(notebook_uuid, safe='')}/pages",
            params={"offset": offset, "limit": limit, "order": order},
        )
        status = response.status_code
        if status == 404:
            return None
        if status >= 400:
            raise CloudSyncError(f"Notebook pages request failed (status={status})", status_code=status)
        try:
            data = response.json()
            items = data["items"]
            return {
                "pages": [
                    {
                        "id": item["id"],
                        "page_number": item["page_number"],
                        "ocr_status": item["ocr_status"],
                        "ocr_text": item.get("ocr_text"),
                    }
                    for item in items
                ],
                "total": data["total"],
                "has_more": data["has_more"],
            }
        except (ValueError, KeyError, TypeError):
            raise CloudSyncError("Notebook pages response is malformed", status_code=status) from None

    async def get_page_pdf(self, page_id: int) -> Optional[bytes]:
        """The PDF of one page (``GET /sync/pages/{id}/pdf``).

        Returns the PDF bytes, or None for a missing or removed page (404) or one that belongs
        to another account (403, reported as missing so its existence is not revealed).

        Raises:
            AuthenticationRequiredError: the sign-in was rejected.
            CloudSyncError: any other status than 200 (an error, but also a 204 or a redirect,
                whose body is not a PDF).
        """
        response = await self._get_with_reauth(f"/sync/pages/{int(page_id)}/pdf")
        status = response.status_code
        if status in (403, 404):
            return None
        if status != 200:
            raise CloudSyncError(f"Page PDF request failed (status={status})", status_code=status)
        return response.content

    async def close(self) -> None:
        """Close the HTTP client."""
        if self.client:
            await self.client.aclose()
            self.client = None
