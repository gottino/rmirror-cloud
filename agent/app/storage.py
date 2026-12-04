"""
Where the agent keeps its files, and the one-time move to the macOS Library folders.

On macOS (``sys.platform == "darwin"``):

- settings and data: ``~/Library/Application Support/rMirror/`` (``config.yaml``,
  ``upload_manifest.sqlite3``)
- logs: ``~/Library/Logs/rMirror/`` (``agent.log`` and its rotations, next to the
  native app's ``core-failures.log``)

Elsewhere everything stays in ``~/.config/rmirror/`` as before.

Builds before this change kept all three in ``~/.config/rmirror/``. ``prepare_storage()``
moves them once, at start-up, before the config is loaded, the manifest opened or the
log file created. It must run before ``setup_logging()`` and ``Config.load()``.

Lookup (``default_config_path``, ``manifest_path``, ``log_file_path``) is decided per
file by what exists, so a file that could not be moved keeps being used from the old
place (and is moved at a later start) and the agent never starts with a fresh, empty
config or manifest while the old one is still there.

Crash safety of a move: the new name is created with ``link()`` (or a copy that is
fsynced and then linked), which never replaces an existing file; the old name is
removed only afterwards. A crash in between leaves two names for one file: the next
start sees the new one, and removes the old one because it is the same file
(``samefile``). For the SQLite manifest the journal files (``-journal``, ``-wal``,
``-shm``) are linked first and the main file last: until the main file exists at the
new place, the old database with all of its journal files is untouched and in use;
from the moment it exists, its journal files are already beside it. Journal files
found at the new place without a main file are leftovers of an interrupted move and
are removed before the move is started again.

Concurrency: two locks (``flock`` on the two folders, no lock files). Every core holds
a shared lock on the data folder for as long as it runs; a migration needs it
exclusively. The log folder lock is held only while starting, so taking the data
folder lock and turning it from exclusive into shared cannot interleave with
another start. A second core that starts while one is running never moves anything.
Older builds take no lock; while one runs it holds the core's port, so nothing is
moved while that port is taken either (``port_in_use``).
"""

import errno
import fcntl
import logging
import os
import re
import shutil
import socket
import sqlite3
import stat
import sys
import tempfile
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional
from urllib.parse import quote

logger = logging.getLogger(__name__)

APP_FOLDER = "rMirror"
CONFIG_FILENAME = "config.yaml"
MANIFEST_FILENAME = "upload_manifest.sqlite3"
LOG_FILENAME = "agent.log"
CONFIG_ENV = "RMIRROR_CONFIG_PATH"

# SQLite keeps these next to the database: a hot rollback journal (the manifest's mode)
# or the write-ahead log and its index (if the file was ever switched to WAL).
SQLITE_SIDECARS = ("-journal", "-wal", "-shm")

_ROTATED_LOG = re.compile(r"^agent\.log\.\d+$")
_TEMP_MARKER = ".migrating-"
_GATE_TIMEOUT_SECONDS = 30.0
_LINK_FALLBACK_ERRNOS = {errno.EXDEV, errno.EPERM, errno.ENOTSUP, errno.EMLINK, errno.EOPNOTSUPP}

# Shared lock on the data folder, held for the life of the process (see module docstring)
_run_lock_fd: Optional[int] = None


# ----------------------------------------------------------------------
# Locations
# ----------------------------------------------------------------------


def is_macos() -> bool:
    return sys.platform == "darwin"


def legacy_dir() -> Path:
    """``~/.config/rmirror``: everything before this change, and everything off macOS."""
    return Path.home() / ".config" / "rmirror"


def data_dir() -> Path:
    """Folder for config.yaml and the upload manifest."""
    if is_macos():
        return Path.home() / "Library" / "Application Support" / APP_FOLDER
    return legacy_dir()


def log_dir() -> Path:
    """Folder for agent.log (the place new logs go; see ``log_file_path``)."""
    if is_macos():
        return Path.home() / "Library" / "Logs" / APP_FOLDER
    return legacy_dir()


def _legacy_config_candidates() -> list[Path]:
    return [
        legacy_dir() / CONFIG_FILENAME,
        Path.home() / ".rmirror" / CONFIG_FILENAME,
        Path.cwd() / CONFIG_FILENAME,
    ]


def _legacy_default_config_path() -> Path:
    """What ``Config.get_default_config_path()`` returned before this change."""
    for path in _legacy_config_candidates():
        if path.exists():
            return path
    return legacy_dir() / CONFIG_FILENAME


def default_config_path() -> Path:
    """Config file when none is given with ``--config`` / ``RMIRROR_CONFIG_PATH``.

    macOS: the Library file if it exists, else the first existing old location
    (``~/.config/rmirror``, ``~/.rmirror``, ``./config.yaml``), else the Library
    file (where a first save creates it). Elsewhere: as before.
    """
    if not is_macos():
        return _legacy_default_config_path()
    new = data_dir() / CONFIG_FILENAME
    if new.exists():
        return new
    for path in _legacy_config_candidates():
        if path.exists():
            return path
    return new


def manifest_path() -> Path:
    """Upload manifest (SQLite). Independent of ``--config``, as before.

    macOS: the Library file if it exists, else an old one if one exists (never a new
    empty database while an old one is still there), else the Library file.
    Elsewhere: next to the default config file, as before.
    """
    if not is_macos():
        return _legacy_default_config_path().parent / MANIFEST_FILENAME
    new = data_dir() / MANIFEST_FILENAME
    if new.exists():
        return new
    for folder in _unique([legacy_dir(), _legacy_default_config_path().parent]):
        old = folder / MANIFEST_FILENAME
        if old.exists():
            return old
    return new


def log_file_path() -> Path:
    """agent.log. On macOS the old one is kept in use only while it could not be moved."""
    new = log_dir() / LOG_FILENAME
    if is_macos():
        old = legacy_dir() / LOG_FILENAME
        if not new.exists() and old.exists():
            return old
    return new


def _unique(paths: list[Path]) -> list[Path]:
    seen: list[Path] = []
    for path in paths:
        if path not in seen:
            seen.append(path)
    return seen


def ensure_private_dir(path: Path) -> None:
    """Create a folder readable only by the user (0700); tighten it if it is looser."""
    path.mkdir(parents=True, exist_ok=True, mode=0o700)
    mode = stat.S_IMODE(path.stat().st_mode)
    if mode & 0o077:
        os.chmod(path, mode & 0o700)


# ----------------------------------------------------------------------
# Migration
# ----------------------------------------------------------------------


@dataclass
class MigrationReport:
    """What prepare_storage() did; ``log_report`` writes it to the log once logging is set up."""

    moved: list[tuple[Path, Path]] = field(default_factory=list)
    failed: list[tuple[Path, Path, str]] = field(default_factory=list)
    kept: list[tuple[Path, str]] = field(default_factory=list)  # old files left in place, with why
    removed_old_dir: bool = False
    skipped: Optional[str] = None  # why no migration was attempted


def prepare_storage(explicit_config: Optional[Path] = None) -> MigrationReport:
    """Move the files of older builds to the Library folders (macOS, once). Never raises.

    No migration when a config file is given explicitly (``--config`` or
    ``RMIRROR_CONFIG_PATH``), off macOS, or while another rMirror core runs.
    """
    report = MigrationReport()
    if not is_macos():
        report.skipped = "not macOS"
        return report
    explicit = explicit_config is not None or bool(os.environ.get(CONFIG_ENV))

    # Older builds take none of the locks below. If one is still running it holds the
    # core's port and has the manifest open: moving files under it could separate a
    # hot journal from its database. So nothing moves while the port is taken (this
    # start then ends at its usual "port in use" exit). Checked before anything is
    # created, and only when there is something to move.
    if not explicit and legacy_dir().is_dir():
        port = _configured_port()
        if port_in_use(port):
            report.skipped = f"port {port} is in use (another rMirror may be running)"
            return report

    try:
        ensure_private_dir(data_dir())
        ensure_private_dir(log_dir())
    except OSError as e:
        report.skipped = f"could not create the Library folders ({_describe(e)})"
        return report

    _release_run_lock()
    try:
        gate_fd = _open_dir(log_dir())
    except OSError as e:
        report.skipped = f"could not open the Library folders ({_describe(e)})"
        return report
    try:
        run_fd = _open_dir(data_dir())
    except OSError as e:
        os.close(gate_fd)
        report.skipped = f"could not open the Library folders ({_describe(e)})"
        return report
    try:
        if not _lock_with_timeout(gate_fd, fcntl.LOCK_EX, _GATE_TIMEOUT_SECONDS):
            report.skipped = "another rMirror process is still starting"
            _try_lock(run_fd, fcntl.LOCK_SH)
            return report
        try:
            if explicit:
                report.skipped = "config file given explicitly"
                _try_lock(run_fd, fcntl.LOCK_SH)
            elif not _try_lock(run_fd, fcntl.LOCK_EX):
                report.skipped = "another rMirror process is running"
                _try_lock(run_fd, fcntl.LOCK_SH)
            else:
                try:
                    _migrate(report)
                finally:
                    # Safe: anyone else wanting the exclusive lock needs the gate we hold
                    fcntl.flock(run_fd, fcntl.LOCK_SH)
        finally:
            fcntl.flock(gate_fd, fcntl.LOCK_UN)
    except Exception as e:  # never keep the agent from starting
        report.skipped = report.skipped or f"migration stopped ({_describe(e)})"
    finally:
        os.close(gate_fd)
    _set_run_lock(run_fd)
    return report


DEFAULT_PORT = 5555
_LOOPBACKS = (("127.0.0.1", socket.AF_INET), ("::1", socket.AF_INET6))


def _configured_port() -> int:
    """web.port from the config wherever it is now (read only), env vars included; else the default."""
    from app.config import Config  # here: app.config imports this module

    try:
        path = default_config_path()
        config = Config.from_yaml(path) if path.exists() else Config()
        return int(config.web.port)
    except Exception:
        return DEFAULT_PORT


def port_in_use(port: int) -> bool:
    """True if 127.0.0.1:port or [::1]:port cannot be bound (the core's own check, without listening)."""
    for host, family in _LOOPBACKS:
        try:
            sock = socket.socket(family, socket.SOCK_STREAM)
        except OSError:
            continue
        try:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if family == socket.AF_INET6:
                sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
            sock.bind((host, port))
        except OSError as e:
            if e.errno == errno.EADDRINUSE:
                return True
        finally:
            sock.close()
    return False


def log_report(report: MigrationReport) -> None:
    """One line per moved file (paths only), a warning per file that could not be moved."""
    for src, dst in report.moved:
        logger.info(f"Moved {src} to {dst}")
    for src, dst, reason in report.failed:
        logger.warning(f"Could not move {src} to {dst} ({reason}); using it from the old place for now")
    for path, reason in report.kept:
        logger.info(f"Left {path} in place ({reason})")
    if report.removed_old_dir:
        logger.info(f"Removed the empty folder {legacy_dir()}")
    if report.skipped and report.skipped.startswith("port "):
        logger.info(f"Files not moved to the Library folders this time: {report.skipped}")
    elif report.skipped and report.skipped != "not macOS":
        logger.debug(f"File migration not run: {report.skipped}")


def _migrate(report: MigrationReport) -> None:
    old = legacy_dir()
    _remove_stale_temp_files(data_dir())
    _remove_stale_temp_files(log_dir())
    if not old.is_dir():
        return

    _run_step(report, old / CONFIG_FILENAME, data_dir() / CONFIG_FILENAME, _move_file)
    _run_step(report, old / MANIFEST_FILENAME, data_dir() / MANIFEST_FILENAME, _move_sqlite)
    log_names = sorted(
        (p.name for p in old.iterdir() if p.name == LOG_FILENAME or _ROTATED_LOG.match(p.name)),
        key=lambda name: (len(name), name),
    )
    for name in log_names:
        _run_step(report, old / name, log_dir() / name, _move_file)

    try:
        old.rmdir()  # only succeeds when empty: files rMirror did not create stay
        report.removed_old_dir = True
    except OSError:
        pass


def _run_step(report: MigrationReport, src: Path, dst: Path, mover) -> None:
    try:
        outcome = mover(src, dst)
    except Exception as e:
        report.failed.append((src, dst, _describe(e)))
        return
    if outcome == "moved":
        report.moved.append((src, dst))
    elif outcome == "symlink":
        report.kept.append((src, "it is a symbolic link"))
    elif outcome == "exists":
        report.kept.append((src, f"{dst} already exists"))


def _move_file(src: Path, dst: Path) -> str:
    """Move one file without ever replacing ``dst``. Returns moved/absent/exists/symlink/completed."""
    if os.path.lexists(dst):
        if src.exists() and not src.is_symlink() and os.path.samefile(src, dst):
            _unlink(src)  # an earlier move stopped after linking: finish it
            _fsync_dir(src.parent)
            return "completed"
        return "exists" if os.path.lexists(src) else "absent"
    if not os.path.lexists(src):
        return "absent"
    if src.is_symlink():
        return "symlink"
    _place(src, dst)
    _fsync_dir(dst.parent)
    _unlink(src)
    _fsync_dir(src.parent)
    return "moved"


def _move_sqlite(src: Path, dst: Path) -> str:
    """Move the manifest and its journal files as a unit (order: see module docstring)."""
    if os.path.lexists(dst):
        # The new database is in use. Remove what an interrupted move left at the old
        # place, but only names of the very same files.
        completed = False
        for suffix in ("", *SQLITE_SIDECARS):
            old, new = _with_suffix(src, suffix), _with_suffix(dst, suffix)
            if old.exists() and not old.is_symlink() and new.exists() and os.path.samefile(old, new):
                _unlink(old)
                completed = True
        if not os.path.lexists(src):
            # Journal files without their database (the move stopped after removing it)
            for suffix in SQLITE_SIDECARS:
                old = _with_suffix(src, suffix)
                if os.path.lexists(old) and not old.is_symlink():
                    _unlink(old)
                    completed = True
        if completed:
            _fsync_dir(src.parent)
            return "completed"
        return "exists" if os.path.lexists(src) else "absent"

    # No database at the new place: journal files there belong to an interrupted move
    for suffix in SQLITE_SIDECARS:
        stray = _with_suffix(dst, suffix)
        if os.path.lexists(stray):
            _unlink(stray)
    if not os.path.lexists(src):
        return "absent"
    if src.is_symlink():
        return "symlink"

    _settle_sqlite(src)
    sidecars = [s for s in SQLITE_SIDECARS if os.path.lexists(_with_suffix(src, s))]
    for suffix in sidecars:
        _place(_with_suffix(src, suffix), _with_suffix(dst, suffix))
    _fsync_dir(dst.parent)
    _place(src, dst)  # the commit point: from here on the new database is the one in use
    _fsync_dir(dst.parent)
    _unlink(src)
    for suffix in sidecars:
        _unlink(_with_suffix(src, suffix))
    _fsync_dir(src.parent)
    return "moved"


def _settle_sqlite(path: Path) -> None:
    """Roll back a hot journal / checkpoint a WAL into the main file, so usually only it moves.

    Not required for safety (the journal files move with the database); a failure is ignored.
    """
    try:
        conn = sqlite3.connect(f"file:{quote(str(path))}?mode=rw", uri=True, timeout=5)
        try:
            conn.execute("SELECT count(*) FROM sqlite_master").fetchone()
            conn.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchall()
        finally:
            conn.close()
    except sqlite3.Error as e:
        logger.debug(f"Could not tidy {path.name} before moving it: {type(e).__name__}")


def _place(src: Path, dst: Path) -> None:
    """Give ``src``'s content the name ``dst`` (keeping ``src``). Fails if ``dst`` exists."""
    try:
        os.link(src, dst, follow_symlinks=False)
        return
    except OSError as e:
        if e.errno not in _LINK_FALLBACK_ERRNOS:
            raise
    # Another volume, or a file system without hard links: copy, fsync, then link the copy
    fd, tmp_name = tempfile.mkstemp(dir=dst.parent, prefix=f".{dst.name}{_TEMP_MARKER}", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as out, open(src, "rb") as source:
            shutil.copyfileobj(source, out, 1024 * 1024)
            out.flush()
            os.fchmod(out.fileno(), stat.S_IMODE(os.stat(src).st_mode))
            os.fsync(out.fileno())
        os.link(tmp_name, dst)  # never replaces dst
    finally:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass


def _remove_stale_temp_files(folder: Path) -> None:
    """Copies a crashed move left behind (we hold the exclusive lock: nobody is copying)."""
    try:
        for path in folder.iterdir():
            if path.name.startswith(".") and _TEMP_MARKER in path.name and path.name.endswith(".tmp"):
                _unlink(path)
    except OSError:
        pass


def _with_suffix(path: Path, suffix: str) -> Path:
    return path.with_name(path.name + suffix)


def _unlink(path: Path) -> None:
    os.unlink(path)


def _fsync_dir(path: Path) -> None:
    try:
        fd = os.open(path, os.O_RDONLY)
    except OSError:
        return
    try:
        os.fsync(fd)
    except OSError:
        pass
    finally:
        os.close(fd)


def _describe(e: BaseException) -> str:
    if isinstance(e, OSError) and e.errno is not None:
        return f"{type(e).__name__}: {errno.errorcode.get(e.errno, e.errno)}"
    return type(e).__name__


# ----------------------------------------------------------------------
# Locks
# ----------------------------------------------------------------------


def _open_dir(path: Path) -> int:
    return os.open(path, os.O_RDONLY)


def _try_lock(fd: int, kind: int) -> bool:
    try:
        fcntl.flock(fd, kind | fcntl.LOCK_NB)
        return True
    except BlockingIOError:
        return False


def _lock_with_timeout(fd: int, kind: int, timeout: float) -> bool:
    deadline = time.monotonic() + timeout
    while True:
        if _try_lock(fd, kind):
            return True
        if time.monotonic() >= deadline:
            return False
        time.sleep(0.05)


def _set_run_lock(fd: int) -> None:
    global _run_lock_fd
    _run_lock_fd = fd


def _release_run_lock() -> None:
    """Drop this process's data folder lock (tests, or a second prepare_storage call)."""
    global _run_lock_fd
    if _run_lock_fd is not None:
        try:
            os.close(_run_lock_fd)
        except OSError:
            pass
        _run_lock_fd = None
