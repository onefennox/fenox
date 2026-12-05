import sqlite3

from fenox.core.db import Database


def test_session_configuration_migration_preserves_existing_history(tmp_path):
    path = tmp_path / "fenox.db"
    connection = sqlite3.connect(path)
    connection.executescript(
        """
        CREATE TABLE schema_version (version INTEGER NOT NULL);
        INSERT INTO schema_version (version) VALUES (2);
        CREATE TABLE sessions (
            id TEXT PRIMARY KEY,
            project TEXT NOT NULL,
            device TEXT,
            mode TEXT NOT NULL,
            status TEXT NOT NULL,
            pid INTEGER,
            argv TEXT,
            cwd TEXT,
            vm_service TEXT,
            devtools TEXT,
            exit_code INTEGER,
            started_at TEXT NOT NULL,
            ended_at TEXT
        );
        INSERT INTO sessions (id, project, device, mode, status, started_at)
        VALUES ('old-run', 'demo', 'phone', 'local', 'stopped', '2026-01-01T00:00:00');
        """
    )
    connection.commit()
    connection.close()

    database = Database(path)
    columns = {row["name"] for row in database.query("PRAGMA table_info(sessions)")}
    row = database.query_one("SELECT * FROM sessions WHERE id = 'old-run'")

    assert {"web_hostname", "web_port", "extra_defines"} <= columns
    assert row["project"] == "demo"
    assert row["web_hostname"] == "0.0.0.0"
    assert row["web_port"] == 8090
    assert row["extra_defines"] == "[]"
    assert database.query_one("SELECT version FROM schema_version")["version"] == 3
    database.close()
