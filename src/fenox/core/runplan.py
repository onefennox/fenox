"""How to start a run: install the app, or attach to the one already there.

`flutter run` builds, installs and launches. On a phone reached over a network
that is expensive: a debug APK is ~200 MB, most of it debug-only payload, and a
slow link turns every Run into minutes of upload with no output.

`flutter attach` connects to an app that is already installed and exposes a Dart
VM service. Hot reload then pushes a compiled kernel through that socket — the
APK never moves again. The caveat, verified on a real device: an app started
from the phone's launcher has **no** VM service, so attach waits forever. It has
to be launched with `--ez enable-dart-profiling true`, which is what a `flutter
run` launch does implicitly.

So the rule is: attach when the app is installed (launching it with profiling
first if needed), and install only when it is not.
"""
from __future__ import annotations

import hashlib
import os
import re
import time
from dataclasses import dataclass
from pathlib import Path

from . import adb
from . import flutter as flutter_module

#: Where Flutter leaves the debug APK for a project.
DEBUG_APK = "build/app/outputs/flutter-apk/app-debug.apk"

#: An attach should be quick or not happen at all; a build is allowed to be slow.
ATTACH_DEADLINE_S = 90.0
BUILD_DEADLINE_S = 20 * 60.0

_APPLICATION_ID = re.compile(r'applicationId\s*=?\s*["\']([A-Za-z0-9_.]+)["\']')
_MANIFEST_PACKAGE = re.compile(r'package\s*=\s*["\']([A-Za-z0-9_.]+)["\']')


@dataclass
class Plan:
    """What the supervisor should spawn, and why."""

    launch: str                 # "run" | "attach"
    argv: list[str]
    reason: str
    deadline: float
    apk: str | None = None

    @property
    def is_attach(self) -> bool:
        return self.launch == "attach"


def apk_path(project_path: str | os.PathLike) -> Path:
    return Path(project_path) / DEBUG_APK


def apk_sha256(path: str | os.PathLike) -> str | None:
    target = Path(path)
    if not target.is_file():
        return None
    digest = hashlib.sha256()
    with target.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def application_id(project_path: str | os.PathLike) -> str | None:
    """The Android application id, read from the project rather than guessed.

    Asked for nowhere in the UI: it is derivable, and asking a developer to type
    their own package name is how a run silently targets the wrong app.
    """
    root = Path(project_path) / "android"
    for candidate in ("app/build.gradle.kts", "app/build.gradle"):
        path = root / candidate
        try:
            text = path.read_text(encoding="utf-8", errors="replace")
        except OSError:
            continue
        match = _APPLICATION_ID.search(text)
        if match:
            return match.group(1)
    manifest = root / "app/src/main/AndroidManifest.xml"
    try:
        match = _MANIFEST_PACKAGE.search(manifest.read_text(encoding="utf-8", errors="replace"))
    except OSError:
        return None
    return match.group(1) if match else None


def _shell(serial: str, command: str, timeout: float = 10.0) -> str:
    result = adb._run(["-s", serial, "shell", command], timeout=timeout)
    return (result.stdout or "") if result.ok else ""


def installed(serial: str, package: str) -> bool:
    if not package:
        return False
    return "package:" in _shell(serial, f"pm path {package}")


def running(serial: str, package: str) -> bool:
    if not package:
        return False
    return bool(_shell(serial, f"pidof {package}").strip())


def activity(serial: str, package: str) -> str | None:
    """The launcher component, so the app can be started deliberately."""
    output = _shell(serial, f"cmd package resolve-activity --brief {package}")
    for line in reversed(output.splitlines()):
        value = line.strip()
        if "/" in value and package in value:
            return value
    return None


def launch_with_profiling(serial: str, package: str) -> tuple[bool, str]:
    """Restart the installed app with the VM service enabled.

    Without `enable-dart-profiling` the process runs, looks fine on screen, and
    never opens the socket `flutter attach` needs — so "the app is running" is not
    the same as "the app can be attached to". Restarting it deliberately is the
    only way to be sure; a stale instance from the launcher would otherwise cost
    the attach its whole deadline.
    """
    component = activity(serial, package)
    if not component:
        return False, "could not resolve the app's launcher activity"
    adb._run(["-s", serial, "shell", "am", "force-stop", package], timeout=15)
    time.sleep(0.5)
    result = adb._run(
        ["-s", serial, "shell", "am", "start", "-n", component, "--ez", "enable-dart-profiling", "true"],
        timeout=20,
    )
    ok = result.ok and "Error" not in (result.stdout or "")
    return ok, (result.stdout or result.stderr or "").strip()


def decide(
    flutter_bin: str,
    entry: dict,
    serial: str,
    settings: dict,
    mode: str,
    web_hostname: str = "0.0.0.0",
    web_port: int = 8090,
    extra_defines: list[str] | None = None,
    force_install: bool = False,
) -> Plan:
    """Choose attach or install for this project on this device."""
    project_path = os.path.expanduser(str(entry.get("path") or ""))

    if serial == "web-server":
        return Plan(
            launch="run",
            argv=flutter_module.machine_argv(
                flutter_bin, entry, serial, mode, web_hostname, web_port, extra_defines,
            ),
            reason="web build, no device to attach to",
            deadline=BUILD_DEADLINE_S,
        )

    package = application_id(project_path)

    if force_install:
        return Plan(
            launch="run",
            argv=flutter_module.machine_argv(
                flutter_bin, entry, serial, mode, web_hostname, web_port, extra_defines,
                use_binary=str(apk_path(project_path)) if apk_path(project_path).is_file() else None,
            ),
            reason="install requested explicitly",
            deadline=BUILD_DEADLINE_S,
        )

    if package and installed(serial, package):
        # Restart it with profiling even when it looks like it is already
        # running: a launcher-started process has no VM service, and attaching
        # to it would wait out the whole deadline before falling back.
        launch_with_profiling(serial, package)
        argv = flutter_module.machine_argv(
            flutter_bin, entry, serial, mode, web_hostname, web_port, extra_defines,
            attach=True,
        )
        return Plan(
            launch="attach",
            argv=argv,
            reason=f"{package} is already installed — attaching, nothing to upload",
            deadline=ATTACH_DEADLINE_S,
            apk=str(apk_path(project_path)) if apk_path(project_path).is_file() else None,
        )

    return Plan(
        launch="run",
        argv=flutter_module.machine_argv(
            flutter_bin, entry, serial, mode, web_hostname, web_port, extra_defines,
        ),
        reason=f"{package or 'the app'} is not installed — first run installs it",
        deadline=BUILD_DEADLINE_S,
    )
