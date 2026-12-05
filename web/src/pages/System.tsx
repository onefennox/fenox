import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  Box,
  Check,
  CheckCircle2,
  Copy,
  Film,
  GitBranch,
  Monitor,
  Network,
  Package,
  QrCode,
  RefreshCw,
  ScanLine,
  Server,
  Smartphone,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { getDoctor, getSystem, getTools, installTool, keys } from "@/api/queries";
import type { ToolCheck } from "@/api/types";
import { ConnectionPanel } from "@/components/ConnectionPanel";
import {
  Badge,
  Button,
  Card,
  ErrorText,
  SegmentedControl,
  SkeletonRows,
} from "@/components/ui";
import { cn } from "@/lib/format";
import { toast } from "@/lib/toast";

const TOOL_ICONS = {
  adb: Smartphone,
  scrcpy: Monitor,
  flutter: Package,
  ffmpeg: Film,
  git: GitBranch,
  node: Box,
  qrencode: QrCode,
  zbarimg: ScanLine,
  tmux: Terminal,
} as const;

function CopyCommand({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-2 flex items-start gap-2">
      <pre className="scroll-thin min-w-0 flex-1 overflow-x-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 font-mono text-xs text-[var(--color-text)]">
        {command}
      </pre>
      <Button
        variant="ghost"
        size="icon"
        title="Copy"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(command);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            // Clipboard access can be refused; the command stays visible.
          }
        }}
      >
        {copied ? <Check size={14} /> : <Copy size={14} />}
      </Button>
    </div>
  );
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

function Metric({
  icon,
  label,
  value,
  detail,
  tone = "default",
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail?: string;
  tone?: "default" | "success" | "warn" | "danger";
}) {
  const tones = {
    default: "text-[var(--color-accent)]",
    success: "text-[var(--color-success)]",
    warn: "text-[var(--color-warning)]",
    danger: "text-[var(--color-danger)]",
  };
  return (
    <Card className="flex items-center gap-3 p-3">
      <div className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]", tones[tone])}>
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-[10px] font-medium tracking-wide text-[var(--color-subtle)] uppercase">{label}</p>
        <p className="mt-0.5 truncate text-sm font-semibold text-[var(--color-text)]">{value}</p>
        {detail ? <p className="truncate text-[10px] text-[var(--color-subtle)]">{detail}</p> : null}
      </div>
    </Card>
  );
}

function Fact({ label, value, title, copy }: { label: string; value: string; title?: string; copy?: boolean }) {
  return (
    <div className="min-w-0 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
      <p className="text-[10px] font-medium tracking-wide text-[var(--color-subtle)] uppercase">{label}</p>
      <div className="mt-1 flex min-w-0 items-center gap-1">
        <p className="min-w-0 flex-1 truncate text-xs text-[var(--color-text)]" title={title ?? value}>{value}</p>
        {copy ? <CopyValue value={value} label={label} /> : null}
      </div>
    </div>
  );
}

function ToolRow({ tool, onInstall, busy }: { tool: ToolCheck; onInstall: () => void; busy: boolean }) {
  const Icon = TOOL_ICONS[tool.name as keyof typeof TOOL_ICONS] ?? Wrench;
  const missingRequired = !tool.present && tool.required;
  return (
    <div
      className={cn(
        "flex items-center gap-3 px-3 py-2.5 text-sm transition-colors hover:bg-[var(--color-panel-hover)]",
        missingRequired && "bg-[var(--color-danger)]/[0.035]",
      )}
    >
      <div
        className={cn(
          "flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--radius-md)] border bg-[var(--color-surface)]",
          missingRequired ? "border-[var(--color-danger)]/30 text-[var(--color-danger)]" : "border-[var(--color-border)] text-[var(--color-muted)]",
        )}
      >
        <Icon size={15} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{tool.name}</span>
          {tool.required ? <Badge tone="accent">required</Badge> : <Badge>optional</Badge>}
          <Badge tone={tool.present ? "success" : missingRequired ? "danger" : "default"}>
            {tool.present ? "ready" : "missing"}
          </Badge>
        </div>
        <p className="mt-0.5 truncate text-xs text-[var(--color-muted)]" title={tool.present ? tool.path : tool.purpose}>
          {tool.present ? tool.version || tool.path || "Detected" : tool.purpose}
        </p>
      </div>
      {!tool.present ? (
        tool.manual ? (
          <a
            className="shrink-0 text-xs text-[var(--color-accent)] hover:underline"
            href={tool.manual}
            target="_blank"
            rel="noreferrer"
          >
            Install guide
          </a>
        ) : tool.installable === false ? (
          <Badge>manual setup</Badge>
        ) : (
          <Button size="sm" variant="secondary" onClick={onInstall} disabled={busy}>
            Install
          </Button>
        )
      ) : null}
    </div>
  );
}

function ToolGroup({
  title,
  tools,
  install,
  installPending,
  source,
}: {
  title: string;
  tools: ToolCheck[];
  install: (name: string) => void;
  installPending: boolean;
  source: ToolCheck[];
}) {
  if (!tools.length) return null;
  const ready = source.filter((tool) => tool.present).length;
  return (
    <div>
      <div className="flex items-center justify-between border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1.5">
        <span className="text-[10px] font-semibold tracking-wider text-[var(--color-subtle)] uppercase">{title}</span>
        <span className="tnum text-[10px] text-[var(--color-subtle)]">{ready}/{source.length} ready</span>
      </div>
      <div className="divide-y divide-[var(--color-border)]">
        {tools.map((tool) => (
          <ToolRow key={tool.name} tool={tool} onInstall={() => install(tool.name)} busy={installPending} />
        ))}
      </div>
    </div>
  );
}

export function SystemPage() {
  const queryClient = useQueryClient();
  const doctor = useQuery({ queryKey: ["doctor"], queryFn: getDoctor, staleTime: 30000, refetchOnWindowFocus: false });
  const system = useQuery({ queryKey: keys.system, queryFn: getSystem });
  const tools = useQuery({ queryKey: ["tools"], queryFn: getTools, staleTime: 30000, refetchOnWindowFocus: false });
  const [command, setCommand] = useState<{ tool: string; command: string; note?: string } | null>(null);
  const [filter, setFilter] = useState<"all" | "missing">("all");

  const install = useMutation({
    mutationFn: installTool,
    onSuccess: (result, tool) => {
      if (result.manual) {
        toast.info("Manual installation required", result.note || `Follow the install guide for ${tool}.`);
        return;
      }
      if (result.requires_sudo && result.command) {
        setCommand({ tool, command: result.command, note: result.note });
        return;
      }
      setCommand(null);
      queryClient.invalidateQueries({ queryKey: ["doctor"] });
      queryClient.invalidateQueries({ queryKey: ["tools"] });
      if (result.ok) {
        toast.success(`${tool} installed`);
      } else {
        toast.error(`Could not install ${tool}`, result.note || "See the installer output below.");
      }
    },
    onError: (error: Error, tool) => setCommand({ tool, command: error.message }),
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ["doctor"] });
    queryClient.invalidateQueries({ queryKey: ["tools"] });
    queryClient.invalidateQueries({ queryKey: keys.system });
    queryClient.invalidateQueries({ queryKey: keys.connection });
  };

  const report = doctor.data;
  const missingRequired = report?.required_missing ?? report?.tools.filter((tool) => tool.required && !tool.present).map((tool) => tool.name) ?? [];
  const findings = report?.findings ?? [];
  const errors = findings.filter((finding) => finding.severity === "error").length;
  const connected = report?.connected?.length ?? 0;
  const requiredTools = report?.tools.filter((tool) => tool.required) ?? [];
  const requiredReady = requiredTools.filter((tool) => tool.present).length;
  const optionalMissing = report?.tools.filter((tool) => !tool.required && !tool.present).length ?? 0;
  const filteredTools = useMemo(() => {
    const rows = report?.tools ?? [];
    return filter === "missing" ? rows.filter((tool) => !tool.present) : rows;
  }, [filter, report]);
  const required = filteredTools.filter((tool) => tool.required);
  const optional = filteredTools.filter((tool) => !tool.required);

  const overall = errors || missingRequired.length
    ? { label: "Action needed", tone: "danger" as const, icon: <XCircle size={16} /> }
    : findings.some((finding) => finding.severity === "warn") || optionalMissing
      ? { label: "Attention", tone: "warn" as const, icon: <AlertTriangle size={16} /> }
      : { label: "Healthy", tone: "success" as const, icon: <CheckCircle2 size={16} /> };

  const copyReport = async () => {
    if (!report) return;
    const lines = [
      "Fenox diagnostics",
      `Version: ${system.data?.version ?? report.adb.version ?? "unknown"}`,
      `Platform: ${report.platform.wsl ? "WSL" : report.platform.macos ? "macOS" : report.platform.linux ? "Linux" : "unknown"}`,
      `Overall: ${overall.label}`,
      `Connected devices: ${connected}`,
      `adb configured port: ${report.adb.server_port}`,
      `adb active port: ${report.adb.active_port ?? "unknown"}`,
      "",
      "Notes:",
      ...report.notes.map((note) => `- [${note.tone}] ${note.text}`),
      "",
      "Tools:",
      ...report.tools.map((tool) => `- ${tool.name}: ${tool.present ? tool.version || tool.path || "ready" : "missing"}${tool.required ? " (required)" : ""}`),
      "",
      "Connection findings:",
      ...(findings.length ? findings.map((finding) => `- [${finding.severity}] ${finding.title}: ${finding.detail}`) : ["- none"]),
    ];
    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      toast.success("Diagnostics report copied");
    } catch {
      toast.error("Could not copy report", "Allow clipboard access for this site.");
    }
  };

  if (doctor.error || (!doctor.isLoading && !doctor.data)) {
    return <ErrorText>{(doctor.error as Error | null)?.message ?? "Doctor unavailable."}</ErrorText>;
  }
  if (doctor.isLoading || !report) {
    return <Card className="p-4"><SkeletonRows rows={8} /></Card>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Diagnostics</h1>
          <p className="mt-0.5 text-sm text-[var(--color-muted)]">
            System health, device connections, and the exact tools Fenox uses on this machine.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Link to="/settings">
            <Button variant="ghost" size="sm"><Wrench size={13} /> Settings</Button>
          </Link>
          <Button variant="secondary" size="sm" onClick={copyReport}>
            <Copy size={13} /> Copy report
          </Button>
          <Button size="sm" onClick={refreshAll} disabled={doctor.isFetching || tools.isFetching}>
            <RefreshCw size={13} className={doctor.isFetching ? "animate-spin" : ""} />
            Re-check
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Metric icon={overall.icon} label="Overall" value={overall.label} detail={`${errors} blocking connection issue${errors === 1 ? "" : "s"}`} tone={overall.tone} />
        <Metric icon={<Smartphone size={16} />} label="Devices" value={`${connected} connected`} detail={connected ? report.connected?.slice(0, 2).join(", ") : "No device online"} tone={connected ? "success" : "default"} />
        <Metric icon={<Wrench size={16} />} label="Required tools" value={`${requiredReady}/${requiredTools.length} ready`} detail={missingRequired.length ? `Missing: ${missingRequired.join(", ")}` : "All required tools found"} tone={missingRequired.length ? "danger" : "success"} />
        <Metric icon={<Package size={16} />} label="Optional tools" value={`${optionalMissing} missing`} detail="Install only the ones you use" tone={optionalMissing ? "warn" : "success"} />
      </div>

      <Card className="p-4">
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Server size={15} className="text-[var(--color-accent)]" /> Environment</h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">Where Fenox is running and which endpoints it found.</p>
          </div>
          <Badge tone={report.platform.wsl ? "accent" : "default"}>
            {report.platform.wsl ? "WSL" : report.platform.macos ? "macOS" : report.platform.linux ? "Linux" : "Unknown"}
          </Badge>
        </div>
        <div className="grid grid-cols-2 gap-2 lg:grid-cols-3">
          <Fact label="Fenox" value={system.data ? `v${system.data.version}` : "—"} />
          <Fact label="Python" value={system.data?.python ?? "—"} />
          <Fact label="Reach" value={system.data?.reach ?? "—"} />
          <Fact label="adb port" value={`${report.adb.server_port}${report.adb.active_port ? ` · active ${report.adb.active_port}` : ""}`} />
          <Fact label="Windows adb" value={report.adb.windows_exe ?? "not found"} title={report.adb.windows_exe ?? undefined} />
          <Fact label="Data directory" value={system.data?.data_dir ?? "—"} copy={Boolean(system.data?.data_dir)} />
        </div>
        {report.notes.length ? (
          <div className="mt-3 space-y-1.5">
            {report.notes.map((note) => (
              <p key={note.text} className={cn("flex items-start gap-1.5 text-xs", note.tone === "warn" ? "text-[var(--color-warning)]" : note.tone === "info" ? "text-[var(--color-muted)]" : "text-[var(--color-success)]")}>
                {note.tone === "warn" ? <AlertTriangle size={12} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={12} className="mt-0.5 shrink-0" />}
                {note.text}
              </p>
            ))}
          </div>
        ) : null}
      </Card>

      <section>
        <div className="mb-2 flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Network size={15} className="text-[var(--color-accent)]" /> Device connections</h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">Why a phone may not be reachable, and the fix for each issue.</p>
          </div>
          <Badge tone={errors ? "danger" : findings.length ? "warn" : "success"}>
            {errors ? `${errors} error${errors === 1 ? "" : "s"}` : findings.length ? `${findings.length} advisory` : "clear"}
          </Badge>
        </div>
        <ConnectionPanel findings={findings} />
      </section>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] px-3 py-2.5">
          <div className="flex items-center gap-2">
            <Wrench size={14} className="text-[var(--color-subtle)]" />
            <h2 className="text-sm font-semibold">Tools</h2>
            <span className="tnum text-xs text-[var(--color-subtle)]">{report.tools.length}</span>
          </div>
          <SegmentedControl
            value={filter}
            onChange={setFilter}
            size="sm"
            options={[
              { id: "all", label: "All" },
              { id: "missing", label: `Missing (${report.tools.filter((tool) => !tool.present).length})` },
            ]}
          />
        </div>
        {filteredTools.length ? (
          <>
            <ToolGroup title="Required by Fenox" tools={required} source={report.tools.filter((tool) => tool.required)} install={install.mutate} installPending={install.isPending} />
            <ToolGroup title="Optional extras" tools={optional} source={report.tools.filter((tool) => !tool.required)} install={install.mutate} installPending={install.isPending} />
          </>
        ) : (
          <div className="flex items-center gap-2 px-4 py-8 text-sm text-[var(--color-success)]">
            <CheckCircle2 size={17} /> Every tool is installed.
          </div>
        )}
      </Card>

      <Card className="p-4">
        <details>
          <summary className="cursor-pointer list-none">
            <span className="flex items-center justify-between gap-3">
              <span>
                <span className="block text-sm font-semibold">Tool resolution details</span>
                <span className="mt-0.5 block text-xs text-[var(--color-muted)]">Paths, candidates and environment variables used to find each tool.</span>
              </span>
              <Badge>advanced</Badge>
            </span>
          </summary>
          {tools.isLoading ? (
            <div className="mt-3"><SkeletonRows rows={3} /></div>
          ) : tools.data ? (
            <div className="mt-3 grid gap-3 lg:grid-cols-3">
              <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
                <p className="mb-2 text-xs font-semibold">adb</p>
                <Fact label="Client" value={tools.data.adb.client ?? "not found"} />
                <div className="mt-2 space-y-1 text-[11px] text-[var(--color-muted)]">
                  <p className="truncate" title={tools.data.adb.server ?? ""}>Server: {tools.data.adb.server ?? "not found"}</p>
                  <p>Ports: {tools.data.adb.port ?? report.adb.server_port} configured · {tools.data.adb.detected_port ?? report.adb.active_port ?? "—"} active</p>
                  <p>{tools.data.adb.candidates.length} candidate path(s)</p>
                </div>
              </div>
              <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
                <p className="mb-2 text-xs font-semibold">Flutter</p>
                <Fact label="SDK" value={tools.data.flutter.path ?? "not found"} />
                <div className="mt-2 space-y-1 text-[11px] text-[var(--color-muted)]">
                  <p>{tools.data.flutter.candidates.length} candidate path(s)</p>
                  <p className="truncate">FLUTTER_ROOT: {tools.data.flutter.env.FLUTTER_ROOT ?? "unset"}</p>
                </div>
              </div>
              <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
                <p className="mb-2 text-xs font-semibold">scrcpy</p>
                <Fact label="Binary" value={tools.data.scrcpy.binary ?? "not found"} />
                <div className="mt-2 space-y-1 text-[11px] text-[var(--color-muted)]">
                  <p>Version: {tools.data.scrcpy.version ?? "unknown"}</p>
                  <p className="truncate" title={tools.data.scrcpy.server ?? ""}>Server: {tools.data.scrcpy.server ?? "not found"}</p>
                </div>
              </div>
            </div>
          ) : null}
        </details>
      </Card>

      {command ? (
        <Card className="border-[var(--color-warning)]/40 p-4">
          <p className="text-sm text-[var(--color-warning)]">
            {command.tool ? `Installing ${command.tool} needs root.` : "That did not work."} Run this yourself:
          </p>
          {command.note ? <p className="mt-1 text-xs text-[var(--color-muted)]">{command.note}</p> : null}
          <CopyCommand command={command.command} />
        </Card>
      ) : null}

      {install.data?.output ? (
        <Card className="p-4">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium">Installer output</p>
            <Badge tone={install.data.ok ? "success" : "danger"}>{install.data.ok ? "succeeded" : "failed"}</Badge>
          </div>
          <pre className="scroll-thin max-h-64 overflow-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 font-mono text-[11px] whitespace-pre-wrap text-[var(--color-muted)]">
            {install.data.output}
          </pre>
        </Card>
      ) : null}
    </div>
  );
}
