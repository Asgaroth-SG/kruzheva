"""Encrypt, decrypt and verify a synthetic snapshot; no real records or keys."""
from contextlib import closing
from pathlib import Path
import os
import sqlite3
import stat
import subprocess
import tempfile

script = Path(__file__).with_name("backup-kruzheva-encrypted.sh")


def run(source, public, target, name=None, ok=True):
    args = ["bash", str(script), str(source), str(public), str(target)]
    if name:
        args.append(name)
    result = subprocess.run(args, text=True, capture_output=True, timeout=20)
    assert (result.returncode == 0) == ok, (result.stdout, result.stderr)
    return result


with tempfile.TemporaryDirectory(prefix="kruzheva-encrypted-check-") as directory:
    root = Path(directory)
    source, corrupt = root / "source.sqlite", root / "broken.sqlite"
    target, public, identity = root / "out", root / "recipient.pub", root / "fixture.key"
    target.mkdir(mode=0o700)
    env = {**os.environ, "AGE_PASSPHRASE": ""}
    subprocess.run(["age-keygen", "-o", str(identity)], capture_output=True, check=True, timeout=10)
    public.write_bytes(subprocess.check_output(["age-keygen", "-y", str(identity)], timeout=10))
    with closing(sqlite3.connect(source)) as live:
        assert live.execute("PRAGMA journal_mode=WAL").fetchone() == ("wal",)
        live.executescript("""
            CREATE TABLE workspace (note TEXT);
            CREATE TABLE reservations (note TEXT);
            CREATE TABLE blocks (note TEXT);
            INSERT INTO workspace VALUES ('test-committed');
        """)
        live.execute("BEGIN IMMEDIATE")
        live.execute("INSERT INTO workspace VALUES ('test-uncommitted')")
        run(source, public, target, "fixture.sqlite.age")
        live.rollback()

    snapshot = target / "fixture.sqlite.age"
    encrypted = snapshot.read_bytes()
    assert encrypted.startswith(b"age-encryption.org/v1\n")
    assert b"SQLite format" not in encrypted and b"test-committed" not in encrypted
    assert stat.S_IMODE(snapshot.stat().st_mode) == 0o600
    restored = root / "restored.sqlite"
    subprocess.run(["age", "-d", "-i", str(identity), "-o", str(restored), str(snapshot)],
                   env=env, check=True, timeout=10)
    with closing(sqlite3.connect(restored)) as db:
        assert db.execute("PRAGMA integrity_check").fetchall() == [("ok",)]
        assert db.execute("SELECT note FROM workspace").fetchall() == [("test-committed",)]

    other = root / "other.key"
    subprocess.run(["age-keygen", "-o", str(other)], capture_output=True, check=True, timeout=10)
    wrong = subprocess.run(["age", "-d", "-i", str(other), str(snapshot)], env=env,
                           capture_output=True, timeout=10)
    assert wrong.returncode != 0 and not wrong.stdout
    run(source, public, target, "fixture.sqlite.age", ok=False)
    assert snapshot.read_bytes() == encrypted
    alias = target / "existing-link.sqlite.age"
    alias.symlink_to(root / "absent")
    run(source, public, target, alias.name, ok=False)
    assert alias.is_symlink()
    corrupt.write_bytes(b"not sqlite")
    run(corrupt, public, target, "corrupt.sqlite.age", ok=False)
    assert not (target / "corrupt.sqlite.age").exists()
    run(source, public, target, "../unsafe.sqlite.age", ok=False)
    target.chmod(0o755)
    run(source, public, target, "shared.sqlite.age", ok=False)
    target.chmod(0o700)
    run(source, public, target)
    run(source, public, target)
    assert len(list(target.glob("kruzheva-*.sqlite.age"))) == 2
    assert not list(target.glob(".kruzheva-encrypt.*"))
    assert not list(target.glob("*.sqlite"))
print("Encrypted SQLite snapshot: WAL, recovery, wrong key, collisions and cleanup passed")
