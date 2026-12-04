"""The log files stay small and readable by the user only."""

import logging
import os
import stat

from app.logging_config import (
    LOG_BACKUP_COUNT,
    LOG_FILE_MODE,
    PrivateRotatingFileHandler,
    tidy_old_logs,
)


def mode(path) -> int:
    return stat.S_IMODE(os.stat(path).st_mode)


def make_handler(log_file, max_bytes=200, backups=LOG_BACKUP_COUNT):
    handler = PrivateRotatingFileHandler(log_file, maxBytes=max_bytes, backupCount=backups, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(message)s"))
    return handler


def emit(handler, text):
    handler.emit(logging.LogRecord("t", logging.INFO, __file__, 1, text, None, None))


class TestPrivateLog:
    def test_new_log_is_user_only_whatever_the_umask(self, tmp_path):
        old = os.umask(0o022)
        try:
            handler = make_handler(tmp_path / "agent.log")
            emit(handler, "hello")
            handler.close()
        finally:
            os.umask(old)
        assert mode(tmp_path / "agent.log") == LOG_FILE_MODE

    def test_existing_world_readable_log_is_tightened_and_kept(self, tmp_path):
        log_file = tmp_path / "agent.log"
        log_file.write_text("earlier line\n")
        os.chmod(log_file, 0o644)
        handler = make_handler(log_file, max_bytes=10_000)
        emit(handler, "new line")
        handler.close()
        assert mode(log_file) == LOG_FILE_MODE
        assert log_file.read_text() == "earlier line\nnew line\n"

    def test_rotated_files_stay_private_and_capped(self, tmp_path):
        log_file = tmp_path / "agent.log"
        handler = make_handler(log_file, max_bytes=100, backups=2)
        for i in range(60):
            emit(handler, f"line {i:03d} " + "x" * 30)
        handler.close()
        names = sorted(p.name for p in tmp_path.iterdir())
        assert names == ["agent.log", "agent.log.1", "agent.log.2"]
        assert all(mode(p) == LOG_FILE_MODE for p in tmp_path.iterdir())


class TestTidyOldLogs:
    def test_drops_rotations_beyond_the_limit_and_tightens_the_rest(self, tmp_path):
        log_file = tmp_path / "agent.log"
        for name in ["agent.log", "agent.log.1", "agent.log.3", "agent.log.4", "agent.log.5"]:
            (tmp_path / name).write_text(name)
            os.chmod(tmp_path / name, 0o644)
        tidy_old_logs(log_file, backup_count=3)
        assert sorted(p.name for p in tmp_path.iterdir()) == ["agent.log", "agent.log.1", "agent.log.3"]
        assert mode(tmp_path / "agent.log.1") == LOG_FILE_MODE
        assert mode(tmp_path / "agent.log.3") == LOG_FILE_MODE

    def test_leaves_other_files_alone(self, tmp_path):
        log_file = tmp_path / "agent.log"
        keep = ["core-failures.log", "agent.log.bak", "agent.log.9x", "stdout.log"]
        for name in keep:
            (tmp_path / name).write_text(name)
            os.chmod(tmp_path / name, 0o644)
        (tmp_path / "agent.log.7").mkdir()
        tidy_old_logs(log_file, backup_count=3)
        assert sorted(p.name for p in tmp_path.iterdir()) == sorted(keep + ["agent.log.7"])
        assert all(mode(tmp_path / name) == 0o644 for name in keep)

    def test_missing_folder_is_not_an_error(self, tmp_path):
        tidy_old_logs(tmp_path / "nowhere" / "agent.log")
