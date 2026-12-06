"""The run-vs-attach decision.

The expensive mistake this prevents: installing a 200 MB debug APK on every Run
when the app is already on the phone. The decision is made before anything is
spawned, so it is cheap to test and impossible to get wrong silently.
"""
import os
import stat
from pathlib import Path

from fenox.core import flutter, runplan


def _project(tmp_path: Path, application_id: str = "com.example.demo") -> Path:
    project = tmp_path / "demo"
    app = project / "android" / "app"
    app.mkdir(parents=True)
    (app / "build.gradle.kts").write_text(
        f'android {{\n    defaultConfig {{\n        applicationId = "{application_id}"\n    }}\n}}\n'
    )
    return project


def test_application_id_is_read_from_the_project(tmp_path):
    project = _project(tmp_path, "com.paylesa.marketplace")
    assert runplan.application_id(project) == "com.paylesa.marketplace"


def test_missing_gradle_falls_back_to_the_manifest(tmp_path):
    project = tmp_path / "demo"
    manifest = project / "android/app/src/main"
    manifest.mkdir(parents=True)
    (manifest / "AndroidManifest.xml").write_text('<manifest package="com.from.manifest" />')
    assert runplan.application_id(project) == "com.from.manifest"


def test_default_runs_even_when_the_app_is_already_installed(tmp_path, monkeypatch):
    """The default launch is a run: only a run supports hot restart too."""
    project = _project(tmp_path)
    entry = {"path": str(project)}
    calls = {}
    monkeypatch.setattr(runplan, "installed", lambda serial, package: True)
    monkeypatch.setattr(runplan, "running", lambda serial, package: True)
    monkeypatch.setattr(runplan, "launch_with_profiling", lambda serial, package: calls.setdefault("launched", True))

    plan = runplan.decide("/opt/flutter/bin/flutter", entry, "100.95.8.67:5555", {}, "local")

    assert plan.launch == "run"
    assert plan.argv[1] == "run"
    assert "--machine" in plan.argv
    assert "launched" not in calls


def test_attach_is_available_as_an_explicit_shortcut(tmp_path, monkeypatch):
    project = _project(tmp_path)
    entry = {"path": str(project)}
    touched = []
    monkeypatch.setattr(runplan, "installed", lambda serial, package: True)
    monkeypatch.setattr(runplan, "running", lambda serial, package: True)
    monkeypatch.setattr(runplan, "launch_with_profiling",
                        lambda serial, package: (touched.append(package), (True, ""))[1])

    plan = runplan.decide("/opt/flutter/bin/flutter", entry, "serial", {}, "local", strategy="attach")

    assert plan.launch == "attach"
    assert plan.argv[1] == "attach"
    assert plan.deadline == runplan.ATTACH_QUICK_S
    assert touched == []  # the app was left exactly as it was


def test_attach_falls_back_to_a_run_when_nothing_is_installed(tmp_path, monkeypatch):
    project = _project(tmp_path)
    monkeypatch.setattr(runplan, "installed", lambda serial, package: False)

    plan = runplan.decide("/opt/flutter/bin/flutter", {"path": str(project)}, "serial", {}, "local",
                          strategy="attach")

    assert plan.launch == "run"
    assert "nothing to attach to" in plan.reason


def test_the_second_attempt_relaunches_with_profiling(tmp_path, monkeypatch):
    project = _project(tmp_path)
    entry = {"path": str(project)}
    launched = []
    monkeypatch.setattr(runplan, "installed", lambda serial, package: True)
    monkeypatch.setattr(runplan, "launch_with_profiling",
                        lambda serial, package: (launched.append(package), (True, ""))[1])

    plan = runplan.decide("/opt/flutter/bin/flutter", entry, "serial", {}, "local",
                          strategy="attach_relaunched")

    assert plan.launch == "attach"
    assert plan.deadline == runplan.ATTACH_RETRY_S
    assert launched == ["com.example.demo"]
    assert "relaunched" in plan.reason


def test_installs_when_the_app_is_absent(tmp_path, monkeypatch):
    project = _project(tmp_path)
    entry = {"path": str(project)}
    monkeypatch.setattr(runplan, "installed", lambda serial, package: False)

    plan = runplan.decide("/opt/flutter/bin/flutter", entry, "serial", {}, "local")

    assert plan.launch == "run"
    assert plan.argv[1] == "run"
    assert "--machine" in plan.argv
    assert plan.deadline == runplan.BUILD_DEADLINE_S


def test_force_install_reuses_a_prebuilt_apk(tmp_path, monkeypatch):
    project = _project(tmp_path)
    apk = project / runplan.DEBUG_APK
    apk.parent.mkdir(parents=True)
    apk.write_bytes(b"fake apk")
    entry = {"path": str(project)}
    monkeypatch.setattr(runplan, "installed", lambda serial, package: True)

    plan = runplan.decide("/opt/flutter/bin/flutter", entry, "serial", {}, "local", force_install=True)

    assert plan.launch == "run"
    assert f"--use-application-binary={apk}" in plan.argv


def test_a_fresh_apk_skips_the_gradle_build(tmp_path, monkeypatch):
    project = _project(tmp_path)
    apk = project / runplan.DEBUG_APK
    apk.parent.mkdir(parents=True)
    apk.write_bytes(b"fake apk")
    future = apk.stat().st_mtime + 60
    os.utime(apk, (future, future))
    monkeypatch.setattr(runplan, "installed", lambda serial, package: False)

    plan = runplan.decide("/opt/flutter/bin/flutter", {"path": str(project)}, "serial", {}, "local")

    assert f"--use-application-binary={apk}" in plan.argv
    assert "reusing" in plan.reason


def test_a_stale_apk_is_rebuilt(tmp_path, monkeypatch):
    project = _project(tmp_path)
    apk = project / runplan.DEBUG_APK
    apk.parent.mkdir(parents=True)
    apk.write_bytes(b"fake apk")
    past = apk.stat().st_mtime - 600
    os.utime(apk, (past, past))
    source = project / "lib" / "main.dart"
    source.parent.mkdir()
    source.write_text("void main() {}")
    monkeypatch.setattr(runplan, "installed", lambda serial, package: False)

    plan = runplan.decide("/opt/flutter/bin/flutter", {"path": str(project)}, "serial", {}, "local")

    assert "--use-application-binary" not in " ".join(plan.argv)
    assert "building" in plan.reason


def test_web_server_never_attaches(tmp_path, monkeypatch):
    project = _project(tmp_path)
    monkeypatch.setattr(runplan, "installed", lambda serial, package: True)
    plan = runplan.decide("/opt/flutter/bin/flutter", {"path": str(project)}, "web-server", {}, "local",
                          web_hostname="0.0.0.0", web_port=8090)
    assert plan.launch == "run"
    assert "--web-port=8090" in plan.argv


def test_preflight_names_a_broken_java_home(tmp_path, monkeypatch):
    from fenox.core import host

    project = _project(tmp_path)
    monkeypatch.setenv("JAVA_HOME", "/usr/lib/jvm/does-not-exist")
    monkeypatch.setattr(host, "java_home", lambda: None)
    issues = flutter.preflight("/opt/flutter/bin/flutter", {"path": str(project)})
    assert any("JAVA_HOME" in issue and "does not exist" in issue for issue in issues)


def test_preflight_names_a_broken_android_sdk(tmp_path):
    project = _project(tmp_path)
    sdk = tmp_path / "sdk"
    sdk.mkdir()
    issues = flutter.preflight("/opt/flutter/bin/flutter", {"path": str(project)}, {"android_sdk": str(sdk)})
    assert any("platform-tools/adb" in issue for issue in issues)


def test_preflight_is_quiet_on_a_healthy_machine(tmp_path, monkeypatch):
    project = _project(tmp_path)
    sdk = tmp_path / "sdk"
    (sdk / "platform-tools").mkdir(parents=True)
    adb = sdk / "platform-tools/adb"
    adb.write_text("#!/bin/sh\n")
    adb.chmod(adb.stat().st_mode | stat.S_IEXEC)
    monkeypatch.setenv("JAVA_HOME", str(tmp_path))
    assert flutter.preflight("/opt/flutter/bin/flutter", {"path": str(project)}, {"android_sdk": str(sdk)}) == []
