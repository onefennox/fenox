import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Activity,
  ArrowUpRight,
  CheckCircle2,
  Clock3,
  FolderKanban,
  Hammer,
  HardDrive,
  Layers,
  Loader2,
  Package,
  Save,
  Search,
  Settings2,
  Terminal,
  XCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";

import { keys, listBuilds, listProjects, startBuild, updateProject } from "@/api/queries";
import type { Build, BuildKind, Project } from "@/api/types";
import { BuildLogView, useBuildLog } from "@/components/BuildLog";
import { BuildRow, BuildStatus } from "@/components/builds";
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
import { cn, formatBytes, timeAgo } from "@/lib/format";
import { toast } from "@/lib/toast";

const FALLBACK_KINDS: BuildKind[] = [
  { id: "apk-debug", label: "Debug APK", hint: "Fastest. Signed with the debug key.", mode: "local", installable: true },
  { id: "apk-release", label: "Release APK", hint: "Installable release build.", mode: "remote", installable: true },
  { id: "apk-profile", label: "Profile APK", hint: "Release performance with tracing.", mode: "remote", installable: true },
  { id: "aab-release", label: "Release AAB", hint: "Google Play bundle. Not sideloadable.", mode: "remote", installable: false },
];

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

export function BuildsPage() {
  const queryClient = useQueryClient();
  const [params] = useSearchParams();
  const projects = useQuery({ queryKey: keys.projects, queryFn: listProjects });
  const builds = useQuery({
    queryKey: keys.builds,
    queryFn: () => listBuilds(),
    refetchInterval: (query) =>
      (query.state.data?.builds ?? []).some((build) => build.status === "running") ? 2000 : 10000,
  });

  const projectEntries = useMemo(
    () =>
      Object.entries(projects.data?.projects ?? {}).sort(([a, left], [b, right]) => {
        if (Boolean(left.pinned) !== Boolean(right.pinned)) return left.pinned ? -1 : 1;
        return a.localeCompare(b);
      }),
    [projects.data],
  );

  const [projectId, setProjectId] = useState(params.get("project") ?? "");
  const [kindId, setKindId] = useState("apk-release");
  const [apiUrl, setApiUrl] = useState("");
  const [socketUrl, setSocketUrl] = useState("");
  const [extraDefines, setExtraDefines] = useState("");
  const [selectedBuildId, setSelectedBuildId] = useState<string | null>(null);
  const [historyProject, setHistoryProject] = useState("all");
  const [historyStatus, setHistoryStatus] = useState("all");
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (!projectEntries.length) return;
    if (!projectId || !projects.data?.projects[projectId]) {
      setProjectId(projectEntries[0][0]);
    }
  }, [projectEntries, projectId, projects.data]);

  const project = projects.data?.projects[projectId];
  const kinds = builds.data?.kinds?.length ? builds.data.kinds : FALLBACK_KINDS;
  const kind = kinds.find((item) => item.id === kindId) ?? kinds[0];
  const mode = kind?.mode ?? "remote";

  useEffect(() => {
    if (!project) return;
    setApiUrl(mode === "local" ? project.api_local ?? "" : project.api_remote ?? project.api_local ?? "");
    setSocketUrl(mode === "local" ? project.socket_local ?? "" : project.socket_remote ?? project.socket_local ?? "");
    setExtraDefines((project.extra_defines ?? []).join("\n"));
  }, [project, mode]);

  const allBuilds = builds.data?.builds ?? [];
  const projectBuilds = allBuilds.filter((build) => build.project === projectId);
  const projectRunning = projectBuilds.some((build) => build.status === "running");
  const selectedBuild = selectedBuildId ? allBuilds.find((build) => build.id === selectedBuildId) ?? null : null;
  const watch = selectedBuild ?? allBuilds.find((build) => build.status === "running") ?? null;
  const parsedDefines = extraDefines.split("\n").map((value) => value.trim()).filter(Boolean);

  const refreshBuilds = () => queryClient.invalidateQueries({ queryKey: keys.builds });
  const { lines, exitStatus } = useBuildLog(watch?.id ?? null, refreshBuilds);

  const start = useMutation({
    mutationFn: () =>
      startBuild(projectId, kindId, {
        api_url: apiUrl.trim(),
        socket_url: socketUrl.trim(),
        extra_defines: parsedDefines,
      }),
    onSuccess: (build) => {
      setSelectedBuildId(build.id);
      refreshBuilds();
      toast.info(`Building ${build.label}`, build.project);
    },
    onError: (error: Error) => toast.error("Could not start the build", error.message),
  });

  const save = useMutation({
    mutationFn: () => {
      const patch: Partial<Project> = { extra_defines: parsedDefines };
      if (mode === "local") {
        patch.api_local = apiUrl.trim();
        patch.socket_local = socketUrl.trim();
      } else {
        patch.api_remote = apiUrl.trim();
        patch.socket_remote = socketUrl.trim();
      }
      return updateProject(projectId, patch);
    },
    onSuccess: () => {
      toast.success("Build configuration saved", projectId);
      queryClient.invalidateQueries({ queryKey: keys.projects });
      queryClient.invalidateQueries({ queryKey: keys.project(projectId) });
    },
    onError: (error: Error) => toast.error("Could not save configuration", error.message),
  });

  const filteredBuilds = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return allBuilds.filter((build) => {
      if (historyProject !== "all" && build.project !== historyProject) return false;
      if (historyStatus !== "all" && build.status !== historyStatus) return false;
      if (!needle) return true;
      return `${build.project} ${build.label} ${build.artifact_name}`.toLowerCase().includes(needle);
    });
  }, [allBuilds, historyProject, historyStatus, search]);

  const activeCount = allBuilds.filter((build) => build.status === "running").length;
  const succeededCount = allBuilds.filter((build) => build.status === "succeeded").length;
  const artifactBytes = allBuilds.reduce((total, build) => total + (build.status === "succeeded" ? build.artifact_size : 0), 0);

  if (projects.isLoading || builds.isLoading) {
    return (
      <Card className="p-4">
        <SkeletonRows rows={6} />
      </Card>
    );
  }
  if (projects.error || builds.error) {
    return <ErrorText>{((projects.error ?? builds.error) as Error).message}</ErrorText>;
  }
  if (!projectEntries.length) {
    return (
      <EmptyState
        icon={<FolderKanban size={24} />}
        title="Register a project first"
        description="Fenox needs a Flutter project path before it can build an APK or AAB."
        action={<Link to="/projects"><Button>Go to projects</Button></Link>}
      />
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Builds</h1>
          <p className="mt-0.5 text-sm text-[var(--color-muted)]">
            Build and configure any registered Flutter project, then download or install the artifact.
          </p>
        </div>
        <Link to="/projects">
          <Button variant="secondary" size="sm">
            <FolderKanban size={13} />
            Manage projects
          </Button>
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        <Metric icon={<Package size={16} />} label="Build history" value={String(allBuilds.length)} />
        <Metric icon={<Activity size={16} />} label="Building now" value={String(activeCount)} detail={activeCount ? "Live output below" : "Runner is idle"} />
        <Metric icon={<CheckCircle2 size={16} />} label="Succeeded" value={String(succeededCount)} />
        <Metric icon={<HardDrive size={16} />} label="Artifacts" value={formatBytes(artifactBytes)} />
      </div>

      <Card className="p-4">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold">
              <Hammer size={15} className="text-[var(--color-accent)]" />
              New build
            </h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">
              Choose a project and artifact. Endpoint overrides apply to this build; save them to reuse later.
            </p>
          </div>
          {project ? (
            <Link
              to={`/projects/${encodeURIComponent(projectId)}`}
              className="inline-flex items-center gap-1 text-xs text-[var(--color-accent)] hover:underline"
            >
              Open project <ArrowUpRight size={12} />
            </Link>
          ) : null}
        </div>

        <div className="grid gap-4 lg:grid-cols-[minmax(220px,0.7fr)_minmax(0,1.3fr)]">
          <div className="space-y-3">
            <Field label="Project">
              <Select value={projectId} onChange={(event) => { setProjectId(event.target.value); setSelectedBuildId(null); }}>
                {projectEntries.map(([name, entry]) => (
                  <option key={name} value={name}>{entry.pinned ? "★ " : ""}{name}</option>
                ))}
              </Select>
            </Field>
            {project ? (
              <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3">
                <div className="flex items-center gap-2 text-xs font-medium text-[var(--color-text)]">
                  <FolderKanban size={13} className="text-[var(--color-subtle)]" />
                  <span className="truncate">{project.package || projectId}</span>
                </div>
                <p className="mt-1 truncate font-mono text-[10px] text-[var(--color-subtle)]" title={project.path}>{project.path}</p>
                <div className="mt-2 flex items-center gap-2">
                  <Badge tone={mode === "local" ? "default" : "accent"}>{mode === "local" ? "Local backend" : "Production backend"}</Badge>
                  {projectRunning ? <Badge tone="warn">Build in progress</Badge> : null}
                </div>
              </div>
            ) : null}
          </div>

          <div>
            <p className="mb-1.5 text-[11px] font-medium tracking-wide text-[var(--color-muted)] uppercase">Artifact</p>
            <div className="grid grid-cols-2 gap-2">
              {kinds.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setKindId(item.id)}
                  className={cn(
                    "cursor-pointer rounded-[var(--radius-md)] border p-3 text-left transition-colors",
                    item.id === kindId
                      ? "border-[var(--color-accent)]/60 bg-[var(--color-accent-soft)]"
                      : "border-[var(--color-border)] bg-[var(--color-surface)] hover:border-[var(--color-border-strong)] hover:bg-[var(--color-panel-hover)]",
                  )}
                >
                  <span className="flex items-center justify-between gap-2 text-xs font-medium text-[var(--color-text)]">
                    {item.label}
                    {item.id === kindId ? <CheckCircle2 size={13} className="text-[var(--color-accent)]" /> : null}
                  </span>
                  <span className="mt-1 block text-[10px] leading-tight text-[var(--color-subtle)]">{item.hint}</span>
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          <Field label="API endpoint" hint="Compiled into the app as API_BASE_URL.">
            <Input value={apiUrl} onChange={(event) => setApiUrl(event.target.value)} placeholder="https://api.example.com" />
          </Field>
          <Field label="Socket endpoint" hint="Optional. Compiled in as SOCKET_BASE_URL.">
            <Input value={socketUrl} onChange={(event) => setSocketUrl(event.target.value)} placeholder="wss://socket.example.com" />
          </Field>
        </div>
        <Field label="Extra Dart defines" hint="One KEY=VALUE per line. Project defaults are loaded automatically.">
          <Textarea value={extraDefines} onChange={(event) => setExtraDefines(event.target.value)} rows={3} placeholder={"FEATURE_FLAG=true\nAMAYAH_HOST=amayah.profynix.com"} />
        </Field>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[var(--color-border)] pt-3">
          <div className="flex items-center gap-2 text-xs text-[var(--color-muted)]">
            <Layers size={13} />
            {kind?.label} uses the {mode === "local" ? "local" : "production"} backend.
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => save.mutate()} disabled={save.isPending || !project}>
              {save.isPending ? <Loader2 size={13} className="animate-spin" /> : <Save size={13} />}
              Save defaults
            </Button>
            <Button size="sm" onClick={() => start.mutate()} disabled={!project || !kind || projectRunning || start.isPending}>
              {start.isPending ? <Loader2 size={13} className="animate-spin" /> : <Hammer size={13} />}
              {projectRunning ? "Build in progress" : `Build ${kind?.label ?? ""}`}
            </Button>
          </div>
        </div>
        <ErrorText>{(start.error as Error | null)?.message ?? (save.error as Error | null)?.message}</ErrorText>
      </Card>

      {watch ? (
        <Card className="p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2">
              <Terminal size={14} className="shrink-0 text-[var(--color-subtle)]" />
              <span className="truncate text-sm font-medium">{watch.project} · {watch.label}</span>
              <BuildStatus status={exitStatus ?? watch.status} />
            </div>
            <div className="flex items-center gap-3">
              <span className="tnum text-xs text-[var(--color-subtle)]">
                {watch.artifact_size ? formatBytes(watch.artifact_size) : timeAgo(watch.started_at)}
              </span>
              <button
                type="button"
                onClick={() => setSelectedBuildId(null)}
                className="cursor-pointer text-xs text-[var(--color-muted)] hover:text-[var(--color-text)]"
              >
                Close log
              </button>
            </div>
          </div>
          <BuildLogView lines={lines} className="max-h-[26rem]" />
        </Card>
      ) : null}

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-border)] px-3 py-3">
          <div>
            <h2 className="text-sm font-semibold">Build history</h2>
            <p className="mt-0.5 text-xs text-[var(--color-muted)]">{filteredBuilds.length} of {allBuilds.length} builds</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search size={13} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--color-subtle)]" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search builds" className="w-40 pl-8" />
            </div>
            <Select value={historyProject} onChange={(event) => setHistoryProject(event.target.value)} className="w-36" aria-label="Filter by project">
              <option value="all">All projects</option>
              {projectEntries.map(([name]) => <option key={name} value={name}>{name}</option>)}
            </Select>
            <Select value={historyStatus} onChange={(event) => setHistoryStatus(event.target.value)} className="w-32" aria-label="Filter by status">
              <option value="all">All statuses</option>
              <option value="running">Building</option>
              <option value="succeeded">Succeeded</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
            </Select>
          </div>
        </div>
        {filteredBuilds.length === 0 ? (
          <EmptyState
            icon={allBuilds.length ? <Search size={20} /> : <Hammer size={20} />}
            title={allBuilds.length ? "No matching builds" : "No builds yet"}
            description={allBuilds.length ? "Change the filters or search term." : "Choose a project and artifact above to create the first build."}
          />
        ) : (
          <div className="divide-y divide-[var(--color-border)]">
            {filteredBuilds.map((build: Build) => (
              <BuildRow
                key={build.id}
                build={build}
                showProject
                active={watch?.id === build.id}
                onOpen={() => setSelectedBuildId((current) => current === build.id ? null : build.id)}
              />
            ))}
          </div>
        )}
      </Card>

      <div className="flex flex-wrap gap-4 text-[11px] text-[var(--color-subtle)]">
        <span className="inline-flex items-center gap-1.5"><Clock3 size={12} /> Builds run on this Fenox host; no device is required.</span>
        <span className="inline-flex items-center gap-1.5"><Settings2 size={12} /> Saved defaults are shared with project pages and future runs.</span>
        <span className="inline-flex items-center gap-1.5"><XCircle size={12} /> Release AABs must be uploaded to Google Play.</span>
      </div>
    </div>
  );
}
