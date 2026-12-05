import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Cable, ChevronRight, Globe, RefreshCw, Wifi } from "lucide-react";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";

import {
  connectDevice,
  connectWireless,
  discoverDevices,
  enableTcpip,
  getTools,
  keys,
  listDevices,
  pairDevice,
} from "@/api/queries";
import type { Device } from "@/api/types";
import { ConnectionPanel, PairingPrompt } from "@/components/ConnectionPanel";
import { Badge, Button, Card, ErrorText, Field, Input, Spinner, StatusDot } from "@/components/ui";
import { toast } from "@/lib/toast";

// Three cases, because they need different instructions and different
// controls: a cable, a shared network, or a phone that is somewhere else.
type Method = "usb" | "network" | "remote";

function Steps({ items }: { items: string[] }) {
  return (
    <ol className="list-decimal space-y-1.5 pl-5 text-sm text-[var(--color-muted)]">
      {items.map((item) => (
        <li key={item}>{item}</li>
      ))}
    </ol>
  );
}

export function ConnectPage() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const requested = params.get("method");
  const initialMethod: Method =
    requested === "usb" ? "usb" : requested === "network" || requested === "wifi" ? "network" : requested === "remote" || requested === "tailscale" ? "remote" : "network";
  const [method, setMethod] = useState<Method>(initialMethod);
  const [pair, setPair] = useState({ ip: "", port: "", code: "" });
  const [address, setAddress] = useState({ ip: "", port: "" });
  const [showAdvanced, setShowAdvanced] = useState(false);

  const devices = useQuery({ queryKey: keys.devices, queryFn: listDevices });
  const tools = useQuery({ queryKey: ["tools"], queryFn: getTools });

  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.devices });
  const scan = useMutation({
    mutationFn: () => discoverDevices(method === "usb" ? "usb" : "wireless"),
    onSuccess: refresh,
  });
  const connect = useMutation({ mutationFn: connectDevice, onSuccess: refresh });
  const tcpip = useMutation({
    mutationFn: (id: string) => enableTcpip(id),
    onSuccess: (result) => {
      toast.success("Wi-Fi ADB enabled", `Connect to the phone's IP on port ${result.port}.`);
      refresh();
    },
    onError: (error: Error) => toast.error("Could not enable Wi-Fi ADB", error.message),
  });
  const doPair = useMutation({
    mutationFn: () => pairDevice(pair.ip.trim(), pair.port.trim(), pair.code.trim()),
    onSuccess: () => {
      setPair({ ip: "", port: "", code: "" });
      scan.mutate();
    },
  });
  const doConnect = useMutation({
    mutationFn: () => connectWireless(address.ip.trim(), address.port.trim()),
    onSuccess: () => {
      setAddress({ ip: "", port: "" });
      refresh();
    },
  });

  const all = devices.data?.devices ?? [];
  const pending = devices.data?.pending ?? [];
  const unauthorized = pending.filter((item) => item.state === "unauthorized");
  const discoveredUnpaired = (scan.data?.pending ?? []).filter((item) => item.ip);
  const openDevice = (id: string) => navigate(`/devices/${encodeURIComponent(id)}`);

  /* Both wireless cases end in the same two forms — pair, then connect — so they
     share one definition rather than drifting apart as the page is edited. */
  const pairAndConnect = (
    <div className="space-y-4 rounded-[var(--radius-lg)] border border-[var(--color-border)] p-4">
      <div className="space-y-3">
        <p className="text-xs text-[var(--color-muted)]">
          <span className="font-medium text-[var(--color-text)]">Pair a new phone.</span> The pairing port and code are
          on the phone's “Pair device with pairing code” screen.
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Field label="Phone address">
            <Input
              value={pair.ip}
              onChange={(event) => setPair({ ...pair, ip: event.target.value })}
              placeholder="192.168.1.20"
            />
          </Field>
          <Field label="Pairing port">
            <Input
              value={pair.port}
              onChange={(event) => setPair({ ...pair, port: event.target.value })}
              placeholder="41234"
            />
          </Field>
          <Field label="Code">
            <Input
              value={pair.code}
              onChange={(event) => setPair({ ...pair, code: event.target.value })}
              placeholder="123456"
            />
          </Field>
        </div>
        <Button
          variant="secondary"
          onClick={() => doPair.mutate()}
          disabled={doPair.isPending || !pair.ip || !pair.port || !pair.code}
        >
          {doPair.isPending ? "Pairing…" : "Pair phone"}
        </Button>
        <ErrorText>{(doPair.error as Error | null)?.message}</ErrorText>
      </div>

      <div className="space-y-3 border-t border-[var(--color-border)] pt-4">
        <p className="text-xs text-[var(--color-muted)]">
          <span className="font-medium text-[var(--color-text)]">Already paired?</span> Connect using the IP and port on
          the main Wireless debugging screen — the connection port, not the pairing one.
        </p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <Field label="Phone address">
            <Input
              value={address.ip}
              onChange={(event) => setAddress({ ...address, ip: event.target.value })}
              placeholder="192.168.1.20"
            />
          </Field>
          <Field label="Connection port">
            <Input
              value={address.port}
              onChange={(event) => setAddress({ ...address, port: event.target.value })}
              placeholder="37001"
            />
          </Field>
        </div>
        <Button
          variant="secondary"
          onClick={() => doConnect.mutate()}
          disabled={doConnect.isPending || !address.ip || !address.port}
        >
          {doConnect.isPending ? "Connecting…" : "Connect"}
        </Button>
        <ErrorText>{(doConnect.error as Error | null)?.message}</ErrorText>
      </div>
    </div>
  );

  const diagnostic = (() => {
    if (!tools.data) return null;
    if (!tools.data.adb.client && !tools.data.adb.server) return "adb was not found on this machine.";
    if (tools.data.os === "wsl" && !tools.data.adb.server) {
      return "Windows adb was not found; USB devices need Android Platform Tools installed on Windows.";
    }
    return null;
  })();
  const rows = all.length + unauthorized.length + discoveredUnpaired.length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-semibold tracking-tight">Connect a device</h1>
        <p className="mt-1 text-sm text-[var(--color-muted)]">
          Connect an Android phone over wireless or USB debugging. Fenox finds it and keeps it up to date.
        </p>
      </div>

      {/* Ahead of the instructions: a phone that is plugged in but unreachable
          looks exactly like no phone, so the reason has to come first. */}
      <ConnectionPanel />
      <PairingPrompt />

      <Card className="space-y-5 p-4">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(
            [
              {
                id: "usb" as const,
                icon: <Cable size={18} />,
                label: "USB debugging",
                hint: "A cable into the machine running Fenox",
              },
              {
                id: "network" as const,
                icon: <Wifi size={18} />,
                label: "Wi-Fi debugging",
                hint: "Phone and this machine on one Wi-Fi",
              },
              {
                id: "remote" as const,
                icon: <Globe size={18} />,
                label: "Tailscale",
                hint: "A phone that is not on this Wi-Fi",
              },
            ] as const
          ).map((option) => (
            <button
              key={option.id}
              onClick={() => setMethod(option.id)}
              className={`flex cursor-pointer items-start gap-3 rounded-[var(--radius-lg)] border p-3 text-left text-sm transition-colors ${
                method === option.id
                  ? "border-[var(--color-accent)] bg-[var(--color-accent-soft)] text-[var(--color-text)]"
                  : "border-[var(--color-border)] text-[var(--color-muted)] hover:border-[var(--color-border-strong)] hover:text-[var(--color-text)]"
              }`}
            >
              <span className="mt-0.5 shrink-0">{option.icon}</span>
              <span className="min-w-0">
                <span className="block font-medium">{option.label}</span>
                <span className="block text-xs text-[var(--color-muted)]">{option.hint}</span>
              </span>
            </button>
          ))}
        </div>

        {method === "usb" ? (
          <div className="space-y-4">
            <Steps
              items={[
                "On the phone: Settings → About phone → tap Build number seven times to unlock Developer options.",
                "In Developer options, turn on USB debugging.",
                "Plug the phone into this computer and accept the “Allow USB debugging?” prompt.",
              ]}
            />
            <Button onClick={() => scan.mutate()} disabled={scan.isPending}>
              {scan.isPending ? "Scanning…" : "Scan for USB devices"}
            </Button>
          </div>
        ) : null}

        {method === "network" ? (
          <div className="space-y-4">
            <Steps
              items={[
                "Open Developer options. If Wireless debugging is available, turn it on; otherwise use USB once and click Enable Wi-Fi ADB beside the phone below.",
                "Keep the phone on the same Wi-Fi as this computer.",
                "Android 11+ can pair with a code. Android 10 TCP ADB usually uses port 5555.",
              ]}
            />
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => scan.mutate()} disabled={scan.isPending}>
                {scan.isPending ? "Searching…" : "Find phones on network"}
              </Button>
              <Button variant="ghost" onClick={() => setShowAdvanced((open) => !open)}>
                {showAdvanced ? "Hide pairing" : "Pair a phone"}
              </Button>
            </div>
            {showAdvanced ? pairAndConnect : null}
          </div>
        ) : null}

        {method === "remote" ? (
          <div className="space-y-4">
            <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 text-xs text-[var(--color-muted)]">
              <p className="font-medium text-[var(--color-text)]">The phone has to be able to reach this machine.</p>
              <p className="mt-1">
                Tailscale gives the phone a stable address across networks, but ADB still has to listen on that
                interface. Android 11+ Wireless debugging is the most reliable option. Android 10 phones without it
                may need a local proxy; automatic discovery does not cross networks, so use the manual address form.
              </p>
            </div>
            <Steps
              items={[
                "Install Tailscale on the phone and this machine, and keep both connected.",
                "Use the phone's Tailscale IP (100.x.x.x) and the ADB port in the manual form.",
                "Android 11+: enter the pairing port and six-digit code from Wireless debugging.",
                "Android 10: use Wi-Fi ADB enabled from USB first; if Tailscale cannot reach it, stay on the same Wi-Fi.",
              ]}
            />
            {pairAndConnect}
          </div>
        ) : null}
      </Card>

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between border-b border-[var(--color-border)] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--color-text)]">Devices</h2>
            <p className="text-xs text-[var(--color-muted)]">Everything Fenox can see right now.</p>
          </div>
          <button
            className="cursor-pointer text-[var(--color-muted)] hover:text-[var(--color-text)]"
            onClick={() => scan.mutate()}
            disabled={scan.isPending}
            aria-label="Scan again"
          >
            <RefreshCw size={16} className={scan.isPending ? "animate-spin" : ""} />
          </button>
        </div>

        {devices.isLoading ? (
          <div className="p-6">
            <Spinner label="Checking devices" />
          </div>
        ) : rows === 0 ? (
          <p className="p-6 text-sm text-[var(--color-muted)]">
            Nothing yet. Follow the steps above; a phone that appears later shows up here on its own.
          </p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-[var(--color-muted)]">
              <tr className="border-b border-[var(--color-border)]">
                <th className="px-4 py-2 font-medium">Status</th>
                <th className="px-4 py-2 font-medium">Device</th>
                <th className="hidden px-4 py-2 font-medium sm:table-cell">Transport</th>
                <th className="hidden px-4 py-2 font-medium md:table-cell">Details</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {all.map((device: Device) => (
                <tr
                  key={device.id}
                  className="cursor-pointer transition hover:bg-[var(--color-panel-hover)]"
                  onClick={() => openDevice(device.id)}
                >
                  <td className="px-4 py-3">
                    <StatusDot online={device.online} disabled={device.disabled} />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className="text-[var(--color-text)]">{device.id}</span>
                      {device.disabled ? <Badge tone="warn">disabled</Badge> : device.online ? <Badge tone="accent">online</Badge> : <Badge tone="warn">offline</Badge>}
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 text-[var(--color-muted)] sm:table-cell">
                    {device.type === "wireless" ? "wireless" : device.type === "usb" ? "usb" : device.type ?? "—"}
                  </td>
                  <td className="hidden px-4 py-3 text-[var(--color-muted)] md:table-cell">
                    {device.model ?? "Android device"}
                    {device.serial ? ` · ${device.serial}` : ""}
                    {device.ip ? ` · ${device.ip}${device.port ? `:${device.port}` : ""}` : ""}
                  </td>
                  <td className="px-4 py-3 text-right" onClick={(event) => event.stopPropagation()}>
                    <div className="flex items-center justify-end gap-2">
                      {device.online && device.type === "usb" ? (
                        <Button variant="ghost" onClick={() => tcpip.mutate(device.id)} disabled={tcpip.isPending}>
                          {tcpip.isPending ? "Enabling…" : "Enable Wi-Fi"}
                        </Button>
                      ) : null}
                      {!device.online && !device.disabled ? (
                        <Button variant="ghost" onClick={() => connect.mutate(device.id)} disabled={connect.isPending}>
                          Connect
                        </Button>
                      ) : (
                        <Link
                          to={`/devices/${encodeURIComponent(device.id)}`}
                          className="inline-flex items-center gap-1 text-xs text-[var(--color-accent)] hover:underline"
                        >
                          Open <ChevronRight size={13} />
                        </Link>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {unauthorized.map((item) => (
                <tr key={item.id}>
                  <td className="px-4 py-3">
                    <span className="inline-block h-2 w-2 rounded-full bg-amber-400" />
                  </td>
                  <td className="px-4 py-3 text-[var(--color-text)]">{item.id}</td>
                  <td className="hidden px-4 py-3 text-[var(--color-muted)] sm:table-cell">usb</td>
                  <td className="px-4 py-3 text-[var(--color-warning)]" colSpan={2}>
                    Waiting — accept the “Allow USB debugging?” prompt on the phone.
                  </td>
                </tr>
              ))}

              {discoveredUnpaired.map((item) => (
                <tr key={item.ip}>
                  <td className="px-4 py-3">
                    <span className="inline-block h-2 w-2 rounded-full bg-amber-400" />
                  </td>
                  <td className="px-4 py-3 text-[var(--color-text)]">{item.ip}</td>
                  <td className="hidden px-4 py-3 text-[var(--color-muted)] sm:table-cell">wireless</td>
                  <td className="px-4 py-3 text-[var(--color-warning)]" colSpan={2}>
                    Found, but not paired — use Manual options above.
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>

      {diagnostic ? (
        <Card className="border-[var(--color-warning)]/40 p-3 text-sm text-[var(--color-warning)]">{diagnostic}</Card>
      ) : null}

      <Card className="p-4 text-xs text-[var(--color-muted)]">
        Devices are detected continuously, so a phone that appears later shows up on its own. Manage the ones you already have
        on the <Link to="/devices" className="text-[var(--color-accent)] hover:underline">Devices</Link> page.
      </Card>
    </div>
  );
}
