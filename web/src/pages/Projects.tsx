import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowUpDown,
  CheckCircle2,
  Clock3,
  Folder,
  FolderKanban,
  FolderOpen,
  Hammer,
  Layers,
  MoreHorizontal,
  Pin,
  PinOff,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  createProject,
  deleteProject,
  keys,
  listBuilds,
  listProjects,
  scanProjects,
  startBuild,
  updateProject,
} from "@/api/queries";
import type { Build, Project } from "@/api/types";
import { FolderPicker } from "@/components/FolderPicker";
import { Menu } from "@/components/Menu";
import { BuildStatus } from "@/components/builds";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorText,
  Field,
  Input,
  Modal,
  Select,
  SkeletonRows,
} from "@/components/ui";
import { forgetProject, rememberProject } from "@/hooks/useRecentProjects";
import { cn, timeAgo } from "@/lib/format";
import { toast } from "@/lib/toast";

/** Build actions for one project, behind a button so the row stays a row. */
function BuildMenu({ project, disabled }: { project: string; disabled?: boolean }) {
  const queryClient = useQueryClient();

  const build = useMutation({
    mutationFn: (kind: string) => startBuild(project, kind),
    onSuccess: (started: Build) => {
      toast.info(`Building ${started.label}`, project);
      queryClient.invalidateQueries({ queryKey: keys.builds });
    },
    onError: (error: Error) => toast.error("Could not start the build", error.message),
  });

  const item = (kind: string, label: string, hint: string) => ({
    id: kind,
    label,
    hint,
    icon: <Hammer size={13} className="text-[var(--color-accent)]" />,
    onSelect: () => build.mutate(kind),
  });

  return (
    <Menu
      label={`Build ${project}`}
      buttonVariant="secondary"
      disabled={disabled || build.isPending}
      items={[
        item("apk-debug", "Debug APK", "Fastest, for a phone in your hand"),
        item("apk-release", "Release APK", "Installable by anyone"),
        item("aab-release", "Release AAB", "The format Google Play accepts"),
      ]}
    >
      <Hammer size={13} />
      {build.isPending ? "Starting…" : "Build"}
    </Menu>
  );
}

function ProjectCard({
  name,
  project,
  last,
  onRemove,
}: {
  name: string;
  project: Project;
  last?: Build;
  onRemove: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const pin = useMutation({
    mutationFn: (next: boolean) => updateProject(name, { pinned: next }),
    onSuccess: (_result, next) => {
      toast.success(next ? `${name} pinned` : `${name} unpinned`);
      queryClient.invalidateQueries({ queryKey: keys.projects });
    },
    onError: (error: Error) => toast.error("Could not change the pin", error.message),
  });

  const open = () => {
    rememberProject(name);
    navigate(`/projects/${encodeURIComponent(name)}`);
  };

  return (
    <Card className="group flex h-full min-h-52 flex-col p-4 transition-colors hover:border-[var(--color-border-strong)] hover:bg-[var(--color-panel-hover)]">
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]">
          <FolderKanban size={19} />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <button onClick={open} className="truncate text-left text-sm font-semibold hover:text-[var(--color-accent)]">
              {name}
            </button>
            {project.pinned ? <Pin size={12} className="shrink-0 text-[var(--color-accent)]" /> : null}
          </div>
          <div className="mt-1 truncate text-[11px] text-[var(--color-subtle)]" title={project.path}>
            {project.path}
          </div>
          {project.package ? (
            <div className="mt-2">
              <Badge tone="accent">{project.package}</Badge>
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            onClick={() => pin.mutate(!project.pinned)}
            disabled={pin.isPending}
            title={project.pinned ? "Unpin" : "Pin to the top"}
            className={cn(
              "cursor-pointer rounded-[var(--radius-sm)] p-1 transition-colors",
              project.pinned
                ? "text-[var(--color-accent)]"
                : "text-[var(--color-subtle)] opacity-0 group-hover:opacity-100 hover:text-[var(--color-text)]",
            )}
          >
            {project.pinned ? <Pin size={13} /> : <PinOff size={13} />}
          </button>
          <Menu
            label={`Actions for ${name}`}
            buttonVariant="ghost"
            buttonSize="icon"
            buttonClassName="text-[var(--color-subtle)]"
            widthClass="w-44"
            items={[
              {
                id: "pin",
                label: project.pinned ? "Unpin" : "Pin to top",
                icon: project.pinned ? <PinOff size={13} /> : <Pin size={13} />,
                onSelect: () => pin.mutate(!project.pinned),
              },
              {
                id: "configure",
                label: "Configure",
                icon: <Settings2 size={13} />,
                onSelect: open,
              },
              {
                id: "remove",
                label: "Remove",
                icon: <Trash2 size={13} />,
                danger: true,
                onSelect: onRemove,
              },
            ]}
          >
            <MoreHorizontal size={15} />
          </Menu>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
          <p className="text-[10px] font-medium tracking-wide text-[var(--color-subtle)] uppercase">Last build</p>
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
            {last ? <BuildStatus status={last.status} /> : <Clock3 size={12} className="text-[var(--color-subtle)]" />}
            <span className="truncate text-[11px] text-[var(--color-muted)]">
              {last ? timeAgo(last.started_at) : "Not built yet"}
            </span>
          </div>
        </div>
        <div className="rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-2.5">
          <p className="text-[10px] font-medium tracking-wide text-[var(--color-subtle)] uppercase">Backend</p>
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5">
            <Layers size={12} className="text-[var(--color-subtle)]" />
            <span className="truncate text-[11px] text-[var(--color-muted)]">
              {project.api_remote ? "Local + Production" : project.api_local ? "Local" : "Not configured"}
            </span>
          </div>
        </div>
      </div>

      <div className="mt-auto flex items-center gap-2 pt-4">
        <BuildMenu project={name} />
        <Button size="sm" variant="ghost" className="ml-auto" onClick={open}>
          <FolderOpen size={13} />
          Open
        </Button>
      </div>
    </Card>
  );
}

export function ProjectsPage() {
  const queryClient = useQueryClient();
  const projects = useQuery({ queryKey: keys.projects, queryFn: listProjects });
  const builds = useQuery({ queryKey: keys.builds, queryFn: () => listBuilds(), refetchInterval: 8000 });

  const [wizardOpen, setWizardOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const [form, setForm] = useState({ name: "", path: "", api_local: "" });
  const [removeName, setRemoveName] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState<"name" | "recent">("name");

  const refresh = () => queryClient.invalidateQueries({ queryKey: keys.projects });
  const create = useMutation({
    mutationFn: () =>
      createProject({
        name: form.name.trim() || undefined,
        path: form.path.trim(),
        api_local: form.api_local.trim() || undefined,
      }),
    onSuccess: () => {
      setWizardOpen(false);
      setPicking(false);
      setForm({ name: "", path: "", api_local: "" });
      toast.success("Project added");
      refresh();
    },
  });
  const scan = useMutation({
    mutationFn: (path?: string) => scanProjects(path),
    onSuccess: (result) => {
      toast.success(result.added.length ? `Registered ${result.added.length}` : "Nothing new found");
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: deleteProject,
    onSuccess: (_result, name) => {
      forgetProject(name);
      setRemoveName(null);
      toast.success("Project removed");
      refresh();
    },
  });

  const entries = Object.entries(projects.data?.projects ?? {});

  // Most recent build per project, so a row says what actually happened.
  const latest = useMemo(() => {
    const map = new Map<string, Build>();
    for (const build of builds.data?.builds ?? []) {
      if (!map.has(build.project)) map.set(build.project, build);
    }
    return map;
  }, [builds.data]);

  const needle = filter.trim().toLowerCase();
  const matching = (needle
    ? entries.filter(([name, project]) => `${name} ${project.package ?? ""} ${project.path}`.toLowerCase().includes(needle))
    : entries
  ).sort(([aName, a], [bName, b]) => {
    if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
    if (sort === "name") return aName.localeCompare(bName);
    const aTime = latest.get(aName)?.started_at ?? "";
    const bTime = latest.get(bName)?.started_at ?? "";
    return bTime.localeCompare(aTime) || aName.localeCompare(bName);
  });

  const pinned = matching.filter(([, project]) => project.pinned);
  const pinnedNames = new Set(pinned.map(([name]) => name));
  const others = matching.filter(([name]) => !pinnedNames.has(name));

  const section = (title: string, rows: Array<[string, Project]>) =>
    rows.length ? (
      <div>
        <div className="mb-2 flex items-center gap-2">
          <h2 className="text-[10px] font-semibold tracking-wider text-[var(--color-subtle)] uppercase">{title}</h2>
          <span className="rounded-full border border-[var(--color-border)] px-1.5 text-[10px] text-[var(--color-subtle)]">
            {rows.length}
          </span>
        </div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {rows.map(([name, project]) => (
            <ProjectCard
              key={name}
              name={name}
              project={project}
              last={latest.get(name)}
              onRemove={() => setRemoveName(name)}
            />
          ))}
        </div>
      </div>
    ) : null;

  if (projects.error) {
    return <ErrorText>{(projects.error as Error).message}</ErrorText>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight">Projects</h1>
          <p className="mt-0.5 text-sm text-[var(--color-muted)]">
            {entries.length === 0
              ? "Register a Flutter project, then build or run it."
              : `${entries.length} registered. Build an APK or AAB without a device.`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => setScanning(true)} disabled={scan.isPending}>
            {scan.isPending ? "Scanning…" : "Scan a folder…"}
          </Button>
          <Button size="sm" onClick={() => setWizardOpen(true)}>
            Add project
          </Button>
        </div>
      </div>

      {entries.length > 0 ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "Projects", value: entries.length, icon: <FolderKanban size={15} /> },
            { label: "Pinned", value: entries.filter(([, project]) => project.pinned).length, icon: <Pin size={15} /> },
            { label: "Built", value: entries.filter(([name]) => latest.has(name)).length, icon: <CheckCircle2 size={15} /> },
            { label: "Active builds", value: (builds.data?.builds ?? []).filter((build) => build.status === "running").length, icon: <Hammer size={15} /> },
          ].map((metric) => (
            <Card key={metric.label} className="flex items-center gap-3 p-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-[var(--radius-md)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]">
                {metric.icon}
              </div>
              <div>
                <p className="tnum text-lg leading-none font-semibold">{metric.value}</p>
                <p className="mt-1 text-[11px] text-[var(--color-muted)]">{metric.label}</p>
              </div>
            </Card>
          ))}
        </div>
      ) : null}

      {entries.length > 0 ? (
        <Card className="flex flex-wrap items-center gap-2 p-3">
          <div className="relative min-w-48 flex-1">
            <Search size={13} className="absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--color-subtle)]" />
            <Input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter projects…"
              className="pl-8"
            />
            {filter ? (
              <button
                onClick={() => setFilter("")}
                aria-label="Clear filter"
                className="absolute top-1/2 right-2 -translate-y-1/2 cursor-pointer text-[var(--color-subtle)] hover:text-[var(--color-text)]"
              >
                <X size={13} />
              </button>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            <ArrowUpDown size={13} className="text-[var(--color-subtle)]" />
            <Select value={sort} onChange={(event) => setSort(event.target.value as "name" | "recent")} className="w-36">
              <option value="name">Name A–Z</option>
              <option value="recent">Recent build</option>
            </Select>
          </div>
        </Card>
      ) : null}

      {projects.isLoading ? (
        <Card className="p-4">
          <SkeletonRows rows={4} />
        </Card>
      ) : entries.length === 0 ? (
        <Card>
          <EmptyState
            icon={<FolderKanban size={22} />}
            title="No projects yet"
            description="Point Fenox at a folder holding a pubspec.yaml. The port, URLs and Android package are detected for you."
            action={
              <Button size="sm" onClick={() => setWizardOpen(true)}>
                Add your first project
              </Button>
            }
          />
        </Card>
      ) : matching.length === 0 ? (
        <Card>
          <EmptyState title="Nothing matches" description={`No project contains “${filter}”.`} />
        </Card>
      ) : (
        <div className="space-y-5">
          {section("Pinned", pinned)}
          {section("All projects", others)}

          {pinned.length === 0 ? (
            <p className="flex items-center gap-1.5 text-xs text-[var(--color-subtle)]">
              <Folder size={12} />
              Pin a project to keep it visible here — handy when sharing your screen.
            </p>
          ) : null}
        </div>
      )}

      {wizardOpen ? (
        <AddProjectWizard
          form={form}
          setForm={setForm}
          onBrowse={() => setPicking(true)}
          saving={create.isPending}
          error={(create.error as Error | null)?.message}
          onClose={() => setWizardOpen(false)}
          onSubmit={() => create.mutate()}
        />
      ) : null}

      {/* Kept a sibling of the wizard, not nested inside it, so the picker is
          always the topmost dialog. */}
      {picking ? (
        <FolderPicker
          title="Choose the project directory"
          initialPath={form.path}
          onSelect={(path, suggested) => {
            setForm((current) => ({
              ...current,
              path,
              name: current.name.trim() || suggested || "",
            }));
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
        />
      ) : null}

      {scanning ? (
        <FolderPicker
          title="Scan a folder for Flutter projects"
          onSelect={(path) => {
            setScanning(false);
            scan.mutate(path);
          }}
          onClose={() => setScanning(false)}
        />
      ) : null}

      {removeName ? (
        <Modal
          title="Remove project"
          description="The project's files on disk are not touched."
          onClose={() => setRemoveName(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setRemoveName(null)}>
                Cancel
              </Button>
              <Button variant="danger" disabled={remove.isPending} onClick={() => remove.mutate(removeName)}>
                {remove.isPending ? "Removing…" : "Remove"}
              </Button>
            </>
          }
        >
          <p className="text-sm text-[var(--color-muted)]">
            Remove <span className="font-medium text-[var(--color-text)]">{removeName}</span> from Fenox?
          </p>
        </Modal>
      ) : null}
    </div>
  );
}

/** The three answers a new project needs, in the order they are asked for. */
interface AddForm {
  name: string;
  path: string;
  api_local: string;
}

const STEPS = ["Project name", "Project directory", "Backend link"] as const;

/**
 * Add-project wizard: name, then directory, then the backend link. Nothing
 * else, and nothing that can be worked out later. The directory step opens a
 * folder browser rather than asking for a path, and the port, remote URL and
 * package name are detected from the project instead of being asked for.
 */
function AddProjectWizard({
  form,
  setForm,
  onBrowse,
  saving,
  error,
  onClose,
  onSubmit,
}: {
  form: AddForm;
  setForm: React.Dispatch<React.SetStateAction<AddForm>>;
  onBrowse: () => void;
  saving: boolean;
  error?: string;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const [step, setStep] = useState(0);
  const canContinue = step === 0 ? form.name.trim().length > 0 : step === 1 ? form.path.trim().length > 0 : true;
  const isLast = step === STEPS.length - 1;

  return (
    <Modal title="Add project" description="Three questions. Everything else is detected." onClose={onClose}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (isLast) onSubmit();
          else if (canContinue) setStep(step + 1);
        }}
      >
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
          {STEPS.map((label, index) => (
            <li key={label} className="flex items-center gap-2">
              <span
                className={cn(
                  "flex h-5 w-5 items-center justify-center rounded-full border text-[11px]",
                  index === step
                    ? "border-[var(--color-accent)] text-[var(--color-accent)]"
                    : index < step
                      ? "border-[var(--color-success)]/60 text-[var(--color-success)]"
                      : "border-[var(--color-border)] text-[var(--color-muted)]",
                )}
              >
                {index < step ? "✓" : index + 1}
              </span>
              <span className={index === step ? "text-[var(--color-text)]" : "text-[var(--color-muted)]"}>
                {label}
              </span>
              {index < STEPS.length - 1 ? <span className="text-[var(--color-border)]">—</span> : null}
            </li>
          ))}
        </ol>

        {step === 0 ? (
          <Field label="Project name" hint="Lowercase; used as the id everywhere.">
            <Input
              autoFocus
              value={form.name}
              onChange={(event) => setForm({ ...form, name: event.target.value })}
              placeholder="my-app"
            />
          </Field>
        ) : null}

        {step === 1 ? (
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium tracking-wide text-[var(--color-muted)] uppercase">
              Project directory
            </span>
            <div className="flex gap-2">
              <Input
                value={form.path}
                onChange={(event) => setForm({ ...form, path: event.target.value })}
                placeholder="~/Projects/my-app"
                aria-label="Project directory"
              />
              <Button type="button" variant="secondary" className="shrink-0" onClick={onBrowse}>
                <Folder size={14} />
                Browse
              </Button>
            </div>
            <p className="text-xs text-[var(--color-subtle)]">
              The folder holding pubspec.yaml. Picking it can fill in the name for you.
            </p>
          </div>
        ) : null}

        {step === 2 ? (
          <Field label="Backend link" hint="Used for local runs. Leave blank to detect it.">
            <Input
              autoFocus
              value={form.api_local}
              onChange={(event) => setForm({ ...form, api_local: event.target.value })}
              placeholder="http://localhost:1991/api"
            />
          </Field>
        ) : null}

        <ErrorText>{error}</ErrorText>

        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="ghost" onClick={step === 0 ? onClose : () => setStep(step - 1)}>
            {step === 0 ? "Cancel" : "Back"}
          </Button>
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-[var(--color-subtle)]">
              {step + 1} / {STEPS.length}
            </span>
            <Button type="submit" disabled={saving || !canContinue}>
              {isLast ? (saving ? "Adding…" : "Add project") : "Next"}
            </Button>
          </div>
        </div>
      </form>
    </Modal>
  );
}
