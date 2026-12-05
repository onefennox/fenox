import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  ExternalLink,
  Globe,
  History,
  Layers,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  RotateCw,
  Search,
  Smartphone,
  Square,
  Terminal,
  Users,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { controlRun, keys, listDevices, listProjects, listRuns, startBatchRun, startRun } from "@/api/queries";
import type { Run } from "@/api/types";
import { RunTerminal } from "@/components/RunTerminal";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Input,
  Select,
  SkeletonRows,
  Textarea,
} from "@/components/ui";
import { useActiveDevice } from "@/hooks/useActiveDevice";
import { cn, timeAgo } from "@/lib/format";
import { toast } from "@/lib/toast";

const ACTIVE = new Set(["starting", "running", "stopping"]);

type RunAction = "reload" | "restart" | "stop";

function tone(status: string): "default" | "accent" | "warn" | "success" | "danger" {
  if (status === "running" || status === "starting") return "accent";
  if (status === "finished") return "success";
  if (status === "crashed" || status === "lost") return "danger";
  if (status === "stopping") return "warn";
  return "default";
}

function duration(started: string, ended: string | null): string {
  const start = new Date(started).getTime();
  const end = ended ? new Date(ended).getTime() : Date.now();
  if (Number.isNaN(start) || Number.isNaN(end)) return "—";
  const seconds = Math.max(0, Math.round((end - start) / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`;
  const hours = Math.floor(minutes / 60);
  return `${hours}h ${minutes % 60}m`;
}

function Metric({ icon, label, value, detail }: { icon: React.ReactNode; label: string; value: string; detail?: string }) {
  return (
    <Card className="flex items-center gap-3 p-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-accent)]">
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

export function RunsPage() {
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const { activeId, setActiveDevice } = useActiveDevice();
  const projects = useQuery({ queryKey: keys.projects, queryFn: listProjects });
  const devices = useQuery({ queryKey: keys.devices, queryFn: listDevices, refetchInterval: 10000 });
  const runs = useQuery({ queryKey: keys.runs, queryFn: listRuns, refetchInterval: 4000 });

  const projectEntries = useMemo(
    () => Object.entries(projects.data?.projects ?? {}).sort(([a, left], [b, right]) => {
      if (Boolean(left.pinned) !== Boolean(right.pinned)) return left.pinned ? -1 : 1;
      return a.localeCompare(b);
    }),
    [projects.data],
  );
  const onlineDevices = useMemo(
    () => (devices.data?.devices ?? []).filter((device) => device.online && !device.disabled),
    [devices.data],
  );

  const [projectId, setProjectId] = useState(params.get("project") ?? "");
  const [deviceId, setDeviceId] = useState("");
  const [mode, setMode] = useState<"local" | "remote">("local");
  const [webHostname, setWebHostname] = useState("0.0.0.0");
  const [webPort, setWebPort] = useState("8090");
  const [extraDefines, setExtraDefines] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [projectFilter, setProjectFilter] = useState("all");
  const [modeFilter, setModeFilter] = useState("all");

  useEffect(() => {
    if (!projectEntries.length) return;
    if (!projectId || !projects.data?.projects[projectId]) setProjectId(projectEntries[0][0]);
  }, [projectEntries, projectId, projects.data]);

  useEffect(() => {
    if (activeId && (activeId === "web-server" || onlineDevices.some((device) => device.id === activeId))) {
      setDeviceId(activeId);
    } else if (!deviceId || (deviceId !== "web-server" && !onlineDevices.some((device) => device.id === deviceId))) {
      setDeviceId(onlineDevices[0]?.id ?? "web-server");
    }
  }, [activeId, deviceId, onlineDevices]);

  const project = projects.data?.projects[projectId];
  useEffect(() => {
    if (!project) return;
    setWebHostname(project.web_hostname || "0.0.0.0");
    setWebPort(project.web_port || "8090");
    setExtraDefines((project.extra_defines ?? []).join("\n"));
  }, [project]);

  const allRuns = runs.data?.runs ?? [];
  const activeRuns = allRuns.filter((run) => ACTIVE.has(run.status));
  const finishedCount = allRuns.filter((run) => run.status === "finished").length;
  const failedCount = allRuns.filter((run) => run.status === "crashed" || run.status === "lost").length;
  const parsedDefines = extraDefines.split("\n").map((value) => value.trim()).filter(Boolean);

  const refreshRuns = () => queryClient.invalidateQueries({ queryKey: keys.runs });
  const start = useMutation({
    mutationFn: () => startRun(projectId, deviceId, mode, webHostname.trim() || "0.0.0.0", Number(webPort) || 8090, parsedDefines),
    onSuccess: (run) => {
      setSelectedRunId(run.id);
      refreshRuns();
      toast.success("Flutter run started", `${run.project} on ${run.device}`);
    },
    onError: (error: Error) => toast.error("Could not start the run", error.message),
  });
  const batch = useMutation({
    mutationFn: () => startBatchRun(projectId, mode, webHostname.trim() || "0.0.0.0", Number(webPort) || 8090, parsedDefines),
    onSuccess: (result) => {
      if (result.started[0]) setSelectedRunId(result.started[0].id);
      refreshRuns();
      if (!result.started.length) {
        toast.error("No runs started", result.failed.map((item) => `${item.device}: ${item.error}`).join(" · ") || projectId);
        return;
      }
      const failures = result.failed.length
        ? `${result.failed.length} failed: ${result.failed.map((item) => item.device).join(", ")}`
        : projectId;
      toast.success(`Started on ${result.started.length} device${result.started.length === 1 ? "" : "s"}`, failures);
    },
    onError: (error: Error) => toast.error("Could not start batch run", error.message),
  });
  const control = useMutation({
    mutationFn: ({ id, action }: { id: string; action: RunAction }) => controlRun(id, action),
    onSuccess: (_result, variables) => {
      toast.info(
        variables.action === "stop" ? "Stopping run…" : variables.action === "reload" ? "Hot reload sent" : "Hot restart sent",
      );
      refreshRuns();
    },
    onError: (error: Error) => toast.error("Run control failed", error.message),
  });
  const again = useMutation({
    mutationFn: (run: Run) =>
      startRun(
        run.project,
        run.device,
        run.mode,
        run.web_hostname || "0.0.0.0",
        run.web_port || 8090,
        run.extra_defines || [],
      ),
    onSuccess: (run) => {
      setSelectedRunId(run.id);
      refreshRuns();
      toast.success("Run started again", `${run.project} on ${run.device}`);
    },
    onError: (error: Error) => toast.error("Could not run again", error.message),
  });

  const filteredRuns = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allRuns.filter((run) => {
      if (statusFilter === "active" && !ACTIVE.has(run.status)) return false;
      if (statusFilter !== "all" && statusFilter !== "active" && run.status !== statusFilter) return false;
      if (projectFilter !== "all" && run.project !== projectFilter) return false;
      if (modeFilter !== "all" && run.mode !== modeFilter) return false;
      if (!needle) return true;
      return `${run.project} ${run.device} ${run.mode} ${run.status}`.toLowerCase().includes(needle);
    });
  }, [allRuns, statusFilter, projectFilter, modeFilter, search]);

  const visibleActive = filteredRuns.filter((run) => ACTIVE.has(run.status));
  const history = filteredRuns.filter((run) => !ACTIVE.has(run.status));

  if (projects.isLoading || devices.isLoading || runs.isLoading) {
    return <Card className="p-4"><SkeletonRows rows={6} /></Card>;
  }
  if (projects.error || devices.error || runs.error) {
    return <ErrorText>{((projects.error ?? devices.error ?? runs.error) as Error).message}</ErrorText>;
  }
  if (!projectEntries.length) {
    return (
      <EmptyState
        icon={<Play size={24} />}
        title="Register a project first"
        description="Runs need a registered Flutter project and an online device or the web-server target."
        action={<Link to="/projects"><Button>Go to projects</Button></Link>}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Runs</h1>
          <p className="mt-0.5 text-sm text-[var(--color-muted)]">
            Start Flutter sessions on any project, control live runs, and inspect complete history.
          </p>
        </div>
        {project ? (
          <Link to={`/projects/${encodeURIComponent(projectId)}`}>
            <Button variant="secondary" size="sm"><SettingsIcon /> Project settings</Button>
          </Link>
        ) : null}
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Metric icon={<Activity size={16} />} label="Active" value={String(activeRuns.length)} detail={activeRuns.length ? "Receiving live output" : "No live sessions"} />
        <Metric icon={<History size={16} />} label="Recent sessions" value={String(allRuns.length)} />
        <Metric icon={<CheckCircle2 size={16} />} label="Finished" value={String(finishedCount)} />
        <Metric icon={<XCircle size={16} />} label="Crashed / lost" value={String(failedCount)} />
      </div>

      <Card className="p-4">
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold"><Plus size={15} className="text-[var(--color-accent)]" /> New run</h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">Uses the selected project's saved backend, web and Dart-define defaults.</p>
          </div>
          <Badge tone={mode === "local" ? "default" : "accent"}>{mode === "local" ? "Local backend" : "Production backend"}</Badge>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          <Field label="Project">
            <Select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
              {projectEntries.map(([name, entry]) => <option key={name} value={name}>{entry.pinned ? "★ " : ""}{name}</option>)}
            </Select>
          </Field>
          <Field label="Target">
            <Select
              value={deviceId}
              onChange={(event) => { setDeviceId(event.target.value); setActiveDevice(event.target.value === "web-server" ? null : event.target.value); }}
            >
              <option value="web-server">Web server</option>
              {onlineDevices.map((device) => <option key={device.id} value={device.id}>{device.id} · {device.model || device.type}</option>)}
            </Select>
          </Field>
          <Field label="Backend">
            <Select value={mode} onChange={(event) => setMode(event.target.value as "local" | "remote")}>
              <option value="local">Local</option>
              <option value="remote">Production</option>
            </Select>
          </Field>
        </div>

        {deviceId === "web-server" ? (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Web hostname"><Input value={webHostname} onChange={(event) => setWebHostname(event.target.value)} placeholder="0.0.0.0" /></Field>
            <Field label="Web port"><Input value={webPort} onChange={(event) => setWebPort(event.target.value)} inputMode="numeric" placeholder="8090" /></Field>
          </div>
        ) : null}

        <details className="group mt-3 rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)]">
          <summary className="cursor-pointer list-none px-3 py-2 text-xs font-medium text-[var(--color-muted)] hover:text-[var(--color-text)]">
            <span className="inline-flex items-center gap-2"><Layers size={13} /> Dart defines <span className="text-[var(--color-subtle)]">({parsedDefines.length})</span></span>
          </summary>
          <div className="px-3 pb-3">
            <Textarea value={extraDefines} onChange={(event) => setExtraDefines(event.target.value)} rows={3} placeholder={"FEATURE_FLAG=true\nAMAYAH_HOST=amayah.profynix.com"} />
          </div>
        </details>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-3">
          <p className="text-xs text-[var(--color-muted)]">
            {deviceId === "web-server" ? <Globe size={12} className="mr-1 inline" /> : <Smartphone size={12} className="mr-1 inline" />}
            {deviceId === "web-server" ? `Web server on ${webHostname}:${webPort}` : onlineDevices.length ? `${onlineDevices.length} phone${onlineDevices.length === 1 ? "" : "s"} online` : "No phones online; web server is available"}
          </p>
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => batch.mutate()} disabled={!onlineDevices.length || batch.isPending || start.isPending}>
              {batch.isPending ? <Loader2 size={13} className="animate-spin" /> : <Users size={13} />}
              Run on all ({onlineDevices.length})
            </Button>
            <Button size="sm" onClick={() => start.mutate()} disabled={!deviceId || start.isPending || batch.isPending}>
              {start.isPending ? <Loader2 size={13} className="animate-spin" /> : <Play size={13} />}
              {start.isPending ? "Starting…" : "Run"}
            </Button>
          </div>
        </div>
        <ErrorText>{(start.error as Error | null)?.message ?? (batch.error as Error | null)?.message}</ErrorText>
      </Card>

      {visibleActive.length ? (
        <section>
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wider text-[var(--color-subtle)] uppercase">Active · {visibleActive.length}</h2>
            <span className="text-[11px] text-[var(--color-subtle)]">Updates every 4 seconds</span>
          </div>
          <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
            {visibleActive.map((run) => (
              <Card key={run.id} className={cn("overflow-hidden", selectedRunId === run.id && "border-[var(--color-accent)]/50")}>
                <div className="border-b border-[var(--color-border)] p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex min-w-0 items-center gap-2">
                        <Link to={`/runs/${encodeURIComponent(run.id)}`} className="truncate text-sm font-medium hover:underline">
                          {run.project} <span className="font-normal text-[var(--color-subtle)]">on</span> {run.device}
                        </Link>
                        <Badge tone={tone(run.status)}>{run.status}</Badge>
                        <Badge>{run.mode}</Badge>
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-3 text-[10px] text-[var(--color-subtle)]">
                        <span className="inline-flex items-center gap-1"><Clock3 size={11} /> {duration(run.started_at, run.ended_at)}</span>
                        {run.pid ? <span className="tnum">PID {run.pid}</span> : null}
                        <span>{timeAgo(run.started_at)}</span>
                        {run.devtools ? (
                          <a href={run.devtools} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-[var(--color-accent)] hover:underline">
                            <ExternalLink size={10} /> DevTools
                          </a>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => control.mutate({ id: run.id, action: "reload" })} disabled={control.isPending} title="Hot reload"><RefreshCw size={12} /> Reload</Button>
                      <Button size="sm" variant="ghost" onClick={() => control.mutate({ id: run.id, action: "restart" })} disabled={control.isPending} title="Hot restart"><RotateCw size={12} /> Restart</Button>
                      <Button size="sm" variant="danger" onClick={() => control.mutate({ id: run.id, action: "stop" })} disabled={control.isPending}><Square size={12} /> Stop</Button>
                    </div>
                  </div>
                </div>
                <div className="h-52"><RunTerminal runId={run.id} /></div>
              </Card>
            ))}
          </div>
        </section>
      ) : null}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] px-3 py-3">
          <div>
            <h2 className="text-sm font-semibold">Session history</h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">{history.length} finished or stopped sessions</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--color-subtle)]" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search runs" className="w-40 pl-8" />
            </div>
            <Select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} className="w-32" aria-label="Filter runs by status">
              <option value="all">All statuses</option>
              <option value="active">Active</option>
              <option value="finished">Finished</option>
              <option value="stopped">Stopped</option>
              <option value="crashed">Crashed</option>
              <option value="lost">Lost</option>
            </Select>
            <Select value={projectFilter} onChange={(event) => setProjectFilter(event.target.value)} className="w-36" aria-label="Filter runs by project">
              <option value="all">All projects</option>
              {projectEntries.map(([name]) => <option key={name} value={name}>{name}</option>)}
            </Select>
            <Select value={modeFilter} onChange={(event) => setModeFilter(event.target.value)} className="w-28" aria-label="Filter runs by mode">
              <option value="all">All modes</option>
              <option value="local">Local</option>
              <option value="remote">Remote</option>
            </Select>
          </div>
        </div>

        <div className="hidden grid-cols-[100px_minmax(0,1fr)_80px_90px_90px_132px] gap-3 border-b border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-[10px] font-semibold tracking-wider text-[var(--color-subtle)] uppercase lg:grid">
          <span>Status</span><span>Run</span><span>Mode</span><span>Duration</span><span className="text-right">Started</span><span className="text-right">Actions</span>
        </div>
        {history.length === 0 ? (
          <EmptyState
            icon={allRuns.length ? <Search size={20} /> : <Terminal size={20} />}
            title={allRuns.length ? "No matching sessions" : "No runs yet"}
            description={allRuns.length ? "Change the filters or search term." : "Start a run above. Live output and controls appear here immediately."}
          />
        ) : (
          <div className="divide-y divide-[var(--color-border)]">
            {history.map((run) => (
              <div key={run.id} className="grid grid-cols-[92px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2.5 transition-colors hover:bg-[var(--color-panel-hover)] lg:grid-cols-[100px_minmax(0,1fr)_80px_90px_90px_132px]">
                <Badge tone={tone(run.status)}>{run.status}</Badge>
                <div className="min-w-0">
                  <Link to={`/runs/${encodeURIComponent(run.id)}`} className="block truncate text-sm hover:underline">
                    {run.project} <span className="text-[var(--color-subtle)]">on</span> {run.device}
                  </Link>
                  <div className="mt-0.5 flex items-center gap-2 text-[10px] text-[var(--color-subtle)] lg:hidden">
                    <span>{run.mode}</span><span>·</span><span>{duration(run.started_at, run.ended_at)}</span><span>·</span><span>{timeAgo(run.started_at)}</span>
                  </div>
                </div>
                <span className="hidden text-xs text-[var(--color-muted)] lg:block">{run.mode}</span>
                <span className="tnum hidden text-xs text-[var(--color-muted)] lg:block">{duration(run.started_at, run.ended_at)}</span>
                <span className="tnum hidden text-right text-xs text-[var(--color-subtle)] lg:block">{timeAgo(run.started_at)}</span>
                <div className="flex items-center justify-end gap-1">
                  <Button size="sm" variant="ghost" onClick={() => again.mutate(run)} disabled={again.isPending} title="Run again with the same configuration"><Play size={11} /> Again</Button>
                  <Link to={`/runs/${encodeURIComponent(run.id)}`} className="inline-flex h-7 items-center gap-1 rounded-[var(--radius-md)] px-2 text-xs text-[var(--color-muted)] hover:bg-[var(--color-panel-hover)] hover:text-[var(--color-text)]">
                    Open <ArrowUpRight size={11} />
                  </Link>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

function SettingsIcon() {
  return <Layers size={13} />;
}
