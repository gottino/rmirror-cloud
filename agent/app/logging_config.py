"""
Logging configuration for rMirror Agent.

Sets up both file and console logging with proper formatting.
"""

import logging
import os
import re
import sys
from logging.handlers import RotatingFileHandler
from pathlib import Path

from app.storage import ensure_private_dir, log_file_path

# agent.log plus its rotated copies stay under about 20 MB in total.
LOG_MAX_BYTES = 5 * 1024 * 1024
LOG_BACKUP_COUNT = 3
# The log names notebooks and file paths: readable by the user only.
LOG_FILE_MODE = 0o600


class PrivateRotatingFileHandler(RotatingFileHandler):
    """A rotating log whose files are created 0600, whatever the umask."""

    def _open(self):
        fd = os.open(self.baseFilename, os.O_WRONLY | os.O_CREAT | os.O_APPEND, LOG_FILE_MODE)
        try:
            os.fchmod(fd, LOG_FILE_MODE)  # also tightens a file an earlier version created
        except OSError:
            pass
        return os.fdopen(fd, self.mode, encoding=self.encoding, errors=self.errors)


def tidy_old_logs(log_file: Path, backup_count: int = LOG_BACKUP_COUNT) -> None:
    """Make rotated logs from earlier versions private and drop the ones beyond `backup_count`.

    Only touches `<log_file>.<number>`; never raises.
    """
    try:
        siblings = list(log_file.parent.glob(log_file.name + ".*"))
    except OSError:
        return
    for path in siblings:
        suffix = path.name[len(log_file.name) + 1:]
        if not suffix.isdigit() or path.is_symlink() or not path.is_file():
            continue
        try:
            if int(suffix) > backup_count:
                path.unlink()
            else:
                os.chmod(path, LOG_FILE_MODE)
        except OSError:
            pass


def setup_logging(log_level: str = "INFO") -> logging.Logger:
    """
    Set up logging to both file and console.

    Args:
        log_level: Logging level (DEBUG, INFO, WARNING, ERROR)

    Returns:
        Root logger instance
    """
    # macOS: ~/Library/Logs/rMirror/agent.log; elsewhere ~/.config/rmirror/agent.log.
    # Call app.storage.prepare_storage() first, so an old log has been moved there.
    log_file = log_file_path()
    ensure_private_dir(log_file.parent)

    # Create root logger
    logger = logging.getLogger()
    logger.setLevel(getattr(logging, log_level.upper()))

    # Remove any existing handlers
    logger.handlers.clear()

    # Create formatters
    file_formatter = logging.Formatter(
        '%(asctime)s | %(levelname)-8s | %(name)s | %(message)s',
        datefmt='%Y-%m-%d %H:%M:%S'
    )

    console_formatter = logging.Formatter(
        '%(message)s'
    )

    # File handler - rotating, private log file
    tidy_old_logs(log_file)
    file_handler = PrivateRotatingFileHandler(
        log_file,
        maxBytes=LOG_MAX_BYTES,
        backupCount=LOG_BACKUP_COUNT,
        encoding='utf-8'
    )
    file_handler.setLevel(logging.DEBUG)  # Always log DEBUG to file
    file_handler.setFormatter(file_formatter)
    logger.addHandler(file_handler)

    # Console handler - only INFO and above
    console_handler = logging.StreamHandler(sys.stdout)
    console_handler.setLevel(logging.INFO)
    console_handler.setFormatter(console_formatter)
    logger.addHandler(console_handler)

    # Log startup
    logger.info(f"Logging initialized - log file: {log_file}")

    return logger


def get_logger(name: str) -> logging.Logger:
    """
    Get a logger for a specific module.

    Args:
        name: Name of the module (usually __name__)

    Returns:
        Logger instance
    """
    return logging.getLogger(name)


_SECRET_QUERY_PARAM = re.compile(r"([?&](?:token|state|ticket)=)[^&\s\"]*", re.IGNORECASE)


class RedactQuerySecretsFilter(logging.Filter):
    """Redact token=, state= and ticket= query values from access log lines."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:
            return True
        redacted = _SECRET_QUERY_PARAM.sub(r"\1[REDACTED]", message)
        if redacted != message:
            record.msg = redacted
            record.args = None
        return True


def install_werkzeug_redaction() -> None:
    """Attach the redaction filter to werkzeug's request logger (idempotent)."""
    werkzeug_logger = logging.getLogger("werkzeug")
    if not any(isinstance(f, RedactQuerySecretsFilter) for f in werkzeug_logger.filters):
        werkzeug_logger.addFilter(RedactQuerySecretsFilter())


class DropPollingAccessLogFilter(logging.Filter):
    """Drop werkzeug access lines for the endpoints the native app polls (headless mode).

    GET /api/v2/state every 2 s and /health would otherwise fill agent.log.
    """

    _QUIET = ('"GET /api/v2/state ', '"GET /health ')

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            message = record.getMessage()
        except Exception:
            return True
        return not any(marker in message for marker in self._QUIET)


def install_polling_log_filter() -> None:
    """Attach DropPollingAccessLogFilter to werkzeug's request logger (idempotent)."""
    werkzeug_logger = logging.getLogger("werkzeug")
    if not any(isinstance(f, DropPollingAccessLogFilter) for f in werkzeug_logger.filters):
        werkzeug_logger.addFilter(DropPollingAccessLogFilter())
