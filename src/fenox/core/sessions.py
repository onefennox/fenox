"""Run supervisor: spawn Flutter, follow its protocol, and control it.

Each `(project, device)` pair is one session. The transport is
`flutter run|attach --machine`, which speaks JSON over stdin/stdout (see
`machine.py`); this module decides what a message *means*, keeps a bounded
transcript, enforces deadlines, and fans state out to WebSocket subscribers.

Two decisions shape the code:

* **State comes from events, not from text.** `app.progress` says building or
  installing, `app.started` says the app is live, `app.stop` says it ended. The
  previous version waited for a `--pid-file` that Flutter only writes *after* the
  app is running, so a slow install left every button disabled and the run page
  showing "starting" indefinitely.
* **A run may be an attach.** If the app is already installed, attaching costs
  nothing and hot reload works exactly the same (see `runplan.py`). If an attach
  does not connect within its deadline — the app was started without a VM
  service, or the phone dropped — the session falls back to a real run instead
  of hanging.
"""
from __future__ import annotations

import os
import queue
import re
import shlex
import threading
import time
from collections import deque
from datetime import UTC, datetime

from . import flutter, runplan
from .machine import MachineRun, environment_for

BUFFER_LINES = 5000

_VM_SERVICE = re.compile(r"https?://127\.0\.0\.1:\d+/[A-Za-z0-9_\-]+/?")
_ANY_URL = re.compile(r"https?://[^\s\"']+")

#: Statuses that mean "the process is supposed to still be here".
ACTIVE = ("starting", "building", "installing", "running", "restarting", "stopping")


def _now() -> str:
    """UTC, with the offset, so a browser cannot read it as local time.

    The previous naive timestamp made a crashed run two minutes old render as
    "started 1h ago" for anyone east of UTC.
    """
    return datetime.now(UTC).isoformat(timespec="seconds")


class Session:
    """One live Flutter process and its subscribers."""

    def __init__(self, manager: SessionManager, session_id: str, project_id: str, entry: dict,
                 device_id: str | None, serial: str, mode: str, plan: runplan.Plan,
                 web_hostname: str = "0.0.0.0", web_port: int = 8090,
                 extra_defines: list[str] | None = None, strategy: str = "auto"):
        self.manager = manager
        self.id = session_id
        self.project = project_id
        self.entry = entry
        self.device = device_id
        self.serial = serial
        self.mode = mode
        self.plan = plan
        self.strategy = strategy
        self.argv = list(plan.argv)
        self.web_hostname = web_hostname
        self.web_port = web_port
        self.extra_defines = list(extra_defines or [])
        self.cwd = os.path.expanduser(str(entry.get("path") or ""))

        self.status = "starting"
        self.launch = plan.launch
        self.reason = plan.reason
        self.progress = ""
        self.app_id: str | None = None
        self.pid: int | None = None
        self.vm_service: str | None = None
        self.devtools: str | None = None
        self.exit_code: int | None = None
        self.started_at = _now()
        self.ended_at: str | None = None
        self.error: str | None = None

        self._buffer: deque[str] = deque(maxlen=BUFFER_LINES)
        self._subscribers: set[queue.Queue] = set()
        self._lock = threading.RLock()
        self._partial = ""
        self._stop_requested = False
        self._restarting = False
        self._install_started_at: float | None = None
        self._install_mb: float | None = None
        self._eta_logged = False
        self._log_path = os.path.join(manager.state_dir, session_id, "output.log")
        self._run: MachineRun | None = None

    # -- lifecycle ---------------------------------------------------------
    def start(self) -> None:
        os.makedirs(os.path.dirname(self._log_path), exist_ok=True)
        self._on_line("stdout", f"$ {shlex.join(self.argv)}")
        self._on_line("stdout", f"Working directory: {self.cwd}")
        self._on_line("stdout", f"Device: {self.device} ({self.serial})")
        self._on_line("stdout", f"Launch: {self.launch} — {self.reason}")

        env = environment_for(self.manager.store.settings, dict(os.environ))
        self._run = MachineRun(
            argv=self.argv, cwd=self.cwd, env=env,
            on_event=self._on_event, on_log=lambda line: self._on_line("stderr", line),
            on_exit=self._on_exit,
        )
        try:
            self._run.start()
            self.pid = self._run.pid
        except Exception as exc:
            self.status = "failed"
            self.error = f"could not start Flutter: {exc}"
            self.exit_code = 1
            self.ended_at = _now()
            self._on_line("stderr", self.error)
            self._persist()
            self.manager._reap(self)
            self._broadcast({"type": "exit", **self.summary()})
            return

        self._persist()
        threading.Thread(target=self._deadline, daemon=True, name=f"fenox-deadline-{self.id}").start()

    def _deadline(self) -> None:
        """Never let a run sit in a non-running state forever."""
        limit = float(self.plan.deadline or runplan.BUILD_DEADLINE_S)
        start = time.time()
        warned = False
        while time.time() - start < limit:
            if not self.is_active() or self.status == "running":
                return
            if not warned and time.time() - start > limit / 2:
                warned = True
                self._on_line("stdout", f"Still {self.status} after {int(time.time() - start)}s "
                                        f"(launch: {self.launch})")
            time.sleep(0.5)
        if not self.is_active() or self.status == "running":
            return
        self._timed_out()

    def _timed_out(self) -> None:
        elapsed = int(self.plan.deadline)
        if self.launch == "attach":
            self.status = "failed"
            self.error = (
                f"no VM service within {elapsed}s. The app was not started with Dart "
                f"profiling, or it is no longer running. Press Run to build, install and "
                f"launch it, or relaunch it with profiling first."
            )
        else:
            self.status = "failed"
            self.error = f"nothing started within {elapsed}s (launch: {self.launch})"
        self.ended_at = _now()
        self._on_line("stderr", self.error)
        self._persist()
        self._shutdown_transport()
        self._broadcast({"type": "exit", **self.summary()})

    def _shutdown_transport(self) -> None:
        if self._run is not None:
            self._run.terminate(timeout=4)
            self._run.close()

    # -- protocol ----------------------------------------------------------
    def _on_event(self, event: str, params: dict) -> None:
        if event == "app.start":
            launch = str(params.get("launchMode") or self.launch)
            self.launch = launch
            self._set_status("starting")
        elif event == "app.started":
            self.app_id = str(params.get("appId") or self.app_id or "")
            self.exit_code = None
            self._note_install_finished()
            self._set_status("running")
            self._on_line("stdout", f"The app is running ({self.launch}).")
        elif event == "app.progress":
            self._on_progress(params)
        elif event == "app.debugPort":
            port = params.get("port")
            ws_uri = str(params.get("wsUri") or "").strip()
            if ws_uri:
                # ws://127.0.0.1:PORT/TOKEN/ws -> http://127.0.0.1:PORT/TOKEN/
                base = ws_uri.replace("ws://", "http://", 1)
                if base.endswith("/ws"):
                    base = base[:-3]
                if not base.endswith("/"):
                    base += "/"
                self.vm_service = self.vm_service or base
            elif port:
                self.vm_service = self.vm_service or f"http://127.0.0.1:{port}/"
            if self.vm_service:
                self._persist()
                self._broadcast({"type": "status", **self.summary()})
        elif event == "app.devTools":
            uri = str(params.get("uri") or "").strip()
            if uri:
                self.devtools = uri
                self._persist()
                self._broadcast({"type": "status", **self.summary()})
        elif event == "app.log":
            text = str(params.get("log") or "")
            if text:
                self._on_line("stdout", text.rstrip("\n"))
        elif event == "app.stop":
            # A hot restart stops the old isolate as part of its work; that is
            # not the user stopping the run.
            if not self._restarting:
                self._set_status("stopping")

    def _on_progress(self, params: dict) -> None:
        message = str(params.get("message") or "")
        if not message:
            return
        self.progress = message
        lowered = message.lower()
        if "hot restart" in lowered:
            if not params.get("finished") and self.status in ("running", "restarting"):
                self._restarting = True
                self._set_status("restarting")
            elif params.get("finished") and self.status == "restarting":
                self._restarting = False
                self._set_status("running")
            self._on_line("stdout", message)
            return
        if params.get("finished"):
            return
        if "install" in lowered:
            wanted = "installing"
        elif "build" in lowered or "compil" in lowered or "gradle" in lowered:
            wanted = "building"
        elif "sync" in lowered:
            wanted = "starting"
        else:
            return
        if self.status != "running":
            self._set_status(wanted)
        self._on_line("stdout", message)
        if wanted == "installing":
            self._note_install_started()

    def _note_install_started(self) -> None:
        """Say how big the upload is and how long it should take.

        A bare "Installing..." over a slow link is indistinguishable from a hang.
        The size is known from the APK and the rate is learned per device, so the
        estimate improves with use instead of being a guess.
        """
        if self._eta_logged or self.launch != "run":
            return
        self._eta_logged = True
        self._install_started_at = time.time()
        size = 0.0
        if self.plan.apk and os.path.isfile(self.plan.apk):
            size = os.path.getsize(self.plan.apk) / (1024 * 1024)
        self._install_mb = size or None
        if not size:
            return
        known = self._known_rate()
        if known is None:
            # No measurement yet. Do not invent one: the first link here moved
            # 129 MB in 13 minutes, and "about 2 min" is worse than no estimate.
            self._on_line("stdout", f"Uploading {size:.0f} MB to {self.device} — this is the slow part on a "
                                    f"wireless link, and it can take several minutes. Fenox learns this "
                                    f"device's speed after the first install.")
            return
        minutes = size / max(known, 0.05) / 60
        self._on_line("stdout", f"Uploading {size:.0f} MB to {self.device} — "
                                f"about {minutes:.0f} min at {known:.1f} MB/s on this link.")

    def _known_rate(self) -> float | None:
        try:
            value = self.manager.store.settings.get(f"device_rate.{self.serial}")
            return float(value) if value else None
        except (TypeError, ValueError):
            return None

    def _device_rate(self) -> float:
        return self._known_rate() or 1.0

    def _note_install_finished(self) -> None:
        if not self._install_started_at or not self._install_mb:
            return
        elapsed = max(time.time() - self._install_started_at, 0.1)
        measured = self._install_mb / elapsed
        previous = self._device_rate()
        # A light EWMA: one slow install should not redefine the link forever.
        rate = round((previous * 0.6) + (measured * 0.4), 2)
        try:
            self.manager.store.settings[f"device_rate.{self.serial}"] = rate
        except Exception:
            pass
        self._on_line("stdout", f"Installed {self._install_mb:.0f} MB in {elapsed:.0f}s "
                                f"({measured:.1f} MB/s).")
        self._install_started_at = None

    def _set_status(self, status: str) -> None:
        if self.status in ("stopped", "exited", "failed", "crashed", "finished", "lost"):
            return  # a terminal state is final; late events must not rewrite it
        if status == self.status:
            return
        self.status = status
        self._persist()
        self._broadcast({"type": "status", **self.summary()})

    def _on_exit(self, code: int) -> None:
        self.exit_code = code
        self.ended_at = _now()
        # A deadline (or an explicit failure) already decided how this ended; the
        # process exiting afterwards must not rewrite it as "finished".
        already_terminal = self.status in ("failed", "crashed", "stopped", "finished", "lost")
        if already_terminal:
            status = self.status
        elif self._stop_requested:
            status = "stopped"
        elif code == 0:
            status = "finished"
        else:
            status = "crashed"
            if not self.error:
                self.error = f"Flutter exited with code {code}"
        # Drop it from the active map *before* publishing the terminal status: a
        # client that polls the run the instant it ends must not see "stopped"
        # while the manager still lists it as live.
        self.manager._reap(self)
        self.status = status
        self._persist()
        if self._run is not None:
            self._run.close()
        self._broadcast({"type": "exit", **self.summary()})

    # -- transcript --------------------------------------------------------
    def _on_line(self, stream: str, line: str) -> None:
        with self._lock:
            self._buffer.append(line)
        self._parse(line)
        try:
            with open(self._log_path, "a", encoding="utf-8") as handle:
                handle.write(line + "\n")
        except OSError:
            pass
        self._broadcast({"type": "log", "stream": stream, "line": line})

    def _parse(self, line: str) -> None:
        """Last-resort extraction for plain-text lines.

        The protocol delivers these properly; this only catches Flutter writing
        a human line instead of JSON, so a link is not lost.
        """
        lowered = line.lower()
        if self.vm_service is None and "vm service" in lowered:
            match = _VM_SERVICE.search(line)
            if match:
                self.vm_service = match.group(0)
                self._persist()
        if self.devtools is None and "devtools" in lowered:
            match = _ANY_URL.search(line)
            if match:
                self.devtools = match.group(0).rstrip(".,")
                self._persist()

    # -- control -----------------------------------------------------------
    def reload(self) -> bool:
        ok, message = self._restart(full=False)
        self._on_line("stdout", f"Reload: {message}")
        return ok

    def restart(self) -> bool:
        ok, message = self._restart(full=True)
        self._on_line("stdout", f"Restart: {message}")
        return ok

    def _restart(self, full: bool) -> tuple[bool, str]:
        if self._run is None or not self._run.alive:
            return False, "the Flutter process is no longer running"
        if self.status not in ("running", "restarting"):
            return False, f"the app is {self.status}, not running"
        if full:
            self._restarting = True
            self._set_status("restarting")
            # Give any in-flight DevFS sync a moment to land: a restart racing
            # a file upload is how Flutter ends up with a missing app.dill.
            time.sleep(1.0)
        ok, message = self._run.restart(full)
        if full:
            self._restarting = False
            if not ok and not self._run.alive:
                message = (
                    f"{message}. Flutter exited during the restart. The app may still be on the phone: "
                    f"attach to it to keep reloading without reinstalling, or press Run again."
                )
            # A failed restart does not mean the app is gone: keep the session
            # usable so the next reload can still work.
            self._set_status("running" if self._run.alive else "lost")
        return ok, message

    def stop(self, timeout: float = 8.0) -> None:
        self._stop_requested = True
        if self.status in ACTIVE:
            self._set_status("stopping")
        if self._run is None:
            return
        self._run.stop_app(timeout=timeout)

    # -- subscribers -------------------------------------------------------
    def subscribe(self) -> queue.Queue:
        subscriber: queue.Queue = queue.Queue(maxsize=1000)
        with self._lock:
            self._subscribers.add(subscriber)
        return subscriber

    def unsubscribe(self, subscriber: queue.Queue) -> None:
        with self._lock:
            self._subscribers.discard(subscriber)

    def _broadcast(self, message: dict) -> None:
        with self._lock:
            subscribers = list(self._subscribers)
        for subscriber in subscribers:
            try:
                subscriber.put_nowait(message)
            except queue.Full:
                try:
                    subscriber.get_nowait()
                    subscriber.put_nowait(message)
                except queue.Empty:
                    pass

    def transcript(self, limit: int = BUFFER_LINES) -> list[str]:
        with self._lock:
            return list(self._buffer)[-limit:]

    def is_active(self) -> bool:
        return self.status in ACTIVE

    def _persist(self) -> None:
        self.manager.store.upsert_session(self.summary())

    def summary(self) -> dict:
        return {
            "id": self.id,
            "project": self.project,
            "device": self.device,
            "serial": self.serial,
            "mode": self.mode,
            "argv": self.argv,
            "cwd": self.cwd,
            "launch": self.launch,
            "reason": self.reason,
            "progress": self.progress,
            "web_hostname": self.web_hostname,
            "web_port": self.web_port,
            "extra_defines": self.extra_defines,
            "status": self.status,
            "pid": self.pid,
            "app_id": self.app_id,
            "vm_service": self.vm_service,
            "devtools": self.devtools,
            "exit_code": self.exit_code,
            "error": self.error,
            "started_at": self.started_at,
            "ended_at": self.ended_at,
        }


class SessionManager:
    """Owns every run in this process and reconciles them with the database."""

    def __init__(self, store):
        self.store = store
        self.state_dir = str(store.paths.data / "sessions")
        os.makedirs(self.state_dir, exist_ok=True)
        self._active: dict[str, Session] = {}
        self._lock = threading.RLock()
        self._mark_orphans()

    def _mark_orphans(self) -> None:
        for row in self.store.sessions(limit=200):
            if row["status"] in ACTIVE:
                pid = row.get("pid")
                alive = bool(pid) and os.path.exists(f"/proc/{pid}")
                if not alive:
                    row["status"] = "lost"
                    row["ended_at"] = _now()
                    self.store.upsert_session(row)

    def start(self, project_id: str, device_id: str, mode: str = "local", web_hostname: str = "0.0.0.0",
              web_port: int = 8090, extra_defines: list[str] | None = None,
              force_install: bool = False, strategy: str = "auto") -> Session:
        entry = self.store.project(project_id)
        if entry is None:
            raise KeyError(f"unknown project: {project_id}")

        settings = self.store.settings
        flutter_bin = flutter.resolve(settings.get("flutter_path"), entry.get("path"))
        issues = flutter.preflight(flutter_bin, entry, settings)
        if issues:
            raise ValueError("; ".join(issues))

        if device_id == "web-server":
            serial = "web-server"
        else:
            from . import devices
            serial = devices.resolve_serial(self.store, device_id)
            if serial is None:
                raise ValueError(f"device '{device_id}' is not reachable")

        assert flutter_bin is not None

        # One owner per (project, device). Pressing Run again replaces the
        # previous session instead of leaving two Flutter processes fighting
        # over the same app on the same phone.
        with self._lock:
            previous = [
                session for session in self._active.values()
                if session.project == project_id and session.device == device_id
            ]
        for session in previous:
            session.stop(timeout=4)

        plan = runplan.decide(
            flutter_bin, entry, serial, settings, mode,
            web_hostname, web_port, extra_defines, force_install=force_install, strategy=strategy,
        )

        session_id = f"{project_id}-{device_id}-{int(time.time() * 1000) % 100000000}"
        session = Session(
            self, session_id, project_id, entry, device_id, serial, mode, plan,
            web_hostname=web_hostname, web_port=web_port, extra_defines=extra_defines,
            strategy=strategy,
        )
        with self._lock:
            self._active[session_id] = session
        session.start()
        return session

    def _reap(self, session: Session) -> None:
        with self._lock:
            self._active.pop(session.id, None)

    def get(self, session_id: str) -> Session | None:
        with self._lock:
            return self._active.get(session_id)

    def list(self, limit: int = 100) -> list[dict]:
        with self._lock:
            active = {session.id: session.summary() for session in self._active.values()}
        merged = []
        for row in self.store.sessions(limit=limit):
            summary = active.get(row["id"])
            if summary is not None:
                active.pop(row["id"])
                merged.append(summary)
            else:
                merged.append(_row_summary(row))
        merged.extend(active.values())
        return merged

    def stop(self, session_id: str) -> bool:
        session = self.get(session_id)
        if session is None:
            return False
        session.stop()
        return True

    def shutdown(self) -> None:
        with self._lock:
            sessions = list(self._active.values())
        for session in sessions:
            session.stop(timeout=4)


def _row_summary(row: dict) -> dict:
    return {
        "id": row["id"],
        "project": row["project"],
        "device": row["device"],
        "serial": None,
        "mode": row["mode"],
        "launch": row.get("launch") or "run",
        "reason": row.get("reason") or "",
        "progress": "",
        "web_hostname": row.get("web_hostname") or "0.0.0.0",
        "web_port": row.get("web_port") or 8090,
        "extra_defines": row.get("extra_defines") or [],
        "status": row["status"],
        "pid": row.get("pid"),
        "app_id": row.get("app_id"),
        "vm_service": row.get("vm_service"),
        "devtools": row.get("devtools"),
        "exit_code": row.get("exit_code"),
        "error": row.get("error"),
        "started_at": row["started_at"],
        "ended_at": row.get("ended_at"),
    }
