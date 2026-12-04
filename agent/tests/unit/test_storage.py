"""File locations and the one-time move from ~/.config/rmirror to the macOS Library folders.

Every test runs with HOME in a temp directory (conftest ``isolated_home``); nothing here
touches the developer's real ~/.config/rmirror or ~/Library.
"""

import fcntl
import os
import shutil
import socket
import sqlite3
import stat
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

from app import storage
from app.config import Config
from app.sync.manifest import UploadManifest

AGENT_DIR = Path(__file__).resolve().parents[2]
CONFIG_TEXT = "web:\n  port: 5601\nsync:\n  max_pages_per_notebook: 3\n"


@pytest.fixture
def mac(monkeypatch):
    monkeypatch.setattr(sys, "platform", "darwin")


@pytest.fixture(autouse=True)
def port_free(request, monkeypatch):
    """The developer's own rMirror may hold 5555/5601: tests decide the port check themselves."""
    if "real_port_check" not in request.keywords:
        monkeypatch.setattr(storage, "port_in_use", lambda port: False)


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def all_files(root: Path) -> set[Path]:
    return {p for p in root.rglob("*")} if root.exists() else set()


@pytest.fixture
def home(isolated_home) -> Path:
    return isolated_home


def old_dir(home: Path) -> Path:
    return home / ".config" / "rmirror"


def new_data(home: Path) -> Path:
    return home / "Library" / "Application Support" / "rMirror"


def new_logs(home: Path) -> Path:
    return home / "Library" / "Logs" / "rMirror"


def make_manifest(path: Path, rows: int = 5) -> None:
    """A manifest with ``rows`` uploaded entries, written through UploadManifest itself."""
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    manifest = UploadManifest(path, "rmirror.io")
    for i in range(rows):
        manifest._run(
            "INSERT INTO files (api_host, path, size, mtime_ns, sha256, uploaded_at) VALUES (?, ?, 1, 1, ?, 'x')",
            ("rmirror.io", f"/f/{i}.rm", f"{i:064d}"),
        )
    manifest.mark_initialised()


def count_rows(path: Path) -> int:
    assert path.exists()
    conn = sqlite3.connect(path)  # read-write: a hot journal is rolled back on first read
    try:
        return conn.execute("SELECT count(*) FROM files").fetchone()[0]
    finally:
        conn.close()


def old_layout(home: Path, rows: int = 5, logs: int = 2) -> Path:
    old = old_dir(home)
    old.mkdir(parents=True, mode=0o700)
    config = old / "config.yaml"
    config.write_text(CONFIG_TEXT)
    os.chmod(config, 0o600)
    make_manifest(old / "upload_manifest.sqlite3", rows)
    (old / "agent.log").write_text("current\n")
    for i in range(1, logs + 1):
        (old / f"agent.log.{i}").write_text(f"rotated {i}\n")
    return old


def migrate(explicit=None) -> storage.MigrationReport:
    report = storage.prepare_storage(explicit)
    storage._release_run_lock()
    return report


# ----------------------------------------------------------------------
# Fresh install and lookup
# ----------------------------------------------------------------------


class TestFreshInstall:
    def test_uses_library_locations(self, mac, home, mock_keychain):
        report = migrate()
        assert report.moved == [] and report.failed == []
        assert Config.get_default_config_path() == new_data(home) / "config.yaml"
        assert storage.manifest_path() == new_data(home) / "upload_manifest.sqlite3"
        assert storage.log_file_path() == new_logs(home) / "agent.log"
        assert not old_dir(home).exists()

        Config.load().save()
        assert (new_data(home) / "config.yaml").exists()
        assert stat.S_IMODE((new_data(home) / "config.yaml").stat().st_mode) == 0o600
        for folder in (new_data(home), new_logs(home)):
            assert stat.S_IMODE(folder.stat().st_mode) == 0o700

    def test_looser_existing_data_folder_is_tightened(self, mac, home):
        # rumps (legacy menu bar) creates ~/Library/Application Support/rMirror with 0755
        new_data(home).mkdir(parents=True, mode=0o755)
        os.chmod(new_data(home), 0o755)
        migrate()
        assert stat.S_IMODE(new_data(home).stat().st_mode) == 0o700

    def test_legacy_dot_rmirror_config_still_read(self, mac, home, mock_keychain):
        legacy = home / ".rmirror" / "config.yaml"
        legacy.parent.mkdir()
        legacy.write_text(CONFIG_TEXT)
        migrate()
        assert legacy.exists()  # not a migration source
        config = Config.load()
        assert config.web.port == 5601
        config.sync.max_pages_per_notebook = 9
        config.save()
        assert "max_pages_per_notebook: 9" in legacy.read_text()
        assert not (new_data(home) / "config.yaml").exists()

    def test_manifest_beside_legacy_dot_rmirror_config_is_kept_in_use(self, mac, home):
        legacy = home / ".rmirror"
        legacy.mkdir()
        (legacy / "config.yaml").write_text(CONFIG_TEXT)
        make_manifest(legacy / "upload_manifest.sqlite3", 3)
        migrate()
        assert storage.manifest_path() == legacy / "upload_manifest.sqlite3"

    def test_non_macos_keeps_old_paths(self, monkeypatch, home):
        monkeypatch.setattr(sys, "platform", "linux")
        old = old_layout(home)
        report = migrate()
        assert report.skipped == "not macOS"
        assert Config.get_default_config_path() == old / "config.yaml"
        assert storage.manifest_path() == old / "upload_manifest.sqlite3"
        assert storage.log_file_path() == old / "agent.log"
        assert not (home / "Library").exists()

    def test_non_macos_fresh_defaults(self, monkeypatch, home):
        monkeypatch.setattr(sys, "platform", "linux")
        assert Config.get_default_config_path() == old_dir(home) / "config.yaml"
        assert storage.manifest_path() == old_dir(home) / "upload_manifest.sqlite3"
        assert storage.log_file_path() == old_dir(home) / "agent.log"


# ----------------------------------------------------------------------
# Migration
# ----------------------------------------------------------------------


class TestMigration:
    def test_old_layout_moves_everything_and_removes_empty_folder(self, mac, home, mock_keychain):
        old = old_layout(home, rows=7, logs=5)
        report = migrate()

        assert report.failed == []
        names = sorted(dst.name for _src, dst in report.moved)
        assert names == sorted(
            ["config.yaml", "upload_manifest.sqlite3", "agent.log"] + [f"agent.log.{i}" for i in range(1, 6)]
        )
        assert report.removed_old_dir and not old.exists()
        assert (new_data(home) / "config.yaml").read_text() == CONFIG_TEXT
        assert stat.S_IMODE((new_data(home) / "config.yaml").stat().st_mode) == 0o600
        assert count_rows(new_data(home) / "upload_manifest.sqlite3") == 7
        assert (new_logs(home) / "agent.log.5").read_text() == "rotated 5\n"
        assert Config.load().web.port == 5601

    def test_manifest_rows_identical_after_migration(self, mac, home, test_config):
        old_layout(home, rows=0, logs=0)
        before = UploadManifest.for_config(test_config)
        assert before.db_path == old_dir(home) / "upload_manifest.sqlite3"
        for i in range(25):
            before._run(
                "INSERT INTO files (api_host, path, size, mtime_ns, sha256, uploaded_at) VALUES (?, ?, 1, 1, 'h', 'x')",
                (before.api_host, f"/n/{i}.rm"),
            )
        rows_before = before.entries()

        migrate()
        after = UploadManifest.for_config(test_config)
        assert after.db_path == new_data(home) / "upload_manifest.sqlite3"
        assert after.entries() == rows_before
        assert len(after.entries()) == 25

    def test_foreign_files_stay_and_folder_is_kept(self, mac, home):
        old = old_layout(home)
        (old / "config.yaml.dev").write_text("dev")
        (old / "config.yaml.test-backup-20261001").write_text("backup")
        report = migrate()
        assert report.failed == [] and not report.removed_old_dir
        assert sorted(p.name for p in old.iterdir()) == ["config.yaml.dev", "config.yaml.test-backup-20261001"]

    def test_new_wins_and_old_is_untouched(self, mac, home, mock_keychain):
        old = old_layout(home, rows=4)
        new_data(home).mkdir(parents=True, mode=0o700)
        (new_data(home) / "config.yaml").write_text("web:\n  port: 5700\n")
        make_manifest(new_data(home) / "upload_manifest.sqlite3", 2)
        old_config, old_db = (old / "config.yaml").read_bytes(), (old / "upload_manifest.sqlite3").read_bytes()

        report = migrate()
        assert (old / "config.yaml").read_bytes() == old_config
        assert (old / "upload_manifest.sqlite3").read_bytes() == old_db
        assert Config.load().web.port == 5700
        assert count_rows(storage.manifest_path()) == 2
        assert {p.name for p, _ in report.kept} == {"config.yaml", "upload_manifest.sqlite3"}
        assert old.exists()

    def test_second_run_is_a_no_op(self, mac, home):
        old_layout(home)
        migrate()
        report = migrate()
        assert report.moved == [] and report.failed == [] and report.kept == []

    def test_explicit_config_no_migration(self, mac, home, tmp_path, monkeypatch, mock_keychain):
        old = old_layout(home)
        custom = tmp_path / "custom.yaml"
        custom.write_text("web:\n  port: 5802\n")

        report = migrate(custom)
        assert report.skipped == "config file given explicitly"
        assert (old / "config.yaml").exists() and (old / "upload_manifest.sqlite3").exists()
        # Manifest and log are not placed beside the override (as before): the old ones stay in use
        assert storage.manifest_path() == old / "upload_manifest.sqlite3"
        assert storage.log_file_path() == old / "agent.log"
        config = Config.load(custom)
        config.sync.max_pages_per_notebook = 4
        config.save()
        assert "max_pages_per_notebook: 4" in custom.read_text()

        monkeypatch.setenv("RMIRROR_CONFIG_PATH", str(custom))
        report = migrate()
        assert report.skipped == "config file given explicitly"
        assert (old / "config.yaml").exists()
        assert Config.load().web.port == 5802

    def test_save_writes_to_the_loaded_file(self, mac, home, mock_keychain):
        old_layout(home)
        migrate()
        config = Config.load()
        config.sync.max_pages_per_notebook = 11
        config.save()
        assert "max_pages_per_notebook: 11" in (new_data(home) / "config.yaml").read_text()
        assert not old_dir(home).exists()


# ----------------------------------------------------------------------
# SQLite journal files
# ----------------------------------------------------------------------


def wal_files_with_uncheckpointed_rows(target: Path, rows: int) -> None:
    """Copy a WAL-mode database while its committed rows are still only in the -wal (a crash)."""
    work = target.parent / "work"
    work.mkdir()
    db = work / "m.sqlite3"
    make_manifest(db, 0)
    conn = sqlite3.connect(db)
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA wal_autocheckpoint=0")
    with conn:
        for i in range(rows):
            conn.execute(
                "INSERT INTO files (api_host, path, size, mtime_ns, sha256, uploaded_at) VALUES ('h', ?, 1, 1, 'h', 'x')",
                (f"/w/{i}",),
            )
    assert (work / "m.sqlite3-wal").stat().st_size > 0
    for suffix in ("", "-wal", "-shm"):
        shutil.copyfile(f"{db}{suffix}", f"{target}{suffix}")
    conn.close()
    shutil.rmtree(work)


class TestSqliteSidecars:
    def test_wal_rows_survive_the_move(self, mac, home):
        old = old_dir(home)
        old.mkdir(parents=True)
        wal_files_with_uncheckpointed_rows(old / "upload_manifest.sqlite3", 6)

        report = migrate()
        assert report.failed == []
        new_db = new_data(home) / "upload_manifest.sqlite3"
        assert count_rows(new_db) == 6
        assert not old.exists()

    def test_wal_moves_with_database_when_it_cannot_be_checkpointed(self, mac, home):
        old = old_dir(home)
        old.mkdir(parents=True)
        wal_files_with_uncheckpointed_rows(old / "upload_manifest.sqlite3", 4)

        with patch.object(storage, "_settle_sqlite"):
            report = migrate()
        assert report.failed == []
        new_db = new_data(home) / "upload_manifest.sqlite3"
        assert Path(f"{new_db}-wal").exists()
        assert count_rows(new_db) == 4
        assert not old.exists()

    def test_hot_rollback_journal_is_applied_not_lost(self, mac, home):
        old = old_dir(home)
        make_manifest(old / "upload_manifest.sqlite3", 3)
        db = old / "upload_manifest.sqlite3"
        # A transaction that crashed half-way: the hot journal holds the pre-crash pages
        work = home / "work"
        work.mkdir()
        shutil.copyfile(db, work / "m.sqlite3")
        conn = sqlite3.connect(work / "m.sqlite3", isolation_level=None)
        conn.execute("PRAGMA cache_size=1")
        conn.execute("BEGIN")
        conn.execute("DELETE FROM files")
        conn.execute("INSERT INTO files (api_host, path, size, mtime_ns, sha256) VALUES ('h', '/x', 1, 1, 'h')")
        # Spill to disk so the main file is modified and the journal is hot
        conn.execute("CREATE TABLE filler (x)")
        conn.execute("INSERT INTO filler VALUES (zeroblob(200000))")
        if not (work / "m.sqlite3-journal").exists():
            conn.close()
            pytest.skip("SQLite did not leave a journal on disk")
        shutil.copyfile(work / "m.sqlite3", db)
        shutil.copyfile(work / "m.sqlite3-journal", f"{db}-journal")
        conn.close()

        with patch.object(storage, "_settle_sqlite"):  # the journal itself must move with the db
            migrate()
        assert count_rows(new_data(home) / "upload_manifest.sqlite3") == 3


# ----------------------------------------------------------------------
# Interrupted moves and failures
# ----------------------------------------------------------------------


class TestInterrupted:
    def test_manifest_moved_but_config_not(self, mac, home, mock_keychain):
        old = old_layout(home, rows=4)
        new_data(home).mkdir(parents=True, mode=0o700)
        os.replace(old / "upload_manifest.sqlite3", new_data(home) / "upload_manifest.sqlite3")

        report = migrate()
        assert report.failed == []
        assert (new_data(home) / "config.yaml").read_text() == CONFIG_TEXT
        assert count_rows(storage.manifest_path()) == 4
        assert not old.exists()

    def test_crash_before_the_main_file_was_linked(self, mac, home):
        old = old_dir(home)
        old.mkdir(parents=True)
        wal_files_with_uncheckpointed_rows(old / "upload_manifest.sqlite3", 5)
        real_place = storage._place

        def place(src, dst):
            if dst.name == "upload_manifest.sqlite3":
                raise KeyboardInterrupt  # "power cut" after the journal files were linked
            real_place(src, dst)

        with patch.object(storage, "_settle_sqlite"), patch.object(storage, "_place", place):
            with pytest.raises(KeyboardInterrupt):
                storage.ensure_private_dir(new_data(home))
                storage.ensure_private_dir(new_logs(home))
                storage._migrate(storage.MigrationReport())
        new_db = new_data(home) / "upload_manifest.sqlite3"
        assert not new_db.exists() and Path(f"{new_db}-wal").exists()
        # This run: the old database (with its WAL) is the one in use
        assert storage.manifest_path() == old / "upload_manifest.sqlite3"

        migrate()
        assert count_rows(new_db) == 5
        assert not old.exists()

    def test_crash_after_the_main_file_was_linked(self, mac, home):
        old = old_layout(home, rows=6, logs=0)
        os.unlink(old / "agent.log")
        real_unlink = storage._unlink

        def unlink(path):
            if path == old / "upload_manifest.sqlite3":
                raise KeyboardInterrupt
            real_unlink(path)

        with patch.object(storage, "_unlink", unlink):
            with pytest.raises(KeyboardInterrupt):
                storage.ensure_private_dir(new_data(home))
                storage.ensure_private_dir(new_logs(home))
                storage._migrate(storage.MigrationReport())
        new_db = new_data(home) / "upload_manifest.sqlite3"
        assert os.path.samefile(new_db, old / "upload_manifest.sqlite3")
        assert storage.manifest_path() == new_db

        report = migrate()
        assert report.failed == []
        assert count_rows(new_db) == 6
        assert not old.exists()

    def test_crash_after_config_link_before_unlink(self, mac, home, mock_keychain):
        old = old_dir(home)
        old.mkdir(parents=True)
        (old / "config.yaml").write_text(CONFIG_TEXT)
        new_data(home).mkdir(parents=True, mode=0o700)
        os.link(old / "config.yaml", new_data(home) / "config.yaml")

        migrate()
        assert not old.exists()
        assert Config.load().web.port == 5601

    def test_stale_copy_temp_files_are_removed(self, mac, home):
        new_data(home).mkdir(parents=True, mode=0o700)
        stale = new_data(home) / ".config.yaml.migrating-abc.tmp"
        stale.write_text("half")
        migrate()
        assert not stale.exists()

    def test_cross_volume_copy_path(self, mac, home):
        old = old_layout(home, rows=8)

        def no_links(src, dst, follow_symlinks=True):
            raise OSError(18, "Cross-device link")  # EXDEV

        real_link = os.link
        with patch.object(storage.os, "link", side_effect=lambda s, d, **kw: (
            no_links(s, d) if Path(s).parent == old else real_link(s, d)
        )):
            report = migrate()
        assert report.failed == []
        assert count_rows(new_data(home) / "upload_manifest.sqlite3") == 8
        assert stat.S_IMODE((new_data(home) / "config.yaml").stat().st_mode) == 0o600
        assert not old.exists()
        assert not [p for p in new_data(home).iterdir() if ".migrating-" in p.name]

    def test_failed_move_runs_from_old_place_without_empty_manifest(self, mac, home, test_config):
        old = old_layout(home, rows=5)
        new_data(home).mkdir(parents=True, mode=0o700)
        os.chmod(new_data(home), 0o500)  # cannot create files there
        try:
            report = migrate()
            assert {dst.name for _s, dst, _r in report.failed} == {"config.yaml", "upload_manifest.sqlite3"}
            assert Config.get_default_config_path() == old / "config.yaml"
            manifest = UploadManifest.for_config(test_config)
            assert manifest.db_path == old / "upload_manifest.sqlite3"
            assert count_rows(manifest.db_path) == 5
            assert not (new_data(home) / "upload_manifest.sqlite3").exists()
        finally:
            os.chmod(new_data(home), 0o700)

        report = migrate()  # next start: moved
        assert report.failed == []
        assert count_rows(new_data(home) / "upload_manifest.sqlite3") == 5
        assert not old.exists()

    def test_failed_log_move_keeps_logging_to_old_file(self, mac, home):
        old = old_layout(home, rows=1, logs=0)
        new_logs(home).mkdir(parents=True, mode=0o700)
        os.chmod(new_logs(home), 0o500)
        try:
            report = migrate()
            assert [dst.name for _s, dst, _r in report.failed] == ["agent.log"]
            assert storage.log_file_path() == old / "agent.log"
        finally:
            os.chmod(new_logs(home), 0o700)

    def test_symlinked_config_is_left_in_place(self, mac, home, tmp_path, mock_keychain):
        old = old_dir(home)
        old.mkdir(parents=True)
        target = tmp_path / "dotfiles-config.yaml"
        target.write_text(CONFIG_TEXT)
        (old / "config.yaml").symlink_to(target)
        report = migrate()
        assert [p.name for p, _ in report.kept] == ["config.yaml"]
        assert Config.get_default_config_path() == old / "config.yaml"
        assert Config.load().web.port == 5601


# ----------------------------------------------------------------------
# Concurrency
# ----------------------------------------------------------------------


class TestConcurrency:
    def test_running_core_blocks_migration(self, mac, home):
        old = old_layout(home)
        storage.ensure_private_dir(new_data(home))
        fd = os.open(new_data(home), os.O_RDONLY)
        try:
            fcntl.flock(fd, fcntl.LOCK_SH)  # another core is running
            report = migrate()
            assert report.skipped == "another rMirror process is running"
            assert (old / "config.yaml").exists() and (old / "upload_manifest.sqlite3").exists()
        finally:
            os.close(fd)

    def test_started_core_holds_the_lock(self, mac, home):
        old_layout(home)
        storage.prepare_storage()
        fd = os.open(new_data(home), os.O_RDONLY)
        try:
            with pytest.raises(BlockingIOError):
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        finally:
            os.close(fd)
            storage._release_run_lock()

    @pytest.mark.real_port_check
    def test_two_processes_starting_together(self, home):
        if sys.platform != "darwin":
            pytest.skip("migration runs on macOS only")
        old = old_layout(home, rows=9, logs=3)
        (old / "config.yaml").write_text(f"web:\n  port: {free_port()}\n")
        code = (
            "import sys; from app import storage; r = storage.prepare_storage(); "
            "print(len(r.moved), len(r.failed), r.skipped); sys.stdout.flush()"
        )
        env = {**os.environ, "HOME": str(home)}
        env.pop("RMIRROR_CONFIG_PATH", None)
        procs = [
            subprocess.Popen([sys.executable, "-c", code], cwd=AGENT_DIR, env=env, stdout=subprocess.PIPE, text=True)
            for _ in range(2)
        ]
        outputs = [p.communicate(timeout=60)[0].split() for p in procs]
        assert all(p.returncode == 0 for p in procs)
        moved = sorted(int(o[0]) for o in outputs)
        assert moved == [0, 6]  # config, manifest, 4 logs: moved once, by one of them
        assert all(o[1] == "0" for o in outputs)
        assert count_rows(new_data(home) / "upload_manifest.sqlite3") == 9
        assert not old.exists()


# ----------------------------------------------------------------------
# An older build (takes no lock) still running: it holds the port
# ----------------------------------------------------------------------


def listening(port: int, family=socket.AF_INET, host="127.0.0.1") -> socket.socket:
    sock = socket.socket(family, socket.SOCK_STREAM)
    sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    if family == socket.AF_INET6:
        sock.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 1)
    sock.bind((host, port))
    sock.listen(1)
    return sock


@pytest.mark.real_port_check
class TestOlderCoreRunning:
    @pytest.mark.parametrize("family, host", [(socket.AF_INET, "127.0.0.1"), (socket.AF_INET6, "::1")])
    def test_port_taken_nothing_moves_then_next_start_migrates(self, mac, home, test_config, family, host):
        old = old_layout(home, rows=5)
        port = free_port()
        (old / "config.yaml").write_text(f"web:\n  port: {port}\n")
        before = {p: p.read_bytes() for p in old.iterdir()}

        with listening(port, family, host):
            with patch.object(storage, "_settle_sqlite") as settle:
                report = migrate()
            settle.assert_not_called()
            assert report.skipped == f"port {port} is in use (another rMirror may be running)"
            assert report.moved == [] and report.failed == []
            assert {p: p.read_bytes() for p in old.iterdir()} == before
            # Paths resolve to the old files (what exists), never new empty ones
            assert Config.get_default_config_path() == old / "config.yaml"
            assert UploadManifest.for_config(test_config).db_path == old / "upload_manifest.sqlite3"
            assert storage.log_file_path() == old / "agent.log"

        report = migrate()  # the old core is gone: the next start moves everything
        assert report.skipped is None and report.failed == []
        assert count_rows(new_data(home) / "upload_manifest.sqlite3") == 5
        assert not old.exists()

    def test_default_port_used_when_config_has_none(self, mac, home, monkeypatch):
        old = old_layout(home)
        (old / "config.yaml").write_text("sync:\n  max_pages_per_notebook: 3\n")
        seen = []
        monkeypatch.setattr(storage, "port_in_use", lambda port: seen.append(port) or True)
        assert migrate().skipped.startswith("port 5555 ")
        assert seen == [5555]

    def test_env_port_is_honoured(self, mac, home, monkeypatch):
        old = old_layout(home)
        # Same precedence as Config.load: a port in the file wins over the env var
        (old / "config.yaml").write_text("sync:\n  max_pages_per_notebook: 3\n")
        monkeypatch.setenv("RMIRROR_WEB_PORT", "5612")
        seen = []
        monkeypatch.setattr(storage, "port_in_use", lambda port: seen.append(port) or True)
        migrate()
        assert seen == [5612]

    def test_check_creates_no_files_or_folders(self, mac, home):
        old = old_layout(home)
        port = free_port()
        (old / "config.yaml").write_text(f"web:\n  port: {port}\n")
        before = all_files(home)
        with listening(port):
            assert storage.port_in_use(port)
            assert migrate().skipped.startswith(f"port {port} ")
        assert all_files(home) == before
        assert not (home / "Library").exists()

    def test_port_check_only_when_there_is_something_to_move(self, mac, home, monkeypatch):
        monkeypatch.setattr(storage, "port_in_use", lambda port: pytest.fail("checked without an old folder"))
        assert migrate().skipped is None

    def test_free_port_is_free(self):
        assert not storage.port_in_use(free_port())
