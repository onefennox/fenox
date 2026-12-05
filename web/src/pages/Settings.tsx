import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { LucideIcon } from "lucide-react";
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  EyeOff,
  FolderKanban,
  Globe2,
  HardDrive,
  KeyRound,
  Laptop,
  Network,
  RefreshCw,
  RotateCcw,
  Save,
  Server,
  ShieldCheck,
  Terminal,
  Wrench,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import { getSettings, getSystem, getTools, keys, rotateToken, updateSettings } from "@/api/queries";
import type { Settings as SettingsData } from "@/api/types";
import { PathField } from "@/components/FolderPicker";
import {
  Badge,
  Button,
  Card,
  ErrorText,
  Field,
  Input,
  Modal,
  Skeleton,
  SkeletonRows,
} from "@/components/ui";
import { cn } from "@/lib/format";
import { toast } from "@/lib/toast";

interface SettingsForm {
  reach: string;
  port: string;
  remote_domain: string;
  flutter_path: string;
  adb_path: string;
  projects_dir: string;
}

const EMPTY_FORM: SettingsForm = {
  reach: "local",
  port: "8787",
  remote_domain: "",
  flutter_path: "",
  adb_path: "",
  projects_dir: "",
};

const REACH_META: Record<string, { icon: LucideIcon; description: string }> = {
  local: {
    icon: Laptop,
    description: "Only this computer can open Fenox. The safest default.",
  },
  lan: {
    icon: Network,
    description: "Other computers and phones on this network can reach Fenox. Owner login still applies.",
  },
  remote: {
    icon: Globe2,
    description: "Keep Fenox on localhost and expose it through a tunnel or reverse proxy with TLS.",
  },
};

function toForm(data: SettingsData): SettingsForm {
  return {
    reach: data.reach,
    port: String(data.port),
    remote_domain: data.remote_domain,
    flutter_path: data.flutter_path,
    adb_path: data.adb_path,
    projects_dir: data.projects_dir,
  };
}

function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title={`Copy ${label}`}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          toast.success(`${label} copied`);
          setTimeout(() => setCopied(false), 1500);
        } catch {
          toast.error("Could not copy", "Allow clipboard access for this site.");
        }
      }}
      className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-1 text-[10px] text-[var(--color-subtle)] transition-colors hover:bg-[var(--color-panel-hover)] hover:text-[var(--color-text)]"
    >
      {copied ? <Check size={11} /> : <Copy size={11} />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function DetectedTool({ label, value, ok }: { label: string; value: string | null; ok?: boolean }) {
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
      <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", ok === false || !value ? "bg-[var(--color-warning)]" : "bg-[var(--color-success)]")} />
      <div className="min-w-0 flex-1">
        <p className="text-[10px] font-medium tracking-wide text-[var(--color-subtle)] uppercase">{label}</p>
        <p className="truncate font-mono text-[11px] text-[var(--color-text)]" title={value ?? undefined}>{value ?? "not found"}</p>
      </div>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-[var(--color-border)] py-1.5 text-xs last:border-0">
      <span className="text-[var(--color-muted)]">{label}</span>
      <span className="min-w-0 truncate text-right text-[var(--color-text)]" title={value}>{value}</span>
    </div>
  );
}

export function SettingsPage() {
  const queryClient = useQueryClient();
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: getSettings,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const tools = useQuery({ queryKey: ["tools"], queryFn: getTools });
  const system = useQuery({ queryKey: keys.system, queryFn: getSystem });
  const [form, setForm] = useState<SettingsForm>(EMPTY_FORM);
  const [token, setToken] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [rotateOpen, setRotateOpen] = useState(false);

  useEffect(() => {
    if (settings.data) {
      setForm(toForm(settings.data));
      setToken(settings.data.token);
    }
  }, [settings.data]);

  const savedForm = settings.data ? toForm(settings.data) : EMPTY_FORM;
  const dirty = (Object.keys(form) as Array<keyof SettingsForm>).some((key) => form[key] !== savedForm[key]);
  const port = Number(form.port);
  const portValid = Number.isInteger(port) && port >= 1 && port <= 65535;
  const addressDirty = settings.data ? form.reach !== settings.data.reach || port !== settings.data.port : false;

  const save = useMutation({
    mutationFn: () =>
      updateSettings({
        reach: form.reach,
        port,
        remote_domain: form.remote_domain.trim(),
        flutter_path: form.flutter_path.trim(),
        adb_path: form.adb_path.trim(),
        projects_dir: form.projects_dir.trim(),
      }),
    onSuccess: (data) => {
      setForm(toForm(data));
      setToken(data.token);
      queryClient.invalidateQueries({ queryKey: ["settings"] });
      queryClient.invalidateQueries({ queryKey: ["tools"] });
      queryClient.invalidateQueries({ queryKey: keys.system });
      toast.success("Settings saved", data.restart_required ? "Restart Fenox to apply the new address." : "Changes are active.");
    },
    onError: (error: Error) => toast.error("Could not save settings", error.message),
  });

  const rotate = useMutation({
    mutationFn: rotateToken,
    onSuccess: (data) => {
      setToken(data.token);
      setShowToken(true);
      setRotateOpen(false);
      toast.success("Access token rotated", "Update any scripts or CLI commands that use the old token.");
    },
    onError: (error: Error) => toast.error("Could not rotate token", error.message),
  });

  if (settings.isLoading) {
    return (
      <Card className="space-y-3 p-4">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-9 w-2/3" />
      </Card>
    );
  }
  if (settings.error || !settings.data) {
    return <ErrorText>{(settings.error as Error | null)?.message ?? "Settings unavailable."}</ErrorText>;
  }

  const current = settings.data;
  const selectedReach = REACH_META[form.reach] ?? REACH_META.local;
  const SelectedReachIcon = selectedReach.icon;
  const maskedToken = token ? "•".repeat(Math.min(64, Math.max(28, token.length))) : "(no token)";

  const reset = () => {
    setForm(savedForm);
    setShowToken(false);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Settings</h1>
          <p className="mt-0.5 text-sm text-[var(--color-muted)]">
            Access, tool paths, project locations, and the token used by scripts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/system"><Button variant="ghost" size="sm"><Wrench size={13} /> Diagnostics</Button></Link>
          {dirty ? <Button variant="ghost" size="sm" onClick={reset}><RotateCcw size={13} /> Discard</Button> : null}
          <Button
            size="sm"
            onClick={() => save.mutate()}
            disabled={!dirty || !portValid || save.isPending}
            title={!portValid ? "Port must be between 1 and 65535" : undefined}
          >
            <Save size={13} />
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </div>

      {current.restart_required ? (
        <Card className="flex flex-wrap items-center gap-3 border-[var(--color-warning)]/40 p-3">
          <AlertTriangle size={16} className="shrink-0 text-[var(--color-warning)]" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-[var(--color-warning)]">Restart Fenox to apply the saved address change</p>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">The current server is still using its previous reach or port.</p>
          </div>
          <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-2.5 py-1.5">
            <code className="text-[10px] text-[var(--color-text)]">systemctl --user restart fenox</code>
            <CopyValue value="systemctl --user restart fenox" label="restart command" />
          </div>
        </Card>
      ) : null}

      <Card className="p-4">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck size={15} className="text-[var(--color-accent)]" /> Reach & access</h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">Choose who can open Fenox. The owner login stays in front of every reach level.</p>
          </div>
          <Badge tone={form.reach === "local" ? "default" : "accent"}>{form.reach === "local" ? "most private" : form.reach === "lan" ? "local network" : "via proxy"}</Badge>
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          {current.reach_levels.map((level) => {
            const meta = REACH_META[level.id] ?? REACH_META.local;
            const Icon = meta.icon;
            const active = form.reach === level.id;
            return (
              <button
                key={level.id}
                type="button"
                onClick={() => setForm((value) => ({ ...value, reach: level.id }))}
                className={cn(
                  "cursor-pointer rounded-[var(--radius-md)] border p-3 text-left transition-colors",
                  active
                    ? "border-[var(--color-accent)]/60 bg-[var(--color-accent-soft)]"
                    : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-panel-hover)]",
                )}
              >
                <span className="flex items-center justify-between gap-2">
                  <Icon size={16} className={active ? "text-[var(--color-accent)]" : "text-[var(--color-muted)]"} />
                  {active ? <Check size={13} className="text-[var(--color-accent)]" /> : null}
                </span>
                <span className="mt-2 block text-xs font-medium text-[var(--color-text)]">{level.label}</span>
                <span className="mt-1 block text-[10px] leading-tight text-[var(--color-subtle)]">{meta.description}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Port" hint="1–65535. Restart Fenox after changing it." error={!portValid ? "Enter a valid port." : undefined}>
            <Input value={form.port} onChange={(event) => setForm({ ...form, port: event.target.value })} inputMode="numeric" />
          </Field>
          <Field label="Remote domain" hint="Used for tunnel or reverse-proxy notes; TLS stays in front of Fenox.">
            <Input value={form.remote_domain} onChange={(event) => setForm({ ...form, remote_domain: event.target.value })} placeholder="fenox.example.com" />
          </Field>
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
          <SelectedReachIcon size={14} className="mt-0.5 shrink-0 text-[var(--color-muted)]" />
          <div>
            <p className="text-xs text-[var(--color-text)]">{selectedReach.description}</p>
            {form.reach === current.reach && current.notes.length ? (
              <ul className="mt-1.5 space-y-0.5 text-[10px] text-[var(--color-subtle)]">
                {current.notes.map((note) => <li key={note}>· {note}</li>)}
              </ul>
            ) : null}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(280px,0.75fr)]">
        <Card className="p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold"><Network size={15} className="text-[var(--color-accent)]" /> Access addresses</h2>
              <p className="mt-0.5 text-xs text-[var(--color-muted)]">The URLs the current server is actually serving.</p>
            </div>
            <Badge tone={current.restart_required || addressDirty ? "warn" : "success"}>
              {current.restart_required || addressDirty ? "restart pending" : "current"}
            </Badge>
          </div>
          <div className="space-y-2">
            {current.urls.map((url) => (
              <div key={url} className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
                <a href={url} target="_blank" rel="noreferrer" className="inline-flex min-w-0 flex-1 items-center gap-1.5 font-mono text-xs text-[var(--color-text)] hover:text-[var(--color-accent)]">
                  <span className="truncate">{url}</span>
                  <ArrowUpRight size={11} className="shrink-0" />
                </a>
                <CopyValue value={url} label="address" />
              </div>
            ))}
          </div>
          <p className="mt-2 text-[10px] text-[var(--color-subtle)]">
            {addressDirty ? "Save the new reach or port, then restart Fenox to update these addresses." : "These addresses change only after the server restarts with a new reach or port."}
          </p>
        </Card>

        <Card className="p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><Server size={15} className="text-[var(--color-accent)]" /> Runtime</h2>
          <p className="mt-0.5 mb-2 text-xs text-[var(--color-muted)]">What this Fenox instance is running on.</p>
          <InfoRow label="Version" value={system.data ? `v${system.data.version}` : "—"} />
          <InfoRow label="Python" value={system.data?.python ?? "—"} />
          <InfoRow label="Platform" value={system.data?.platform.wsl ? "WSL" : system.data?.platform.macos ? "macOS" : system.data?.platform.linux ? "Linux" : "—"} />
          <InfoRow label="Reach" value={system.data?.reach ?? current.reach} />
          <div className="mt-3 flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
            <HardDrive size={14} className="shrink-0 text-[var(--color-subtle)]" />
            <div className="min-w-0 flex-1">
              <p className="text-[10px] font-medium tracking-wide text-[var(--color-subtle)] uppercase">Data directory</p>
              <p className="truncate font-mono text-[11px] text-[var(--color-text)]" title={system.data?.data_dir}>{system.data?.data_dir ?? "—"}</p>
            </div>
            {system.data?.data_dir ? <CopyValue value={system.data.data_dir} label="data directory" /> : null}
          </div>
        </Card>
      </div>

      <Card className="p-4">
        <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Terminal size={15} className="text-[var(--color-accent)]" /> Toolchain</h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">Detected binaries, plus optional overrides when auto-detection picks the wrong one.</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => queryClient.invalidateQueries({ queryKey: ["tools"] })} disabled={tools.isFetching}>
            <RefreshCw size={13} className={tools.isFetching ? "animate-spin" : ""} /> Re-detect
          </Button>
        </div>

        {tools.isLoading ? (
          <SkeletonRows rows={3} />
        ) : tools.data ? (
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <DetectedTool label="adb client" value={tools.data.adb.client} />
            <DetectedTool label="adb server" value={tools.data.adb.server} />
            <DetectedTool label="Flutter SDK" value={tools.data.flutter.path} />
            <DetectedTool label="scrcpy" value={tools.data.scrcpy.binary ? `${tools.data.scrcpy.binary}${tools.data.scrcpy.version ? ` (${tools.data.scrcpy.version})` : ""}` : null} />
          </div>
        ) : null}

        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <PathField
            label="Flutter path override"
            value={form.flutter_path}
            onChange={(flutter_path) => setForm({ ...form, flutter_path })}
            placeholder={tools.data?.flutter.path ?? "/home/you/flutter"}
            browseTitle="Choose the Flutter SDK folder"
          />
          <Field label="adb path override">
            <Input
              value={form.adb_path}
              onChange={(event) => setForm({ ...form, adb_path: event.target.value })}
              placeholder={tools.data?.adb.client ?? "/usr/bin/adb"}
            />
          </Field>
        </div>
        <p className="mt-2 text-[10px] text-[var(--color-subtle)]">
          Leave a path blank to detect it automatically. The Flutter path may be the SDK directory or the binary itself.
        </p>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.8fr)]">
        <Card className="p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold"><FolderKanban size={15} className="text-[var(--color-accent)]" /> Projects</h2>
              <p className="mt-0.5 text-xs text-[var(--color-muted)]">The folder Fenox scans when you add projects.</p>
            </div>
            <Link to="/projects" className="inline-flex items-center gap-1 text-xs text-[var(--color-accent)] hover:underline">
              Open projects <ArrowUpRight size={11} />
            </Link>
          </div>
          <PathField
            label="Projects folder"
            value={form.projects_dir}
            onChange={(projects_dir) => setForm({ ...form, projects_dir })}
            placeholder="~/Projects"
            browseTitle="Choose the projects folder"
          />
          <p className="mt-2 text-[10px] text-[var(--color-subtle)]">
            Leave blank to use your home directory. Fenox only scans the folders you explicitly open or register.
          </p>
        </Card>

        <Card className="p-4">
          <div className="mb-3 flex items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-sm font-semibold"><KeyRound size={15} className="text-[var(--color-accent)]" /> Access token</h2>
              <p className="mt-0.5 text-xs text-[var(--color-muted)]">For scripts and the CLI, sent as <code>Authorization: Bearer …</code>.</p>
            </div>
            <Badge tone={token ? "success" : "warn"}>{token ? "active" : "none"}</Badge>
          </div>
          <div className="flex items-center gap-2 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
            <code className="min-w-0 flex-1 truncate text-[11px] text-[var(--color-muted)]">{showToken ? token ?? "(no token)" : maskedToken}</code>
            <Button variant="ghost" size="icon" title={showToken ? "Hide token" : "Show token"} onClick={() => setShowToken((value) => !value)} disabled={!token}>
              {showToken ? <EyeOff size={13} /> : <Eye size={13} />}
            </Button>
            {token ? <CopyValue value={token} label="access token" /> : null}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => setRotateOpen(true)} disabled={rotate.isPending}>
              <RefreshCw size={13} /> Rotate token
            </Button>
            <span className="text-[10px] text-[var(--color-subtle)]">The owner session cookie is separate.</span>
          </div>
        </Card>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-[var(--color-border)] pt-3">
        {dirty ? <span className="mr-auto text-xs text-[var(--color-warning)]">Unsaved changes</span> : null}
        {dirty ? <Button variant="ghost" size="sm" onClick={reset}><RotateCcw size={13} /> Discard</Button> : null}
        <Button size="sm" onClick={() => save.mutate()} disabled={!dirty || !portValid || save.isPending}>
          <Save size={13} /> {save.isPending ? "Saving…" : "Save changes"}
        </Button>
      </div>
      <ErrorText>{(save.error as Error | null)?.message}</ErrorText>

      {rotateOpen ? (
        <Modal
          title="Rotate the access token?"
          description="Existing scripts and CLI commands will stop working immediately."
          onClose={() => setRotateOpen(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRotateOpen(false)}>Cancel</Button>
              <Button variant="danger" onClick={() => rotate.mutate()} disabled={rotate.isPending}>
                <RefreshCw size={13} className={rotate.isPending ? "animate-spin" : ""} /> {rotate.isPending ? "Rotating…" : "Rotate token"}
              </Button>
            </>
          }
        >
          <p className="text-sm text-[var(--color-muted)]">
            Fenox will generate a new token and reveal it here. Update any scripts that send the old token before you rely on them again.
          </p>
        </Modal>
      ) : null}
    </div>
  );
}
