import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, AppWindow, ChevronLeft, FolderOpen, Gauge, Info, MonitorSmartphone, SlidersHorizontal, Smartphone } from "lucide-react";
import { useEffect } from "react";
import { Link, useParams } from "react-router-dom";

import { connectDevice, keys, listDevices } from "@/api/queries";
import { Badge, Button, Card, Spinner, StatusDot } from "@/components/ui";
import { Tabs } from "@/components/Tabs";
import { useActiveDevice } from "@/hooks/useActiveDevice";
import { AppsPanel } from "./device/AppsPanel";
import { ControlPanel } from "./device/ControlPanel";
import { DevToolsPanel } from "./device/DevToolsPanel";
import { FilesPanel } from "./device/FilesPanel";
import { OverviewPanel } from "./device/OverviewPanel";
import { PhonePanel } from "./device/PhonePanel";
import { ScreenInputPanel } from "./device/ScreenInputPanel";

export function DeviceDetailPage() {
  const { id = "" } = useParams();
  const deviceId = decodeURIComponent(id);
  const { setActiveDevice } = useActiveDevice();

  const queryClient = useQueryClient();
  const devices = useQuery({ queryKey: keys.devices, queryFn: listDevices });
  const device = devices.data?.devices.find((item) => item.id === deviceId);
  const connect = useMutation({
    mutationFn: () => connectDevice(deviceId),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: keys.devices }),
  });

  useEffect(() => {
    if (deviceId) setActiveDevice(deviceId);
  }, [deviceId, setActiveDevice]);

  if (devices.isLoading) {
    return <Spinner label="Loading device" />;
  }
  if (!device) {
    return (
      <div className="space-y-4">
        <Link to="/devices" className="text-xs text-[var(--color-muted)] hover:text-[var(--color-text)]">
          &larr; Devices
        </Link>
        <Card className="p-6 text-sm text-[var(--color-muted)]">This device is no longer registered.</Card>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="rounded-[var(--radius-lg)] border border-[var(--color-border)] bg-[var(--color-panel)] px-3 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            to="/devices"
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-[var(--color-muted)] transition-colors hover:bg-[var(--color-panel-hover)] hover:text-[var(--color-text)]"
            aria-label="All devices"
            title="All devices"
          >
            <ChevronLeft size={15} />
          </Link>
          <div className="grid h-8 w-8 shrink-0 place-items-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-panel-hover)] text-[var(--color-accent)]">
            <Smartphone size={17} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <StatusDot online={device.online} disabled={device.disabled} />
              <h1 className="truncate text-base font-semibold tracking-tight text-[var(--color-text)]">{device.id}</h1>
              {device.online ? <Badge tone="accent">Online</Badge> : <Badge tone="warn">Offline</Badge>}
              <span className="truncate text-[11px] text-[var(--color-muted)]">
                {device.model ?? "Android device"} · {device.type ?? "Unknown connection"}
              </span>
            </div>
            {device.serial ? <p className="mt-0.5 truncate font-mono text-[10px] text-[var(--color-subtle)]">{device.serial}</p> : null}
          </div>
          {!device.online && !device.disabled ? (
            <Button size="sm" variant="secondary" onClick={() => connect.mutate()} disabled={connect.isPending}>
              {connect.isPending ? "Connecting…" : "Connect"}
            </Button>
          ) : null}
        </div>
        {connect.error ? <p className="mt-2 text-xs text-[var(--color-danger)]">{(connect.error as Error).message}</p> : null}
      </div>

      <Tabs
        tabs={[
          { id: "overview", label: "Overview", icon: <Info size={16} />, render: () => <OverviewPanel device={device} /> },
          { id: "screen", label: "Remote control", icon: <MonitorSmartphone size={16} />, render: () => <ScreenInputPanel device={device} /> },
          { id: "apps", label: "Apps", icon: <AppWindow size={16} />, render: () => <AppsPanel device={device} /> },
          { id: "files", label: "Files", icon: <FolderOpen size={16} />, render: () => <FilesPanel device={device} /> },
          { id: "control", label: "Device controls", icon: <SlidersHorizontal size={16} />, render: () => <ControlPanel device={device} /> },
          { id: "devtools", label: "Diagnostics", icon: <Activity size={16} />, render: () => <DevToolsPanel device={device} /> },
          { id: "phone", label: "Phone data", icon: <Gauge size={16} />, render: () => <PhonePanel device={device} /> },
        ]}
      />
    </div>
  );
}
