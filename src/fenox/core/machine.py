"""The `flutter run --machine` protocol.

A run is a JSON-RPC conversation with the Flutter tool over the child's
stdin/stdout, not a terminal being typed at. That distinction is what makes the
run page tell the truth:

* commands are `app.restart` (`fullRestart` false = hot reload, true = hot
  restart) and `app.stop`, each answered with a result the caller can trust;
* state arrives as events — `app.start` (run or attach), `app.started`,
  `app.debugPort`, `app.progress`, `app.log`, `app.stop` — instead of being
  guessed from English text;
* the `appId` needed to control the app is delivered at `app.start`, i.e.
  *before* the app is up, where the old `--pid-file` only appeared afterwards.

Framing (from `packages/flutter_tools/doc/daemon.md` in the SDK we ship): every
line in both directions is a JSON array. Human-readable output goes to stderr and
must never be parsed.

This module owns the process and the conversation. It knows nothing about
projects, devices or HTTP; `sessions` decides what a message means.
"""
from __future__ import annotations

import json
import os
import subprocess
import threading
from collections.abc import Callable

#: How long a command may take before the caller is told it failed. A hot
#: reload compiles a kernel, so a few seconds is normal; a minute is not.
REQUEST_TIMEOUT = 90.0
#: A hot restart reassembles the whole isolate and can take minutes on a slow
#: phone. Never call it failed while it is still working.
RESTART_TIMEOUT = 600.0


class MachineRun:
    """One `flutter run|attach --machine` process and its conversation."""

    def __init__(
        self,
        argv: list[str],
        cwd: str,
        env: dict,
        on_event: Callable[[str, dict], None] | None = None,
        on_log: Callable[[str], None] | None = None,
        on_exit: Callable[[int], None] | None = None,
    ):
        self.argv = argv
        self.cwd = cwd
        self.env = env
        self._on_event = on_event or (lambda event, params: None)
        self._on_log = on_log or (lambda line: None)
        self._on_exit = on_exit or (lambda code: None)

        self.pid: int | None = None
        self.exit_code: int | None = None
        self.app_id: str | None = None

        self._process: subprocess.Popen | None = None
        self._lock = threading.RLock()
        self._pending: dict[int, tuple[threading.Event, dict]] = {}
        self._next_id = 0
        self._closed = False
        self._exit_seen = threading.Event()

    # -- lifecycle ---------------------------------------------------------
    def start(self) -> None:
        """Spawn the child. Raises OSError if the executable cannot be run."""
        self._process = subprocess.Popen(
            self.argv,
            cwd=self.cwd,
            env=self.env,
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            bufsize=1,
            text=True,
            errors="replace",
        )
        self.pid = self._process.pid
        threading.Thread(target=self._read_stdout, daemon=True, name=f"fenox-machine-{self.pid}").start()
        threading.Thread(target=self._read_stderr, daemon=True, name=f"fenox-machine-err-{self.pid}").start()
        threading.Thread(target=self._wait, daemon=True, name=f"fenox-machine-wait-{self.pid}").start()

    def _read_stdout(self) -> None:
        assert self._process is not None and self._process.stdout is not None
        for line in self._process.stdout:
            stripped = line.strip()
            if not stripped:
                continue
            try:
                messages = json.loads(stripped)
            except ValueError:
                # Not protocol traffic: Flutter occasionally writes a plain line
                # here, and losing it would hide a real error. Treat it as log.
                self._on_log(stripped)
                continue
            if isinstance(messages, dict):
                messages = [messages]
            for message in messages:
                if isinstance(message, dict):
                    self._dispatch(message)

    def _read_stderr(self) -> None:
        assert self._process is not None and self._process.stderr is not None
        for line in self._process.stderr:
            text = line.rstrip("\n")
            if text:
                self._on_log(text)

    def _dispatch(self, message: dict) -> None:
        if "event" in message:
            event = str(message.get("event"))
            params = message.get("params") or {}
            if not isinstance(params, dict):
                params = {}
            if event == "app.start":
                self.app_id = str(params.get("appId") or self.app_id or "")
            elif event == "app.started":
                self.app_id = str(params.get("appId") or self.app_id or "")
            self._on_event(event, params)
            return

        identifier = message.get("id")
        if identifier is None:
            # Some events arrive without an `event` key; surface them as logs
            # rather than dropping them silently.
            self._on_log(json.dumps(message))
            return
        with self._lock:
            entry = self._pending.pop(int(identifier), None)
        if entry is not None:
            event, box = entry
            box["message"] = message
            event.set()

    def _wait(self) -> None:
        code = -1
        if self._process is not None:
            code = self._process.wait()
        self.exit_code = code
        # Unblock anyone waiting on a request; the process is gone.
        with self._lock:
            pending = list(self._pending.values())
            self._pending.clear()
        for event, box in pending:
            box["message"] = {"error": {"code": code, "message": "the Flutter process exited"}}
            event.set()
        self._exit_seen.set()
        self._on_exit(code)

    # -- commands ----------------------------------------------------------
    def send(self, method: str, params: dict | None = None) -> int:
        """Write one JSON-RPC request; returns its id."""
        if self._process is None or self._process.stdin is None:
            raise RuntimeError("the Flutter process is not running")
        with self._lock:
            self._next_id += 1
            identifier = self._next_id
        payload = json.dumps([{"jsonrpc": "2.0", "id": identifier, "method": method, "params": params or {}}])
        try:
            self._process.stdin.write(payload + "\n")
            self._process.stdin.flush()
        except (OSError, ValueError) as exc:
            raise RuntimeError(f"could not talk to Flutter: {exc}") from exc
        return identifier

    def request(self, method: str, params: dict | None = None, timeout: float = REQUEST_TIMEOUT) -> dict:
        """Send a request and wait for its result.

        Returns the `result` object. Raises TimeoutError if the tool never
        answers, and RuntimeError if it answers with an error.
        """
        identifier = self.send(method, params)
        event = threading.Event()
        box: dict = {}
        with self._lock:
            self._pending[identifier] = (event, box)
        if not event.wait(timeout):
            with self._lock:
                self._pending.pop(identifier, None)
            raise TimeoutError(f"Flutter did not answer `{method}` within {timeout:.0f}s")
        message = box.get("message") or {}
        if "error" in message:
            error = message.get("error")
            raise RuntimeError(f"Flutter rejected `{method}`: {error}")
        return message.get("result") or {}

    def restart(self, full: bool) -> tuple[bool, str]:
        """Hot reload (full=False) or hot restart (full=True)."""
        if not self.app_id:
            return False, "the app has not reported an appId yet"
        # A hot restart reassembles the whole isolate. On a mid-range phone it
        # is seconds; on a slow one, or when the kernel has to be recompiled,
        # it has been measured at five minutes. A 90-second ceiling reported a
        # failure while the restart was still running.
        timeout = RESTART_TIMEOUT if full else REQUEST_TIMEOUT
        try:
            result = self.request("app.restart", {
                "appId": self.app_id,
                "fullRestart": bool(full),
                "reason": "manual",
                # Let Flutter coalesce a restart that arrives while the previous
                # DevFS sync is still finishing instead of failing the request.
                "debounce": True,
            }, timeout=timeout)
        except (TimeoutError, RuntimeError) as exc:
            return False, str(exc)
        code = result.get("code") if isinstance(result, dict) else None
        message = str(result.get("message") or "") if isinstance(result, dict) else ""
        return code in (0, None), message or ("restarted" if full else "reloaded")

    def stop_app(self, timeout: float = 8.0) -> None:
        """Ask Flutter to stop the app, then make sure the process is gone."""
        if self.app_id:
            try:
                self.request("app.stop", {"appId": self.app_id}, timeout=timeout / 2)
            except (TimeoutError, RuntimeError):
                pass
        self.terminate(timeout=timeout)

    def terminate(self, timeout: float = 8.0) -> None:
        process = self._process
        if process is None or process.poll() is not None:
            return
        try:
            process.terminate()
        except OSError:
            return
        if self._exit_seen.wait(timeout):
            return
        try:
            process.kill()
        except OSError:
            pass
        self._exit_seen.wait(2.0)

    # -- helpers -----------------------------------------------------------
    @property
    def alive(self) -> bool:
        return self._process is not None and self._process.poll() is None

    def close(self) -> None:
        if self._closed:
            return
        self._closed = True
        for stream in (
            self._process.stdin if self._process else None,
            self._process.stdout if self._process else None,
            self._process.stderr if self._process else None,
        ):
            try:
                if stream:
                    stream.close()
            except OSError:
                pass


def environment_for(settings: dict, base: dict | None = None) -> dict:
    """The environment a Flutter child must inherit.

    Flutter spawns `adb` itself, and adb is a *server plus clients*: if we hold
    the device on a non-default port, the child has to be told, or it starts its
    own server, sees an empty device list and reports "no supported devices".

    The port comes from the live detection result, not from a setting that may
    be stale or absent: whatever server actually holds the phone is the one the
    child must talk to.
    """
    from . import adb

    env = dict(base if base is not None else {})
    port = adb.current_port() or adb.server_port()
    env["ADB_SERVER_SOCKET"] = f"tcp:127.0.0.1:{port}"
    env["ANDROID_ADB_SERVER_PORT"] = str(port)

    sdk = str(settings.get("android_sdk") or os.environ.get("ANDROID_HOME") or "").strip()
    if sdk and os.path.isdir(sdk):
        env["ANDROID_HOME"] = sdk
        env["ANDROID_SDK_ROOT"] = sdk
        platform_tools = os.path.join(sdk, "platform-tools")
        if os.path.isdir(platform_tools) and platform_tools not in env.get("PATH", "").split(os.pathsep):
            env["PATH"] = platform_tools + os.pathsep + env.get("PATH", "")

    # Never hand Gradle a JAVA_HOME that does not exist: it fails 30 seconds
    # later with a message that points at nothing.
    from . import host

    java = host.java_home()
    if java:
        env["JAVA_HOME"] = java
    else:
        env.pop("JAVA_HOME", None)
    return env
