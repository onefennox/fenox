"""Flutter command construction and tool discovery.

The flutter binary is resolved through `host`, which checks a configured path
first, then PATH, then the usual install locations. The supervisor owns the
process; this module only decides *what* to run.
"""
from __future__ import annotations

import os
import subprocess

from . import host


def resolve(configured: str | None = None, project: str | None = None) -> str | None:
    """The flutter binary to use: a project's FVM SDK, an explicit setting, or a
    discovered install."""
    return host.find_flutter(configured, project)


def which_flutter(configured: str | None = None, project: str | None = None) -> str | None:
    return resolve(configured, project)


def machine_argv(
    flutter: str,
    entry: dict,
    serial: str,
    mode: str,
    web_hostname: str = "0.0.0.0",
    web_port: int = 8090,
    extra_defines: list[str] | None = None,
    attach: bool = False,
    use_binary: str | None = None,
) -> list[str]:
    """A run or attach command line that speaks the JSON protocol.

    `--machine` is what turns the process into something a UI can control:
    commands go in as JSON (`app.restart`, `app.stop`) and state comes back as
    events (`app.start`, `app.started`, `app.progress`), instead of the supervisor
    guessing from terminal text or waiting for a PID file that only appears after
    the app is already running.

    `attach` is the cheap path: the app is installed and has a VM service, so the
    APK is never uploaded — hot reload pushes a kernel over the socket.
    """
    verb = "attach" if attach else "run"
    argv = [flutter, verb, "--machine", "-d", serial]
    if not attach:
        if serial == "web-server":
            argv.extend([f"--web-hostname={web_hostname}", f"--web-port={web_port}"])
        if use_binary:
            argv.append(f"--use-application-binary={use_binary}")
        if mode == "remote":
            api = str(entry.get("api_remote") or "").strip() or str(entry.get("api_local") or "")
            socket = str(entry.get("socket_remote") or "").strip()
        else:
            api = str(entry.get("api_local") or "").strip()
            socket = str(entry.get("socket_local") or "").strip()
        if api:
            argv.append(f"--dart-define=API_BASE_URL={api}")
        if socket:
            argv.append(f"--dart-define=SOCKET_BASE_URL={socket}")
        for define in extra_defines or []:
            value = str(define).strip()
            if value:
                argv.append(f"--dart-define={value}")
    return argv


def run_argv(flutter: str, entry: dict, serial: str, mode: str, web_hostname: str = "0.0.0.0", web_port: int = 8090, extra_defines: list[str] | None = None) -> list[str]:
    """The interactive `flutter run` command line (terminal mode).

    Kept for callers that drive Flutter through a terminal; a supervised run
    should prefer `machine_argv`.
    """
    argv = [flutter, "run", "-d", serial]
    if serial == "web-server":
        argv.extend([f"--web-hostname={web_hostname}", f"--web-port={web_port}"])
    if mode == "remote":
        api = str(entry.get("api_remote") or "").strip() or str(entry.get("api_local") or "")
        socket = str(entry.get("socket_remote") or "").strip()
    else:
        api = str(entry.get("api_local") or "").strip()
        socket = str(entry.get("socket_local") or "").strip()
    if api:
        argv.append(f"--dart-define=API_BASE_URL={api}")
    if socket:
        argv.append(f"--dart-define=SOCKET_BASE_URL={socket}")
    for define in extra_defines or []:
        value = str(define).strip()
        if value:
            argv.append(f"--dart-define={value}")
    return argv


_BUILD_ARGV = {
    "apk-debug": ["build", "apk", "--debug"],
    "apk-release": ["build", "apk", "--release"],
    "apk-profile": ["build", "apk", "--profile"],
    "aab-release": ["build", "appbundle", "--release"],
}


def build_argv(
    flutter: str,
    entry: dict,
    kind: str = "apk-release",
    mode: str | None = None,
    api_url: str | None = None,
    socket_url: str | None = None,
    extra_defines: list[str] | None = None,
) -> list[str]:
    """The `flutter build` command line for one artifact kind.

    `mode` chooses which backend the app is compiled against, and it is not a
    detail: a release build carrying a localhost URL produces an app that runs
    perfectly and talks to nothing. Explicit endpoint overrides are useful for
    one-off builds without rewriting the project's saved defaults.
    """
    argv = [flutter, *_BUILD_ARGV.get(kind, _BUILD_ARGV["apk-release"])]
    if api_url is None:
        api = str(entry.get("api_local") or "").strip() if mode == "local" else str(entry.get("api_remote") or entry.get("api_local") or "").strip()
    else:
        api = str(api_url).strip()
    if socket_url is None:
        socket = str(entry.get("socket_local") or "").strip() if mode == "local" else str(entry.get("socket_remote") or entry.get("socket_local") or "").strip()
    else:
        socket = str(socket_url).strip()
    if api:
        argv.append(f"--dart-define=API_BASE_URL={api}")
    if socket:
        argv.append(f"--dart-define=SOCKET_BASE_URL={socket}")
    defines = extra_defines if extra_defines is not None else entry.get("extra_defines") or []
    for define in defines:
        value = str(define).strip()
        if value:
            argv.append(f"--dart-define={value}")
    return argv


def preflight(flutter: str | None, entry: dict, settings: dict | None = None) -> list[str]:
    """Problems that would stop a run before we even try.

    Everything here is a fact about the machine that fails a build *later* with a
    message nobody can act on — a missing SDK, or a `JAVA_HOME` pointing at a
    directory that does not exist. Checking first turns a 30-second Gradle crash
    into one sentence in the UI.
    """
    issues = []
    if not flutter:
        issues.append("the flutter SDK was not found; set it in Settings or install it and re-check")
    path = os.path.expanduser(str(entry.get("path") or ""))
    if not os.path.isdir(path):
        issues.append(f"project directory not found: {path}")

    java_home = os.environ.get("JAVA_HOME", "").strip()
    if java_home and not os.path.isdir(java_home):
        from . import host as _host

        if _host.java_home() is None:
            issues.append(
                f"JAVA_HOME points at a directory that does not exist ({java_home}) and no JDK was found; "
                "install a JDK 17 or set JAVA_HOME"
            )

    if settings is not None:
        sdk = str(settings.get("android_sdk") or os.environ.get("ANDROID_HOME") or "").strip()
        if sdk and not os.path.isdir(sdk):
            issues.append(f"ANDROID_HOME points at a directory that does not exist: {sdk}")
        if sdk:
            adb_path = os.path.join(sdk, "platform-tools", "adb")
            if not os.path.isfile(adb_path):
                issues.append(f"the Android SDK at {sdk} has no platform-tools/adb")
    return issues


#: Checks a developer runs on a project, and what each one is for. They are
#: grouped here rather than scattered so the UI can offer them without knowing
#: the command lines.
QUALITY_ACTIONS: dict[str, dict] = {
    "analyze": {
        "label": "Analyze",
        "argv": ["analyze"],
        "hint": "Static analysis: errors, lints, dead code.",
        "timeout": 240,
    },
    "test": {
        "label": "Test",
        "argv": ["test"],
        "hint": "Runs the project's test suite.",
        "timeout": 600,
    },
    "outdated": {
        "label": "Outdated packages",
        "argv": ["pub", "outdated"],
        "hint": "Dependencies that have newer versions available.",
        "timeout": 180,
    },
    "doctor": {
        "label": "Doctor",
        "argv": ["doctor", "-v"],
        "hint": "Whether this machine can build the project at all.",
        "timeout": 180,
    },
}


def run_action(flutter: str, entry: dict, action: str) -> tuple[bool, str]:
    """Run one quality action in the project directory.

    Returns (ok, combined output). Output is what the developer needs, so it is
    passed through untouched rather than summarised.
    """
    spec = QUALITY_ACTIONS.get(action)
    if spec is None:
        raise KeyError(f"unknown action: {action}")

    path = os.path.expanduser(str(entry.get("path") or ""))
    if not os.path.isdir(path):
        return False, f"project directory not found: {path}"

    argv = [flutter, *spec["argv"]]
    try:
        result = subprocess.run(
            argv,
            cwd=path,
            capture_output=True,
            text=True,
            errors="replace",
            timeout=float(spec["timeout"]),
            stdin=subprocess.DEVNULL,
        )
    except subprocess.TimeoutExpired:
        return False, f"`flutter {action}` did not finish within {spec['timeout']}s"
    except OSError as exc:
        return False, f"could not run flutter: {exc}"

    output = "\n".join(part for part in (result.stdout, result.stderr) if part).strip()
    return result.returncode == 0, output or "(no output)"
