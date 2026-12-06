"""Screen mirroring: scrcpy H.264 -> ffmpeg (fragmented MP4) -> the browser.

The device's hardware H.264 is passed through untouched. ffmpeg remuxes the raw
scrcpy stream into fragmented MP4 and the hub streams those bytes to the browser
over the same WebSocket the app already uses, where a native <video> element
plays them through Media Source Extensions. The hub never decodes video, and no
extra ports or WebRTC negotiation are involved.

The reverse tunnel is the one the scrcpy server expects: the hub listens, maps
the device's abstract socket to it with `adb reverse`, and the server connects
back.
"""
from __future__ import annotations

import os
import re
import select
import shutil
import socket
import subprocess
import threading
import time
from pathlib import Path
from typing import IO

from . import host, scrcpy_server

SOCKET_NAME = "scrcpy"
SERVER_REMOTE_PATH = "/data/local/tmp/scrcpy-server.jar"

_VERSION_CACHE: str | None = None


# --- locally installed scrcpy (discovery only) ------------------------------

def scrcpy_binary() -> str | None:
    return shutil.which("scrcpy")


def scrcpy_version() -> str | None:
    global _VERSION_CACHE
    if _VERSION_CACHE is not None:
        return _VERSION_CACHE or None
    binary = scrcpy_binary()
    if not binary:
        _VERSION_CACHE = ""
        return None
    try:
        output = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=10).stdout
    except Exception:
        _VERSION_CACHE = ""
        return None
    for token in output.replace("\n", " ").split():
        if token and token[0].isdigit() and token.count(".") >= 1:
            _VERSION_CACHE = token
            return token
    _VERSION_CACHE = ""
    return None


def server_path() -> str | None:
    binary = scrcpy_binary()
    candidates: list[str] = []
    if binary:
        real = os.path.realpath(binary)
        prefix = os.path.dirname(os.path.dirname(real))
        candidates += [
            os.path.join(prefix, "share", "scrcpy", "scrcpy-server"),
            os.path.join(os.path.dirname(real), "scrcpy-server"),
        ]
    candidates += [
        "/usr/share/scrcpy/scrcpy-server",
        "/usr/local/share/scrcpy/scrcpy-server",
        "/snap/scrcpy/current/usr/local/share/scrcpy/scrcpy-server",
    ]
    for candidate in candidates:
        if os.path.isfile(candidate):
            return candidate
    return None


# --- helpers ----------------------------------------------------------------

def server_args(version: str, *, audio: bool = False, control: bool = False) -> list[str]:
    """Server options for a raw H.264 stream.

    `raw_stream=true` drops the device-name, codec and frame headers, so the
    socket is pure Annex B H.264 that ffmpeg can remux directly. `cleanup=false`
    keeps the server from deleting its own jar. The first argument must be the
    exact server version.
    """
    return [
        version,
        f"audio={'true' if audio else 'false'}",
        f"control={'true' if control else 'false'}",
        "raw_stream=true",
        # A sleeping/static display encodes no frames, and the browser then sits on
        # "Connecting to the screen…" forever (the socket only carried the codec).
        # Wake it and keep it awake for the lifetime of the mirror.
        "power_on=true",
        "stay_awake=true",
        # A 1080x2400@60 stream is wasteful over a relayed Tailscale path. Keep
        # the picture legible and the latency low; override with FENOX_MIRROR_*.
        f"max_size={os.environ.get('FENOX_MIRROR_MAX_SIZE', '960')}",
        f"max_fps={os.environ.get('FENOX_MIRROR_MAX_FPS', '30')}",
        f"video_bit_rate={os.environ.get('FENOX_MIRROR_BITRATE', '2000000')}",
        # A keyframe every second on a 250 ms relay adds stalls; two seconds is
        # still a fast reconnect and cuts the worst-case frame size.
        "video_codec_options=i-frame-interval:int=1",
        "cleanup=false",
        "log_level=info",
    ]


def codec_from_mp4(init: bytes) -> str:
    """The codec string of a fragmented-MP4 init segment (avcC box).

    ffmpeg re-encodes the mirror, so the source SPS is no longer the output
    profile; the browser must be told the codec the MP4 actually carries.
    """
    i = init.find(b"avcC")
    if i < 0 or i + 8 > len(init):
        return ""
    profile, compat, level = init[i + 5], init[i + 6], init[i + 7]
    return f"avc1.{profile:02x}{compat:02x}{level:02x}"


def path_for(device_id: str) -> str:
    return "device_" + re.sub(r"[^A-Za-z0-9_]", "_", device_id)


def codec_string(annexb: bytes) -> str:
    """The WebCodecs/MSE codec string for an Annex B H.264 stream.

    Reads profile, constraints and level from the Sequence Parameter Set so the
    browser accepts the fMP4 it is about to receive.
    """
    marker = b"\x00\x00\x00\x01\x67"
    index = annexb.find(marker)
    if index == -1 or index + 7 >= len(annexb):
        return "avc1.42E01E"
    profile, constraints, level = annexb[index + 5], annexb[index + 6], annexb[index + 7]
    return f"avc1.{profile:02x}{constraints:02x}{level:02x}"


def available(data_dir: Path | str | None = None) -> tuple[bool, str]:
    if host.adb_client() is None:
        return False, "adb was not found on this machine"
    if shutil.which("ffmpeg") is None:
        return False, "ffmpeg was not found on this machine"
    return True, ""


def _port_arg() -> int:
    from . import adb
    return adb.current_port() or adb.server_port()


class MirrorSession:
    """scrcpy + ffmpeg producing fragmented MP4 for one device."""

    def __init__(self, serial: str, device_id: str, data_dir: Path | str, version: str | None = None):
        self.serial = serial
        self.path = path_for(device_id)
        self.data_dir = Path(data_dir)
        self.version = version or scrcpy_server.PINNED_VERSION
        self.codec = "avc1.42E01E"
        self._server: subprocess.Popen | None = None
        self._ffmpeg: subprocess.Popen | None = None
        self._listener: socket.socket | None = None
        self._sock: socket.socket | None = None
        self._pump: threading.Thread | None = None
        self._log: IO[bytes] | None = None
        self._server_log: IO[bytes] | None = None
        self._server_log_path: Path | None = None
        self._stopping = threading.Event()
        self._port = 0
        # First ffmpeg fragment (ftyp + moov + first moof). Replayed to a viewer
        # that connects after the initial one, otherwise MSE starts mid-stream.
        self._init = b""

    def _adb(self, args: list[str], timeout: int = 30) -> str:
        client = host.adb_client()
        if client is None:
            return "adb was not found"
        result = host.run([client, "-P", str(_port_arg()), "-s", self.serial, *args], timeout=timeout)
        return result.stdout or result.stderr

    def _remote_jar_matches(self, jar: Path) -> bool:
        """Avoid pushing the ~12 MB server jar on every mirror reconnect."""
        try:
            size = str(jar.stat().st_size)
        except OSError:
            return False
        remote_size = self._adb(["shell", "stat", "-c", "%s", SERVER_REMOTE_PATH], timeout=10).strip()
        if remote_size == size:
            return True
        # Size can match a different build; verify content when sha256sum exists.
        import hashlib
        local_hash = hashlib.sha256(jar.read_bytes()).hexdigest()
        remote_hash = self._adb(["shell", "sha256sum", SERVER_REMOTE_PATH], timeout=20)
        return local_hash in remote_hash

    def start(self) -> None:
        jar = scrcpy_server.ensure(self.data_dir, self.version)

        if not self._remote_jar_matches(jar):
            pushed = self._adb(["push", str(jar), SERVER_REMOTE_PATH], timeout=120)
            if "1 file pushed" not in pushed:
                raise RuntimeError(pushed.strip() or "could not push the scrcpy server to the device")

        binary = host.adb_client()
        if binary is None:
            raise RuntimeError("adb was not found")

        log_dir = self.data_dir / "mirror"
        log_dir.mkdir(parents=True, exist_ok=True)
        self._server_log_path = log_dir / f"{self.path}.scrcpy.log"
        self._server_log = open(self._server_log_path, "wb")

        # The server has to boot a JVM on the phone and open a socket back to
        # us. Ten seconds is not enough when the phone is busy installing an
        # app, and the failure looked like a black screen with "timed out".
        timeout = float(os.environ.get("FENOX_MIRROR_ACCEPT_TIMEOUT", "30"))
        last_error = ""
        for attempt in range(2):
            self._listener = socket.socket()
            self._listener.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            self._listener.bind(("127.0.0.1", 0))
            self._listener.listen(1)
            self._listener.settimeout(timeout)
            self._port = self._listener.getsockname()[1]
            self._adb(["reverse", f"localabstract:{SOCKET_NAME}", f"tcp:{self._port}"], timeout=30)
            self._server = subprocess.Popen(
                [binary, "-P", str(_port_arg()), "-s", self.serial, "shell",
                 f"CLASSPATH={SERVER_REMOTE_PATH}", "app_process", "/",
                 "com.genymobile.scrcpy.Server", *server_args(self.version)],
                stdout=subprocess.DEVNULL, stderr=self._server_log, stdin=subprocess.DEVNULL,
            )
            try:
                self._sock, _ = self._listener.accept()
                last_error = ""
                break
            except OSError as exc:
                last_error = str(exc)
                if self._server is not None:
                    try:
                        self._server.terminate()
                        self._server.wait(timeout=5)
                    except Exception:
                        pass
                    self._server = None
            finally:
                if self._listener is not None:
                    self._listener.close()
                    self._listener = None
            if attempt == 0:
                time.sleep(1.0)
        if self._sock is None:
            detail = self._server_log_tail()
            self.stop()
            raise RuntimeError(
                f"the scrcpy server did not connect back ({last_error or 'timed out'})"
                + (f": {detail}" if detail else "")
            )

        # Sniff the first bytes for the SPS so the browser knows the codec.
        first = self._sock.recv(65536)
        if not first:
            self.stop()
            raise RuntimeError("the scrcpy stream sent no data")
        self.codec = codec_string(first)

        ffmpeg = shutil.which("ffmpeg")
        if ffmpeg is None:
            self.stop()
            raise RuntimeError("ffmpeg was not found")
        log_dir = self.data_dir / "mirror"
        log_dir.mkdir(parents=True, exist_ok=True)
        self._log = open(log_dir / f"{self.path}.ffmpeg.log", "wb")
        self._ffmpeg = subprocess.Popen(
            # Raw H.264 carries no timestamps, so ffmpeg uses wallclock time; the
            # probe stays smaller than the live stream so ffmpeg never waits for
            # data that will not come. Output is fragmented MP4 the browser can
            # append to a MediaSource buffer.
            [ffmpeg, "-hide_banner", "-loglevel", "warning",
             # Raw H.264 has no timestamps, and stream-copying it gave duplicate
             # DTS that MSE rejected on the third append. A deterministic 30 fps
             # encode gives every frame a monotonic timestamp and a codec the
             # browser can decode without guessing.
             "-fflags", "+genpts",
             "-probesize", "65536", "-analyzeduration", "0",
             "-f", "h264", "-i", "pipe:0",
             "-an", "-vf", "setpts=N/(30*TB)",
             "-c:v", "libx264", "-preset", "ultrafast", "-tune", "zerolatency",
             "-profile:v", "baseline", "-level", "3.1", "-pix_fmt", "yuv420p",
             "-g", "60", "-keyint_min", "30", "-sc_threshold", "0",
             "-r", "30",
             # One fragment per encoded frame avoids waiting for the phone's
             # next keyframe/GOP before bytes reach the browser.
             "-movflags", "frag_every_frame+empty_moov+default_base_moof",
             "-flush_packets", "1",
             "-f", "mp4", "pipe:1"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._log,
        )
        # Feed the sniffed bytes, then the rest of the stream.
        assert self._ffmpeg.stdin is not None
        try:
            self._ffmpeg.stdin.write(first)
            self._ffmpeg.stdin.flush()
        except OSError:
            pass
        self._pump = threading.Thread(target=self._pump_socket, daemon=True, name=f"fenox-mirror-{self.path}")
        self._pump.start()
        # Assemble the full init segment (ftyp + moov + avcC). A single pipe read
        # can stop after the 28-byte ftyp box; handing that to MSE is fatal.
        try:
            init = b""
            deadline = time.monotonic() + 3
            while time.monotonic() < deadline and len(init) < 1_000_000:
                chunk = self.read(65536)
                if not chunk:
                    break
                init += chunk
                if b"moov" in init and b"avcC" in init:
                    break
            if init:
                self._init = init
                self.codec = codec_from_mp4(init) or self.codec
        except Exception:  # noqa: BLE001
            pass

    def _server_log_tail(self, limit: int = 400) -> str:
        """The last thing the scrcpy server said, for the error message.

        A mirror that fails silently is the worst outcome: the owner sees a
        black rectangle and has nothing to act on. The server's own output is
        the only place the reason exists.
        """
        if self._server_log is not None:
            try:
                self._server_log.flush()
            except (OSError, ValueError):
                pass
        if self._server_log_path is None:
            return ""
        try:
            text = self._server_log_path.read_text(errors="replace").strip()
        except OSError:
            return ""
        return text[-limit:]

    def _pump_socket(self) -> None:
        sock = self._sock
        ffmpeg = self._ffmpeg
        if sock is None or ffmpeg is None or ffmpeg.stdin is None:
            return
        try:
            while True:
                chunk = sock.recv(65536)
                if not chunk:
                    break
                ffmpeg.stdin.write(chunk)
        except (OSError, ValueError):
            pass
        finally:
            try:
                ffmpeg.stdin.close()
            except OSError:
                pass

    def read(self, size: int = 65536) -> bytes:
        """The next fragment of MP4 from ffmpeg, or b"" when it ends or stops.

        A plain blocking read is what made shutdown hang: the mirror thread sat
        in `read()` while uvicorn waited for it forever. Polling the pipe with a
        short timeout lets `stop()` end the read promptly.
        """
        if self._ffmpeg is None or self._ffmpeg.stdout is None:
            return b""
        stream = self._ffmpeg.stdout
        try:
            fd = stream.fileno()
        except (OSError, ValueError):
            return b""
        while not self._stopping.is_set():
            try:
                ready, _, _ = select.select([fd], [], [], 0.5)
            except (OSError, ValueError):
                return b""
            if not ready:
                continue
            try:
                chunk = os.read(fd, size)
            except (OSError, ValueError):
                return b""
            if chunk and not self._init:
                self._init = chunk
            return chunk
        return b""

    def initial(self) -> bytes:
        """The fMP4 initialization fragment for a viewer connecting later."""
        return self._init

    def stop(self) -> None:
        self._stopping.set()
        if self._sock is not None:
            try:
                self._sock.close()
            except OSError:
                pass
            self._sock = None
        if self._listener is not None:
            try:
                self._listener.close()
            except OSError:
                pass
            self._listener = None
        if self._pump is not None:
            self._pump.join(timeout=3)
            self._pump = None
        if self._ffmpeg is not None:
            try:
                self._ffmpeg.terminate()
                self._ffmpeg.wait(timeout=5)
            except Exception:
                try:
                    self._ffmpeg.kill()
                except Exception:
                    pass
            self._ffmpeg = None
        if self._log is not None:
            try:
                self._log.close()
            except OSError:
                pass
            self._log = None
        if self._server is not None:
            try:
                self._server.terminate()
                self._server.wait(timeout=5)
            except Exception:
                try:
                    self._server.kill()
                except Exception:
                    pass
            self._server = None
        if self._port:
            self._adb(["reverse", "--remove", f"localabstract:{SOCKET_NAME}"], timeout=10)
