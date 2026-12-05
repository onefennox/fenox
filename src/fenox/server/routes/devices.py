"""Device registry, discovery, connection, and per-device data."""
from __future__ import annotations

import subprocess
import time

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from pydantic import BaseModel, Field

from ...core import adb, devices, host
from ..security import require_owner

router = APIRouter(prefix="/api/devices", tags=["devices"], dependencies=[Depends(require_owner)])

VALID_TYPES = {"usb", "emulator", "wireless"}


class DeviceUpdate(BaseModel):
    name: str | None = None
    type: str | None = None
    model: str | None = None
    serial: str | None = None
    ip: str | None = None
    port: str | None = None
    disabled: bool | None = None


class PairRequest(BaseModel):
    ip: str
    port: str
    code: str = Field(min_length=1)


class WirelessConnectRequest(BaseModel):
    ip: str
    port: str


class TcpipRequest(BaseModel):
    port: int = 5555


def _view(store, alias: str, connected: list[str]) -> dict:
    info = store.device(alias) or {}
    serial = devices.live_serial(store, alias, connected)
    return {
        "id": alias,
        "type": info.get("type"),
        "model": info.get("model"),
        "serial": serial,
        "ip": info.get("ip"),
        "port": info.get("port"),
        "disabled": bool(info.get("disabled", False)),
        "online": serial is not None,
    }


@router.get("")
def list_devices(request: Request) -> dict:
    store = request.app.state.store
    devices.reconcile_registry(store)
    connected = adb.connected_ids()
    items = [_view(store, alias, connected) for alias in store.devices()]
    return {"devices": items, "pending": [{"id": i, "state": s} for i, s in adb.pending_devices()]}


@router.post("/discover")
def discover(request: Request, mode: str = "all") -> dict:
    """Scan for devices on one or both transports.

    `usb` finds phones plugged in and emulators; `wireless` finds phones already
    paired on this network over mDNS. `all` runs both.
    """
    if mode not in ("all", "usb", "wireless"):
        raise HTTPException(status_code=422, detail="mode must be all, usb or wireless")
    store = request.app.state.store
    added: list[str] = []
    pending: list[tuple[str, str]] = []
    if mode in ("all", "usb"):
        added += devices.autodetect(store)
    if mode in ("all", "wireless"):
        wireless_added, pending = devices.autodetect_wireless(store, force=True)
        added += wireless_added
    connected = adb.connected_ids()
    return {
        "added": added,
        "pending": [{"ip": ip, "port": port} for ip, port in pending],
        "devices": [_view(store, alias, connected) for alias in store.devices()],
    }


@router.post("/connect-wireless")
def connect_wireless(request: Request, body: WirelessConnectRequest) -> dict:
    """Connect a phone by address once it is paired (or if it accepts directly)."""
    store = request.app.state.store
    ok, result = adb.connect(body.ip, body.port)
    if not ok:
        raise HTTPException(status_code=409, detail=result or "could not connect")

    existing = next((alias for alias, info in store.devices().items() if info.get("ip") == body.ip), None)
    if existing:
        info = store.device(existing) or {}
        info["port"] = str(body.port)
        store.upsert_device(existing, info)
        return _view(store, existing, adb.connected_ids())

    serial = f"{body.ip}:{body.port}"
    model = adb.getprop(serial, "ro.product.model") or "Android device"
    identity = adb.device_identity(serial)
    existing = next((alias for alias, info in store.devices().items() if identity and info.get("identity") == identity), None)
    if existing:
        info = store.device(existing) or {}
        info.update({"ip": body.ip, "port": str(body.port), "model": model, "identity": identity})
        store.upsert_device(existing, info)
        return _view(store, existing, adb.connected_ids())
    base = model.replace(" ", "").replace("_", "").lower() or "phone"
    name, n = base, 2
    while store.device(name) is not None:
        name, n = f"{base}{n}", n + 1
    info = {"type": "wireless", "ip": body.ip, "model": model, "port": str(body.port)}
    if identity:
        info["identity"] = identity
    store.upsert_device(name, info)
    return _view(store, name, adb.connected_ids())


@router.get("/{device_id}")
def get_device(request: Request, device_id: str) -> dict:
    store = request.app.state.store
    if store.device(device_id) is None:
        raise HTTPException(status_code=404, detail="device not found")
    return _view(store, device_id, adb.connected_ids())


@router.patch("/{device_id}")
def update_device(request: Request, device_id: str, body: DeviceUpdate) -> dict:
    store = request.app.state.store
    info = store.device(device_id)
    if info is None:
        raise HTTPException(status_code=404, detail="device not found")

    target = device_id
    if body.name and body.name != device_id:
        if store.device(body.name) is not None:
            raise HTTPException(status_code=409, detail="a device with that name already exists")
        target = body.name

    updates = body.model_dump(exclude_none=True, exclude={"name"})
    if "type" in updates and updates["type"] not in VALID_TYPES:
        raise HTTPException(status_code=422, detail=f"type must be one of {sorted(VALID_TYPES)}")
    info.update(updates)

    if target != device_id:
        # The alias is the key, so a rename is a new record and a removal of the old.
        store.delete_device(device_id)
    store.upsert_device(target, info)
    return _view(store, target, adb.connected_ids())


@router.delete("/{device_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_device(request: Request, device_id: str) -> Response:
    store = request.app.state.store
    if store.device(device_id) is None:
        raise HTTPException(status_code=404, detail="device not found")
    store.delete_device(device_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{device_id}/tcpip")
def enable_tcpip(request: Request, device_id: str, body: TcpipRequest) -> dict:
    """Enable ADB over Wi-Fi from a currently connected USB/emulator transport."""
    store = request.app.state.store
    serial = devices.live_serial(store, device_id)
    if serial is None:
        raise HTTPException(status_code=409, detail="device is offline")
    port = max(1024, min(int(body.port), 65535))
    client = host.adb_client()
    if client is None:
        raise HTTPException(status_code=502, detail="adb was not found")
    result = host.run([client, "-P", str(adb.current_port() or adb.server_port()), "-s", serial, "tcpip", str(port)], timeout=20)
    output = (result.stdout or result.stderr).strip()
    if not result.ok or "restarting" not in output.lower():
        raise HTTPException(status_code=502, detail=output or "could not enable Wi-Fi ADB")
    return {"ok": True, "port": port, "detail": output}


@router.post("/{device_id}/connect")
def connect_device(request: Request, device_id: str) -> dict:
    store = request.app.state.store
    if store.device(device_id) is None:
        raise HTTPException(status_code=404, detail="device not found")
    serial = devices.resolve_serial(store, device_id)
    if serial is None:
        raise HTTPException(status_code=409, detail="device is not reachable")
    return {"id": device_id, "serial": serial, "online": True}


@router.post("/pair")
def pair_device(body: PairRequest) -> dict:
    """Pair a phone by IP, pairing port, and code. No prior registration needed."""
    ok, result = adb.pair(body.ip, body.port, body.code)
    if not ok:
        raise HTTPException(status_code=409, detail=result or "pairing failed")
    return {"paired": True, "detail": result}


@router.get("/{device_id}/telemetry")
def device_telemetry(request: Request, device_id: str) -> dict:
    store = request.app.state.store
    serial = devices.live_serial(store, device_id)
    if serial is None:
        raise HTTPException(status_code=409, detail="device is offline")
    return {"id": device_id, "serial": serial, "telemetry": devices.telemetry(serial)}


@router.get("/{device_id}/screenshot")
def device_screenshot(request: Request, device_id: str) -> Response:
    store = request.app.state.store
    serial = devices.live_serial(store, device_id)
    if serial is None:
        raise HTTPException(status_code=409, detail="device is offline")
    try:
        result = subprocess.run(
            ["adb", "-s", serial, "exec-out", "screencap", "-p"],
            capture_output=True, timeout=20, stdin=subprocess.DEVNULL,
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="screenshot timed out") from exc
    if result.returncode != 0 or not result.stdout.startswith(b"\x89PNG"):
        raise HTTPException(status_code=502, detail="could not read a screenshot from the device")
    host.ensure_output_dirs()
    capture = host.output_dirs()["screenshot"] / f"{device_id}-{int(time.time())}.png"
    capture.write_bytes(result.stdout)
    return Response(content=result.stdout, media_type="image/png", headers={"X-Capture-Path": str(capture)})
