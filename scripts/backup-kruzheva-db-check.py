"""Contract checks for the Armbian backup helper; no real server or data."""
from contextlib import closing
from pathlib import Path
import sqlite3
import stat
import subprocess
import sys
import tempfile


def run(source, target, ok=True):
    script = Path(__file__).with_name("backup-kruzheva-db.py")
    result = subprocess.run(
        [sys.executable, str(script), str(source), str(target)],
        text=True, capture_output=True, timeout=15, check=False,
    )
    assert (result.returncode == 0) == ok, (result.stdout, result.stderr)
    return result


with tempfile.TemporaryDirectory(prefix="kruzheva-db-check-") as directory:
    path = Path(directory)
    source = path / "source with # and ?.sqlite"
    target = path / "copy.sqlite"
    with closing(sqlite3.connect(source)) as live:
        assert live.execute("PRAGMA journal_mode=WAL").fetchone() == ("wal",)
        live.executescript("""
            CREATE TABLE workspace (note TEXT);
            CREATE TABLE reservations (note TEXT);
            CREATE TABLE blocks (note TEXT);
            CREATE TABLE archived_event_totals (event_id TEXT PRIMARY KEY, reservation_count INTEGER, invitation_count INTEGER);
            CREATE TABLE personal_data_retention_runs (id INTEGER PRIMARY KEY, completed_at INTEGER, pending_count INTEGER, reservation_count INTEGER, invitation_count INTEGER);
            INSERT INTO archived_event_totals VALUES ('synthetic-concert', 3, 7);
            INSERT INTO personal_data_retention_runs VALUES (1, 1800000000000, 2, 3, 7);
            INSERT INTO workspace VALUES ('committed');
        """)
        live.execute("BEGIN IMMEDIATE")
        live.execute("INSERT INTO workspace VALUES ('not committed')")
        assert Path(str(source) + "-wal").stat().st_size > 0
        assert "integrity_check: ok" in run(source, target).stdout
        with closing(sqlite3.connect(target)) as backup:
            assert backup.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
            assert backup.execute("PRAGMA journal_mode").fetchone() == ("delete",)
            assert backup.execute("SELECT note FROM workspace").fetchall() == [("committed",)]
            assert backup.execute("SELECT * FROM archived_event_totals").fetchall() == [("synthetic-concert", 3, 7)]
            assert backup.execute("SELECT * FROM personal_data_retention_runs").fetchall() == [(1, 1800000000000, 2, 3, 7)]
        assert stat.S_IMODE(target.stat().st_mode) == 0o600
        stored = target.read_bytes()
        run(source, target, ok=False)
        run(source, source, ok=False)
        assert target.read_bytes() == stored
        assert live.execute("SELECT count(*) FROM workspace").fetchone() == (2,)
        live.rollback()

    corrupt = path / "corrupt.sqlite"
    corrupt.write_bytes(b"not a database")
    rejected = path / "should-not-exist.sqlite"
    run(corrupt, rejected, ok=False)
    assert not rejected.exists()
    with closing(sqlite3.connect(path / "other.sqlite")) as other:
        other.execute("CREATE TABLE unrelated (id INTEGER)")
    run(path / "other.sqlite", rejected, ok=False)
    assert not rejected.exists()
    link = path / "existing-link.sqlite"
    link.symlink_to(path / "missing.sqlite")
    run(source, link, ok=False)
    assert link.is_symlink()
    assert not list(path.glob(".kruzheva-snapshot-*"))
    assert not Path(str(target) + "-wal").exists()
print("SQLite backup: WAL, isolation, permissions, refusal and cleanup passed")
