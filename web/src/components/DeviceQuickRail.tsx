import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Bell,
  Camera,
  Copy,
  Download,
  Home,
  Loader2,
  Lock,
  MenuSquare,
  MoreHorizontal,
  Power,
  RefreshCw,
  RotateCw,
  Smartphone,
  Sun,
  Unlock,
  Video,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";

import {
  connectDevice,
  lockDevice,
  rebootDevice,
  recordDevice,
  runShell,
  screenshotDevice,
  sendInput,
  setBrightness,
  wakeDevice,
} from "@/api/queries";
import { Button, Modal } from "@/components/ui";
import { toast } from "@/lib/toast";

function writeImageToClipboard(image: Blob | Promise<Blob>): Promise<void> {
  try {
    if (!window.isSecureContext || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") {
      throw new Error("Image clipboard access is unavailable. Open Fenox over HTTPS in a browser that supports image clipboard writes.");
    }
    // ClipboardItem accepts a promise. Starting write() synchronously from the
    // click preserves the browser's user-activation window while adb captures.
    return navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
  } catch (error) {
    return Promise.reject(error);
  }
}

function clipboardHelp(error: unknown): string {
  const detail = error instanceof Error ? error.message : String(error);
  return `${detail} Allow clipboard access for this site in your browser, then click Copy again.`;
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

interface RailButtonProps {
  label: string;
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  busy?: boolean;
}

function RailButton({ label, children, onClick, disabled, busy }: RailButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="group relative flex h-9 w-9 cursor-pointer items-center justify-center rounded-[var(--radius-md)] border border-transparent text-[var(--color-muted)] transition-colors hover:border-[var(--color-border)] hover:bg-[var(--color-panel-hover)] hover:text-[var(--color-text)] disabled:cursor-not-allowed disabled:opacity-40"
    >
      {busy ? <Loader2 size={16} className="animate-spin" /> : children}
      <span className="pointer-events-none absolute bottom-full mb-2 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-[var(--radius-sm)] border border-[var(--color-border)] bg-[var(--color-elevated)] px-2 py-1 text-[10px] text-[var(--color-text)] opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100">
        {label}
      </span>
    </button>
  );
}

export function DeviceQuickRail({ deviceId, online }: { deviceId: string; online: boolean }) {
  const [busy, setBusy] = useState("");
  const [controlsOpen, setControlsOpen] = useState(false);
  const [screenshot, setScreenshot] = useState<{ url: string; blob: Blob; copied: boolean } | null>(null);
  const [brightness, setBrightnessValue] = useState(50);
  const [keepAwake, setKeepAwake] = useState(true);
  const [rebootConfirm, setRebootConfirm] = useState(false);

  useEffect(() => {
    return () => {
      if (screenshot) URL.revokeObjectURL(screenshot.url);
    };
  }, [screenshot]);

  const run = async <T,>(name: string, action: () => Promise<T>, success?: string): Promise<T | undefined> => {
    if (!online || busy) return undefined;
    setBusy(name);
    try {
      const result = await action();
      if (success) toast.success(success);
      return result;
    } catch (error) {
      toast.error("Device action failed", error instanceof Error ? error.message : String(error));
      return undefined;
    } finally {
      setBusy("");
    }
  };

  const key = (name: string, code: string) =>
    run(name, () => sendInput(deviceId, { type: "key", key: code }));

  const capture = () =>
    run("screenshot", async () => {
      const shot = screenshotDevice(deviceId);
      // This must be called before the first await, while the click still has
      // user activation. The PNG promise lets adb finish in the background.
      const copy = writeImageToClipboard(shot);
      const [shotResult, copyResult] = await Promise.allSettled([shot, copy]);

      if (shotResult.status === "rejected") throw shotResult.reason;

      const blob = shotResult.value;
      const copied = copyResult.status === "fulfilled";
      if (screenshot) URL.revokeObjectURL(screenshot.url);
      setScreenshot({ url: URL.createObjectURL(blob), blob, copied });

      if (copied) {
        toast.success("Screenshot copied — ready to paste");
      } else {
        toast.error("Screenshot captured, but not copied", clipboardHelp(copyResult.reason));
      }
      return copied;
    });

  const copyScreenshot = async () => {
    if (!screenshot || busy) return;
    setBusy("copy");
    try {
      await writeImageToClipboard(screenshot.blob);
      setScreenshot((current) => current ? { ...current, copied: true } : current);
      toast.success("Screenshot copied — ready to paste");
    } catch (error) {
      toast.error("Could not copy screenshot", clipboardHelp(error));
    } finally {
      setBusy("");
    }
  };

  const record = () =>
    run("record", async () => {
      const blob = await recordDevice(deviceId, 10);
      downloadBlob(blob, `${deviceId}-${Date.now()}.mp4`);
    }, "10-second recording saved");

  const toggleAwake = () =>
    run("awake", () => runShell(deviceId, `settings put global stay_on_while_plugged_in ${keepAwake ? 0 : 7}`))
      .then(() => setKeepAwake((value) => !value));

  const controlAction = (label: string, icon: React.ReactNode, action: () => void, danger = false) => (
    <button
      type="button"
      key={label}
      onClick={action}
      className={`flex cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border px-3 py-2 text-left text-xs transition-colors ${
        danger
          ? "border-red-500/30 text-red-300 hover:bg-red-500/10"
          : "border-[var(--color-border)] text-[var(--color-muted)] hover:bg-[var(--color-panel-hover)] hover:text-[var(--color-text)]"
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <>
      <div className="flex w-full shrink-0 flex-row items-center justify-center gap-1 rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-panel)] p-1 shadow-lg">
        <RailButton label="Screenshot" onClick={capture} disabled={!online} busy={busy === "screenshot"}>
          <Camera size={17} />
        </RailButton>
        <RailButton label="Back" onClick={() => key("back", "BACK")} disabled={!online} busy={busy === "back"}>
          <ArrowLeft size={17} />
        </RailButton>
        <RailButton label="Home" onClick={() => key("home", "HOME")} disabled={!online} busy={busy === "home"}>
          <Home size={17} />
        </RailButton>
        <RailButton label="Recent apps" onClick={() => key("recents", "APP_SWITCH")} disabled={!online} busy={busy === "recents"}>
          <MenuSquare size={17} />
        </RailButton>
        <div className="mx-0.5 h-6 w-px bg-[var(--color-border)]" />
        <RailButton label="More controls" onClick={() => setControlsOpen(true)} disabled={!online}>
          <MoreHorizontal size={18} />
        </RailButton>
      </div>

      {controlsOpen ? (
        <Modal
          title="Device controls"
          description={`Quick actions for ${deviceId}`}
          onClose={() => {
            setControlsOpen(false);
            setRebootConfirm(false);
          }}
          footer={
            <Button variant="ghost" onClick={() => setControlsOpen(false)}>
              Close
            </Button>
          }
        >
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {controlAction("Wake", <Smartphone size={14} />, () => run("wake", () => wakeDevice(deviceId), "Device awake"))}
            {controlAction("Lock", <Lock size={14} />, () => run("lock", () => lockDevice(deviceId), "Device locked"))}
            {controlAction("Volume up", <Volume2 size={14} />, () => key("volume-up", "VOLUME_UP"))}
            {controlAction("Volume down", <VolumeX size={14} />, () => key("volume-down", "VOLUME_DOWN"))}
            {controlAction("Notifications", <Bell size={14} />, () => run("notifications", () => runShell(deviceId, "cmd statusbar expand-notifications")))}
            {controlAction("Rotate", <RotateCw size={14} />, () => run("rotate", () => runShell(deviceId, "settings put system accelerometer_rotation 0 && settings put system user_rotation 1")))}
            {controlAction("Record 10s", <Video size={14} />, record)}
            {controlAction("Reconnect", <RefreshCw size={14} />, () => run("reconnect", () => connectDevice(deviceId), "ADB reconnected"))}
            {controlAction(keepAwake ? "Allow sleep" : "Keep awake", keepAwake ? <Lock size={14} /> : <Unlock size={14} />, toggleAwake)}
          </div>

          <div className="mt-4 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
            <div className="mb-2 flex items-center justify-between text-xs text-[var(--color-muted)]">
              <span className="flex items-center gap-2"><Sun size={14} /> Brightness</span>
              <span className="tnum">{brightness}%</span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={brightness}
              onChange={(event) => setBrightnessValue(Number(event.target.value))}
              onMouseUp={() => run("brightness", () => setBrightness(deviceId, Math.round((brightness / 100) * 255)))}
              onTouchEnd={() => run("brightness", () => setBrightness(deviceId, Math.round((brightness / 100) * 255)))}
              className="w-full accent-[var(--color-accent)]"
            />
          </div>

          <div className="mt-4 flex justify-end">
            {rebootConfirm ? (
              <Button variant="danger" size="sm" onClick={() => run("reboot", () => rebootDevice(deviceId, ""), "Reboot sent")}>
                <Power size={14} /> Confirm reboot
              </Button>
            ) : (
              <Button variant="ghost" size="sm" onClick={() => setRebootConfirm(true)}>
                <Power size={14} /> Reboot device
              </Button>
            )}
          </div>
        </Modal>
      ) : null}

      {screenshot ? (
        <Modal
          title="Screenshot"
          description={screenshot.copied ? "Copied to your clipboard and saved to Fenox Captures. Ready to paste." : "Saved to Fenox Captures, but the browser blocked the clipboard. Allow clipboard access and click Copy again."}
          onClose={() => {
            URL.revokeObjectURL(screenshot.url);
            setScreenshot(null);
          }}
          footer={
            <>
              <Button variant="ghost" onClick={() => { URL.revokeObjectURL(screenshot.url); setScreenshot(null); }}>
                <X size={14} /> Close
              </Button>
              <Button variant="ghost" onClick={() => void copyScreenshot()} disabled={busy === "copy"}>
                {busy === "copy" ? <Loader2 size={14} className="animate-spin" /> : <Copy size={14} />}
                {screenshot.copied ? "Copy again" : "Copy to clipboard"}
              </Button>
              <Button onClick={() => downloadBlob(screenshot.blob, `${deviceId}-${Date.now()}.png`)}>
                <Download size={14} /> Download
              </Button>
            </>
          }
        >
          <img src={screenshot.url} alt={`${deviceId} screenshot`} className="max-h-[65vh] w-full rounded-[var(--radius-md)] border border-[var(--color-border)] object-contain" />
        </Modal>
      ) : null}
    </>
  );
}
