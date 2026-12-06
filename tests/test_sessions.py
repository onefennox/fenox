import os
import stat
import time
from pathlib import Path

from fenox.core import devices
from fenox.core.config import Store
from fenox.core.sessions import SessionManager

FAKE_FLUTTER = """#!/usr/bin/env python3
import json, os, signal, sys, time

argv = sys.argv
attach = "attach" in argv
app_id = "fake-app-1"


def send(message):
    print(json.dumps([message]), flush=True)


def event(name, params):
    send({"event": name, "params": params})


event("daemon.connected", {"version": "0.6.1", "pid": os.getpid()})
event("app.start", {"appId": app_id, "deviceId": "emulator-5554",
                    "launchMode": "attach" if attach else "run", "mode": "debug"})
event("app.progress", {"appId": app_id, "id": "0", "progressId": "build",
                       "message": "Running Gradle task 'assembleDebug'...", "finished": False})
event("app.progress", {"appId": app_id, "id": "0", "progressId": "build", "finished": True})
event("app.progress", {"appId": app_id, "id": "1", "progressId": "install",
                       "message": "Installing build/app/outputs/flutter-apk/app-debug.apk...", "finished": False})
event("app.started", {"appId": app_id})
event("app.debugPort", {"appId": app_id, "port": 12345, "wsUri": "ws://127.0.0.1:12345/AbCdEf/ws"})
event("app.devTools", {"appId": app_id, "uri": "http://127.0.0.1:12345/AbCdEf/devtools/"})
event("app.log", {"appId": app_id, "log": "Launching lib/main.dart on device in debug mode..."})

for line in sys.stdin:
    try:
        messages = json.loads(line)
    except ValueError:
        continue
    for message in messages:
        method = message.get("method")
        identifier = message.get("id")
        if method == "app.restart":
            full = bool((message.get("params") or {}).get("fullRestart"))
            send({"id": identifier,
                  "result": {"code": 0,
                             "message": "Restarted application" if full else "Reloaded 1 of 1 libraries"}})
        elif method == "app.stop":
            send({"id": identifier, "result": True})
            sys.exit(0)
"""


def _install_fake_flutter(tmp_path: Path, monkeypatch) -> None:
    bindir = tmp_path / "bin"
    bindir.mkdir()
    flutter = bindir / "flutter"
    flutter.write_text(FAKE_FLUTTER)
    flutter.chmod(flutter.stat().st_mode | stat.S_IEXEC | stat.S_IXGRP | stat.S_IXOTH)
    monkeypatch.setenv("PATH", f"{bindir}:{os.environ['PATH']}")


def _project(store: Store, tmp_path: Path) -> None:
    project = tmp_path / "demo"
    project.mkdir()
    store.upsert_project("demo", {"path": str(project), "port": "4000", "api_local": "http://localhost:4000/api"})


def _wait_for(predicate, timeout: float = 10.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        value = predicate()
        if value:
            return value
        time.sleep(0.1)
    return None


def test_session_runs_reloads_and_stops(tmp_path, monkeypatch):
    _install_fake_flutter(tmp_path, monkeypatch)
    monkeypatch.setattr(devices, "resolve_serial", lambda store, alias: "emulator-5554" if alias == "phone" else None)

    store = Store(tmp_path).load()
    _project(store, tmp_path)
    manager = SessionManager(store)

    session = manager.start("demo", "phone", "local")
    assert _wait_for(lambda: session.status == "running" and session.vm_service)
    assert session.vm_service == "http://127.0.0.1:12345/AbCdEf/"
    transcript = "\n".join(session.transcript())
    assert "Launching lib/main.dart" in transcript
    assert "$ " in transcript and "flutter run" in transcript
    assert "Device: phone (emulator-5554)" in transcript

    assert session.reload() is True
    assert _wait_for(lambda: "Reloaded 1 of 1 libraries" in "\n".join(session.transcript()))

    assert session.restart() is True
    assert _wait_for(lambda: "Restarted application" in "\n".join(session.transcript()))

    session.stop()
    assert _wait_for(lambda: not session.is_active())
    assert session.status == "stopped"
    assert manager.get(session.id) is None


def test_session_records_history(tmp_path, monkeypatch):
    _install_fake_flutter(tmp_path, monkeypatch)
    monkeypatch.setattr(devices, "revive", lambda store, alias: ("emulator-5554", ""))
    monkeypatch.setattr(devices, "resolve_serial", lambda store, alias: "emulator-5554")

    store = Store(tmp_path).load()
    _project(store, tmp_path)
    manager = SessionManager(store)
    session = manager.start("demo", "phone", "local")
    _wait_for(lambda: session.status == "running")
    session.stop()
    _wait_for(lambda: not session.is_active())

    history = store.sessions()
    assert history and history[0]["id"] == session.id
    assert history[0]["status"] == "stopped"


def test_orphan_sessions_are_marked_lost(tmp_path):
    store = Store(tmp_path).load()
    store.upsert_session({
        "id": "ghost", "project": "demo", "device": "phone", "mode": "local",
        "status": "running", "pid": 999999, "started_at": "2026-01-01T00:00:00",
    })
    SessionManager(store)
    assert store.session("ghost")["status"] == "lost"


def test_run_routes_start_control_and_stop(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from fenox.server.app import create_app

    _install_fake_flutter(tmp_path, monkeypatch)
    monkeypatch.setattr(devices, "revive", lambda store, alias: ("emulator-5554", ""))
    monkeypatch.setattr(devices, "resolve_serial", lambda store, alias: "emulator-5554")

    app = create_app(data_dir=tmp_path / "data")
    project = tmp_path / "demo"
    project.mkdir()
    with TestClient(app) as client:
        client.post("/api/setup", json={"password": "a-strong-owner-password"})
        client.app.state.store.upsert_project(
            "demo", {"path": str(project), "port": "4000", "api_local": "http://localhost:4000/api"}
        )

        created = client.post("/api/runs", json={"project": "demo", "device": "phone", "mode": "local"})
        assert created.status_code == 201, created.text
        run_id = created.json()["id"]

        assert _wait_for(lambda: client.get(f"/api/runs/{run_id}").json()["status"] == "running")
        assert client.post(f"/api/runs/{run_id}/reload").status_code == 200
        assert client.get(f"/api/runs/{run_id}/log").json()["lines"]

        assert client.post(f"/api/runs/{run_id}/stop").status_code == 200
        assert _wait_for(lambda: client.get(f"/api/runs/{run_id}").json()["status"] == "stopped")


def test_start_rejects_an_unreachable_device(tmp_path, monkeypatch):
    _install_fake_flutter(tmp_path, monkeypatch)
    monkeypatch.setattr(devices, "resolve_serial", lambda store, alias: None)
    store = Store(tmp_path).load()
    _project(store, tmp_path)
    manager = SessionManager(store)
    try:
        manager.start("demo", "phone", "local")
    except ValueError as exc:
        assert "not reachable" in str(exc)
    else:
        raise AssertionError("expected a ValueError")


def test_install_says_how_big_the_upload_is(tmp_path, monkeypatch):
    """A bare "Installing..." over a slow link is indistinguishable from a hang."""
    from fenox.core import runplan

    _install_fake_flutter(tmp_path, monkeypatch)
    monkeypatch.setattr(devices, "revive", lambda store, alias: ("emulator-5554", ""))
    monkeypatch.setattr(devices, "resolve_serial", lambda store, alias: "emulator-5554")
    store = Store(tmp_path).load()
    _project(store, tmp_path)

    apk = tmp_path / "demo" / runplan.DEBUG_APK
    apk.parent.mkdir(parents=True, exist_ok=True)
    apk.write_bytes(b"x" * (3 * 1024 * 1024))

    manager = SessionManager(store)
    session = manager.start("demo", "phone", "local")
    assert _wait_for(lambda: any("Uploading 3 MB" in line for line in session.transcript()))
    session.stop()
    assert _wait_for(lambda: not session.is_active())


def test_session_start_failure_is_visible_in_the_terminal(tmp_path, monkeypatch):
    _install_fake_flutter(tmp_path, monkeypatch)
    monkeypatch.setattr(devices, "revive", lambda store, alias: ("emulator-5554", ""))
    monkeypatch.setattr(devices, "resolve_serial", lambda store, alias: "emulator-5554")

    from fenox.core import machine

    def explode(self):
        raise OSError("pty unavailable")

    monkeypatch.setattr(machine.MachineRun, "start", explode, raising=True)
    store = Store(tmp_path).load()
    _project(store, tmp_path)
    manager = SessionManager(store)

    session = manager.start("demo", "phone", "local")
    assert session.status == "failed"
    assert "could not start Flutter: pty unavailable" in "\n".join(session.transcript())
    assert manager.get(session.id) is None


def test_session_can_run_a_web_server_without_a_phone(tmp_path, monkeypatch):
    _install_fake_flutter(tmp_path, monkeypatch)
    monkeypatch.setattr(devices, "resolve_serial", lambda store, alias: (_ for _ in ()).throw(AssertionError("adb should not be used")))

    store = Store(tmp_path).load()
    _project(store, tmp_path)
    manager = SessionManager(store)
    session = manager.start("demo", "web-server", "local", "0.0.0.0", 8090, ["AMAYAH_HOST=amayah.profynix.com"])

    assert session.serial == "web-server"
    assert "--web-hostname=0.0.0.0" in session.argv
    assert "--web-port=8090" in session.argv
    assert "--dart-define=AMAYAH_HOST=amayah.profynix.com" in session.argv
    summary = session.summary()
    assert summary["web_hostname"] == "0.0.0.0"
    assert summary["web_port"] == 8090
    assert summary["extra_defines"] == ["AMAYAH_HOST=amayah.profynix.com"]
    assert _wait_for(lambda: session.status == "running")
    session.stop()
    assert _wait_for(lambda: not session.is_active())
    historical = next(row for row in manager.list() if row["id"] == session.id)
    assert historical["extra_defines"] == ["AMAYAH_HOST=amayah.profynix.com"]
    assert historical["web_port"] == 8090


def test_batch_run_preserves_launch_configuration_in_history(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient

    from fenox.server.app import create_app

    _install_fake_flutter(tmp_path, monkeypatch)
    monkeypatch.setattr(devices, "revive", lambda store, alias: ("emulator-5554", ""))
    monkeypatch.setattr(devices, "resolve_serial", lambda store, alias: "emulator-5554")

    app = create_app(data_dir=tmp_path / "data")
    project = tmp_path / "demo"
    project.mkdir()
    with TestClient(app) as client:
        client.post("/api/setup", json={"password": "a-strong-owner-password"})
        client.app.state.store.upsert_project(
            "demo", {"path": str(project), "port": "4000", "api_local": "http://localhost:4000/api"}
        )
        response = client.post("/api/runs/batch", json={
            "project": "demo", "devices": ["phone"], "mode": "local",
            "web_hostname": "dev.example.com", "web_port": 9123,
            "extra_defines": ["FEATURE_FLAG=true"],
        })
        assert response.status_code == 201, response.text
        started = response.json()["started"]
        assert len(started) == 1
        run_id = started[0]["id"]
        assert started[0]["extra_defines"] == ["FEATURE_FLAG=true"]

        assert client.post(f"/api/runs/{run_id}/stop").status_code == 200
        assert _wait_for(lambda: client.get(f"/api/runs/{run_id}").json()["status"] == "stopped")
        historical = client.get(f"/api/runs/{run_id}").json()
        assert historical["web_hostname"] == "dev.example.com"
        assert historical["web_port"] == 9123
        assert historical["extra_defines"] == ["FEATURE_FLAG=true"]
