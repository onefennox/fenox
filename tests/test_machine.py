"""The `flutter run --machine` conversation.

A fake child that speaks the protocol proves the two things the supervisor
depends on: events are delivered as they happen, and a command's reply is
matched to its request (so Reload can report success instead of assuming it).
"""
import json
import os
import stat
import sys
import textwrap
import time
from pathlib import Path

from fenox.core.machine import MachineRun

FAKE = textwrap.dedent("""
    import json, os, sys

    def send(message):
        print(json.dumps([message]), flush=True)

    send({"event": "daemon.connected", "params": {"version": "0.6.1", "pid": os.getpid()}})
    send({"event": "app.start", "params": {"appId": "app-1", "launchMode": "run"}})
    send({"event": "app.progress", "params": {"appId": "app-1", "id": "0", "message": "Installing app-debug.apk...", "finished": False}})
    send({"event": "app.started", "params": {"appId": "app-1"}})
    send({"event": "app.debugPort", "params": {"appId": "app-1", "port": 4321, "wsUri": "ws://127.0.0.1:4321/TOKEN/ws"}})

    for line in sys.stdin:
        for message in json.loads(line):
            method = message.get("method")
            if method == "app.restart":
                full = bool(message["params"].get("fullRestart"))
                send({"id": message["id"], "result": {"code": 0,
                      "message": "Restarted application" if full else "Reloaded 2 of 2 libraries"}})
            elif method == "app.stop":
                send({"id": message["id"], "result": True})
                sys.exit(0)
""")


def _fake(tmp_path: Path) -> tuple[str, Path]:
    script = tmp_path / "flutter"
    script.write_text(f"#!{sys.executable}\n{FAKE}")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    return str(script), tmp_path


def test_events_and_commands_round_trip(tmp_path):
    binary, cwd = _fake(tmp_path)
    events: list[tuple[str, dict]] = []
    run = MachineRun(
        argv=[binary, "run", "--machine"],
        cwd=str(cwd),
        env=dict(os.environ),
        on_event=lambda event, params: events.append((event, params)),
    )
    run.start()

    deadline = time.time() + 10
    while time.time() < deadline and not any(name == "app.started" for name, _ in events):
        time.sleep(0.05)

    names = [name for name, _ in events]
    assert "app.start" in names and "app.started" in names and "app.debugPort" in names
    params = next(params for name, params in events if name == "app.start")
    assert params["launchMode"] == "run"
    assert run.app_id == "app-1"

    ok, message = run.restart(full=False)
    assert ok is True
    assert message == "Reloaded 2 of 2 libraries"

    ok, message = run.restart(full=True)
    assert ok is True and message == "Restarted application"

    run.stop_app(timeout=5)
    assert not run.alive
    run.close()


def test_restart_without_an_app_id_fails_instead_of_hanging(tmp_path):
    binary, cwd = _fake(tmp_path)
    run = MachineRun(argv=[binary, "run", "--machine"], cwd=str(cwd), env=dict(os.environ))
    # Never started: there is nothing to restart, and it must say so quickly.
    ok, message = run.restart(full=False)
    assert ok is False
    assert "appId" in message


def test_a_command_timeout_is_reported_not_swallowed(tmp_path):
    script = tmp_path / "silent"
    script.write_text(f"#!{sys.executable}\nimport time\ntime.sleep(30)\n")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    run = MachineRun(argv=[str(script)], cwd=str(tmp_path), env=dict(os.environ))
    run.start()
    run.app_id = "app-1"  # pretend the handshake happened
    try:
        try:
            run.request("app.restart", {"appId": "app-1"}, timeout=0.5)
        except TimeoutError as exc:
            assert "app.restart" in str(exc)
        else:
            raise AssertionError("expected a TimeoutError")
    finally:
        run.terminate(timeout=2)
        run.close()


def test_plain_text_output_is_surfaced_as_a_log_line(tmp_path):
    script = tmp_path / "chatty"
    script.write_text(f"#!{sys.executable}\nprint('Flutter needs a device', flush=True)\nimport time\ntime.sleep(5)\n")
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    lines: list[str] = []
    run = MachineRun(argv=[str(script)], cwd=str(tmp_path), env=dict(os.environ), on_log=lines.append)
    run.start()
    deadline = time.time() + 5
    while time.time() < deadline and not lines:
        time.sleep(0.05)
    run.terminate(timeout=2)
    run.close()
    assert any("Flutter needs a device" in line for line in lines)
