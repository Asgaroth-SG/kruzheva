#!/usr/bin/env python3
"""Make a checked, private copy of the running Kruzheva SQLite database."""
import argparse
from contextlib import closing
import os
from pathlib import Path
import sqlite3
import tempfile
from time import monotonic


def snapshot(source: Path, destination: Path) -> None:
    source = source.resolve(strict=True)
    if not source.is_file():
        raise ValueError("Исходная база должна быть файлом.")
    directory = destination.parent.resolve(strict=True)
    target = directory / destination.name
    if target.exists() or target.is_symlink():
        raise FileExistsError("Файл назначения уже существует.")

    fd, filename = tempfile.mkstemp(prefix=".kruzheva-snapshot-", dir=directory)
    os.close(fd)
    temporary = Path(filename)
    try:
        # Use SQLite's online backup API so committed WAL pages are included.
        with closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True, timeout=5)) as live:
            with closing(sqlite3.connect(temporary)) as copy:
                deadline = monotonic() + 120

                def check_deadline(status, remaining, total):
                    if monotonic() > deadline:
                        raise TimeoutError("Не удалось получить стабильный снимок за две минуты.")

                live.backup(copy, pages=128, progress=check_deadline, sleep=0.05)
                copy.execute("PRAGMA journal_mode=DELETE").fetchone()
                if copy.execute("PRAGMA integrity_check").fetchall() != [("ok",)]:
                    raise ValueError("SQLite integrity_check не пройден.")
                tables = {row[0] for row in copy.execute("SELECT name FROM sqlite_master WHERE type='table'")}
                if not {"workspace", "reservations", "blocks"} <= tables:
                    raise ValueError("В SQLite нет ожидаемых таблиц «Кружев».")
        with temporary.open("rb") as stream:
            os.fsync(stream.fileno())
        # Publish only a validated copy and never replace an existing file.
        os.link(temporary, target)
        directory_fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
        try:
            os.fsync(directory_fd)
        finally:
            os.close(directory_fd)
    finally:
        temporary.unlink(missing_ok=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        snapshot(args.database, args.destination)
    except (OSError, sqlite3.Error, ValueError) as error:
        parser.exit(1, f"Снимок не завершён: {error}\n")
    print("Снимок SQLite создан; integrity_check: ok.")


if __name__ == "__main__":
    main()
