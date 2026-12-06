# Fenox — the run protocol (amendment to SPEC §9)

> Status: **proposed amendment.** §9 chose `--pid-file` + `SIGUSR1/SIGUSR2` and
> called it final. That control path is sound in principle, but a real deployment
> exposed three failures it cannot fix: the PID file only appears *after* the app
> launches, so a slow install leaves the buttons dead and the session "starting"
> forever; run state has to be scraped from text; and every `Run` re-uploads the
> whole APK. This document keeps §9's intent and replaces the mechanism.

---

## 1. What actually happened (measured, not theorised)

Deployed on a headless Linux box (8 vCPU, 148 GB disk, Flutter 3.47.7 pinned to
the CI runner image) driving an Android 10 phone over a tailnet.

| Observation | Value | Consequence |
|---|---|---|
| `flutter build apk --debug` | **200 MB** | every `flutter run` uploads it |
| — `kernel_blob.bin` | **90 MB** | debug-only (JIT) |
| — `libflutter.so` (arm64) | 37 MB | debug, unstripped |
| — `VkLayer_khronos_validation.so` | 14.5 MB | debug-only |
| — `isolate_snapshot_data` | 11 MB | debug-only |
| Phone link | direct, **RTT 1.334 s** | ~0.5–1.5 MB/s effective |
| `flutter run` at `Installing …apk…` | **stalled**, no output | looks like a hang |
| `flutter.pid` | **never created** | Reload/Restart stay disabled |
| Session row after 6 min | `status=starting` | UI lies indefinitely |
| A crashed run (exit 1) | page said *"started 1h ago"* | timestamp bug (naive UTC read as local) |

Reproduced **outside Fenox** with the exact argv Fenox builds: the stall is in
Flutter's install step, not in Fenox. But Fenox's protocol is why the user cannot
tell the difference.

---

## 2. Decisions

1. **Control channel = `flutter run --machine` JSON-RPC.** Not signals, not
   keystrokes. This is what Dart-Code/VS Code use; it is documented in the SDK we
   ship (`$FLUTTER_ROOT/packages/flutter_tools/doc/daemon.md`).
2. **Keep SIGUSR1/SIGUSR2 as a fallback** when `--machine` is unavailable
   (older SDKs) — the §9 path stays as a safety net, not the primary.
3. **A run is not the only way to start.** Add *attach*: if the build on the
   device matches the working tree, hot reload without uploading anything.
4. **Every state comes from an event, and every wait has a deadline.**
5. **Sessions outlive the hub.** A hub restart must not kill a running app.

---

## 3. Control channel

Spawn exactly:

```
flutter run --machine -d <serial> [--use-application-binary <apk>] [--no-pub] <dart-defines>
```

**Framing:** stdin accepts one JSON array per line (`[{...}]\n`); stdout emits
one JSON array per line. Never mix human-readable text into stdout — route it to
stderr or log it separately.

### Commands Fenox sends

| Button | Message | Notes |
|---|---|---|
| **Reload** | `{"method":"app.restart","params":{"appId":<id>,"fullRestart":false,"reason":"manual","debounce":true},"id":<n>}` | returns `{code, message}`; `code == 0` is success |
| **Restart** | same with `"fullRestart":true` | |
| **Stop** | `{"method":"app.stop","params":{"appId":<id>},"id":<n>}` | returns bool |
| **Detach** (optional) | `{"method":"app.detach","params":{"appId":<id>},"id":<n>}` | leaves the app running |

### Events Fenox consumes

| Event | Params | Use |
|---|---|---|
| `app.start` | `appId`, `directory`, `deviceId`, `launchMode` (`run`/`attach`), `mode` | know whether this is a run or an attach |
| `app.started` | `appId` | **the app is live** → enable Reload/Restart |
| `app.debugPort` | `appId`, port/host, `wsUri` | DevTools link, attach target |
| `app.progress` | `id`, `message`, `finished` | real *building / installing* states |
| `app.log` | `appId`, `log`, optional `error` | terminal pane |
| `app.warning` | `warningId`, … | surface toolchain warnings (see §8) |
| `app.stop` | `appId` | session ended → record exit code |

The `appId` from `app.start` is what every command needs — which is precisely
what the PID file was being asked to provide, but arriving *at the start* rather
than after the app is already up.

---

## 4. The 200 MB fix: run **or** attach

`flutter run` always builds, installs and launches. `flutter attach` connects to
an app that is **already installed and running**, over the existing adb forward,
and gives the same hot reload with **zero upload**.

### Build identity

After each successful build, Fenox records:

```
(project_id, device_id) -> { apk_sha256, built_at, build_mode }
```

and reads the device side with
`adb shell dumpsys package <applicationId>` (versionCode + lastUpdateTime) to
confirm the installed app is the one we built.

### Decision

```
if a live session exists for (project, device):
        -> navigate to it; Reload/Restart already work        (0 upload)
elif installed app matches apk_sha256 and has a live VM service:
        -> flutter attach --machine                            (~4 s, measured)
elif installed app matches apk_sha256 but was launched by the phone (no VM service):
        -> adb shell am start -n <pkg>/<activity> --ez enable-dart-profiling true
        -> flutter attach --machine                            (~4 s, 0 upload)
elif apk exists for the current tree (hash matches):
        -> flutter run --machine --use-application-binary <apk> (upload once)
else:
        -> flutter run --machine                               (build + upload)
```

**Verified on the deployed box (Android 10, RTT 1.3 s, no upload):**

```
daemon.connected  version 0.6.1
app.start         launchMode "attach"
app.debugPort     ws://127.0.0.1:43647/MIwSfcEeqv4=/ws
app.devTools      http://127.0.0.1:43647/…/devtools/?uri=…
app.progress      "Syncing files to device CPH2021…" → finished
app.started       appId 1504dcf5-…
→ app.restart {"fullRestart": false}
app.progress      "Performing hot reload…" → finished
result            {"code": 0, "message": "Reloaded 0 libraries"}
total             "Reloaded 0 libraries in 4,159ms (compile 33 ms, reassemble 2604 ms)"
```

**A critical detail this proved:** an app started from the launcher has **no VM
service**, so `flutter attach` waits forever (`Waiting for a connection from
Flutter on …`). Launching the *same installed APK* through adb with
`--ez enable-dart-profiling true` makes it print

```
I flutter : The Dart VM service is listening on http://127.0.0.1:35683/R7lanEnz7hc=/
```

and attach then completes. So the no-upload path is: **launch with profiling →
attach**, never a rebuild. (A `flutter run` launch enables the service implicitly,
which is why attach works after any run.)

**Why this is the whole fix:** hot reload compiles a kernel and pushes it through
the VM service. The APK never moves again. The first install is the only time the
200 MB crosses the link.

---

## 5. Session states

| State | Entered on | Exit on |
|---|---|---|
| `queued` | Run pressed, waiting for a slot | scheduler grants |
| `preparing` | preflight running | preflight passes |
| `building` | `app.progress` says building / Gradle line | build artifact appears |
| `installing` | `app.progress` says installing | install completes |
| `starting` | install complete, waiting for the VM service | `app.started` |
| `running` | `app.started` | `app.stop` |
| `exited` | process exit | — (terminal) |
| `failed` | non-zero exit, preflight failure, or deadline | — (terminal) |

Rules:

- `Reload`/`Restart` are enabled **only** in `running`.
- `installing` shows bytes and an ETA (§7), not a spinner.
- Terminal states are written once and never overwritten by a late event.
- Timestamps are stored as UTC with an explicit offset (`…Z`) and rendered in the
  viewer's timezone. The naive-UTC bug that showed "started 1h ago" is a bug, not
  a rounding.

---

## 6. Preflight (fail before spawning, with the reason)

Extend `flutter.preflight()` — it currently checks only that Flutter and the
project directory exist. Add, in order, with a specific message for each:

| Check | Fails when | Message shown |
|---|---|---|
| Flutter resolves | `which flutter` empty | "Flutter SDK not found — set it in Settings" |
| Version pin | `flutter --version` ≠ `/etc/flutter-pin` | "devbox Flutter X ≠ CI image Y — run flutter-sync-check" |
| Android SDK | `$ANDROID_HOME/platform-tools/adb` missing | "Android SDK not found at $ANDROID_HOME" |
| Java | `JAVA_HOME` set **and** the directory missing | "JAVA_HOME points at a missing directory: …" |
| adb server | `adb devices` errors | "adb server unavailable" |
| Device | not in `device` state | "device unauthorised — tap Allow on the phone" |
| Disk | free < 5 GB | "not enough disk to build (N GB free)" |
| Gradle band | project Gradle/AGP/Kotlin below Flutter's minimum | warning, not a blocker (§8) |

The `JAVA_HOME` check is not hypothetical: a unit with
`JAVA_HOME=/usr/lib/jvm/default-java` (a symlink Ubuntu 24.04 does not create)
failed a build in 33 ms while manual builds, which never set `JAVA_HOME`, passed.

---

## 7. Deadlines and progress

No state may wait forever.

| Phase | Deadline | On expiry |
|---|---|---|
| build | 20 min | `failed: build timeout` + last 20 log lines |
| install | `max(300 s, size_MB / measured_MBps * 60 * 2)` | `failed: install too slow for this link` |
| attach/start | 90 s | `failed: app did not report a VM service` |

Measured throughput is kept per device (EWMA) so the ETA shown before pressing
Run — "200 MB ≈ 6 min on this link" — is honest.

Progress for install: prefer `adb push` (byte progress) followed by
`pm install -r -t`, or parse Flutter's progress events; either way the UI shows
**bytes moved**, because a bare "Installing…" over a 1.3 s RTT link is
indistinguishable from a hang.

---

## 8. Toolchain warnings belong in the dashboard

`flutter run` prints, and Fenox currently buries in the transcript:

```
Warning: Flutter support for your project's Gradle version (8.14.0) will soon be dropped…
Warning: … Android Gradle Plugin version (8.11.1) will soon be dropped…
Warning: … Kotlin version (2.2.20) will soon be dropped…
```

These are the same class as `flutter-pin` drift: today a warning, later a hard
failure. Parse `app.warning` / these lines and render a per-project badge with
the required minimum (`Gradle ≥ 9.1.0`, `AGP ≥ 9.0.1`, `Kotlin ≥ 2.3.20`), so
upgrading is a scheduled task rather than an outage.

---

## 9. Supervision (sessions outlive the hub)

Today the child is owned by the web process: restart the hub and every session
dies with it, and status is whatever was in memory.

Proposed:

```
systemd-run --unit=fenox-run-<session> --uid=<owner> \
  --setenv=… --property=KillMode=mixed \
  /usr/local/lib/fenox/bin/fenox-session <session.json>
```

- `fenox-session` spawns `flutter run --machine`, exposes a **FIFO**
  (`/run/user/<uid>/fenox/<session>.in`) for commands and writes protocol events
  to a socket/journal.
- The hub reconnects to the FIFO after a restart; the app and its hot-reload
  channel are untouched.
- Orphans: on boot, any session whose unit is not `active` is marked `exited`
  with its recorded exit code — never left `starting`.

---

## 10. Acceptance tests

| # | Test | Pass condition |
|---|---|---|
| 1 | Fresh project, press Run | reaches `running`; UI shows build → install (bytes) → running |
| 2 | Press Reload after editing a widget | change visible in **≤ 3 s**, **zero bytes** uploaded |
| 3 | Press Restart | app returns to first screen in ≤ 5 s, no install |
| 4 | Second Run, same build, app still installed | session reaches `running` in ≤ 5 s with **no upload** |
| 5 | Kill the hub mid-session, reopen | session still `running`; Reload works |
| 6 | Unplug/reboot the phone | session goes `exited`, device shows offline; nothing hangs |
| 7 | `JAVA_HOME` broken deliberately | preflight refuses with the JAVA_HOME message, nothing spawns |
| 8 | Install on a slow link | progress visible; ETA shown before Run; deadline produces `failed` with a reason |

---

## Appendix A — evidence transcript

- `flutter run` (Fenox argv) reaches `Installing build/app/outputs/flutter-apk/app-debug.apk...` and stops emitting; `flutter.pid` never appears; session stays `starting` ≥ 6 min.
- The same command, run by hand with Fenox's environment, behaves identically → the stall is the install, not Fenox.
- APK composition: 130 MB `assets/flutter_assets` (90 MB `kernel_blob.bin`), 56 MB `lib/arm64-v8a`, ~27 MB dex, ~15 MB city/state JSON.
- Phone: `CPH2021`, Android 10 (API 29), direct tailnet path, RTT 1.334 s, battery 16 % at the time.
- A crashed run (`exit_code 1`) rendered as "started 1h ago" → naive-UTC timestamp read as local (+1).
