import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ExternalLink, Link2, RefreshCw, RotateCw, Square, TerminalSquare } from "lucide-react";
import { useCallback, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";

import { controlRun, getRun, keys, startRun } from "@/api/queries";
import type { Run } from "@/api/types";
import { RunTerminal } from "@/components/RunTerminal";
import { Badge, Button, Card, Skeleton, Tooltip } from "@/components/ui";
import { timeAgo } from "@/lib/format";
import { toast } from "@/lib/toast";

const ACTIVE = new Set(["starting", "building", "installing", "running", "restarting", "stopping"]);

function statusTone(status: string): "default" | "accent" | "warn" | "success" | "danger" {
  if (status === "running" || status === "starting" || status === "building" || status === "installing") return "accent";
  if (status === "restarting") return "warn";
  if (status === "finished") return "success";
  if (status === "crashed" || status === "lost" || status === "failed") return "danger";
  if (status === "stopping") return "warn";
  return "default";
}

/** The stages a launch goes through, in the words a non-developer understands. */
function stages(run: Run): { label: string; at: number }[] {
  if (run.launch === "attach") {
    return [
      { label: "Connect to the app", at: 0 },
      { label: "Running", at: 1 },
    ];
  }
  return [
    { label: "Build", at: 0 },
    { label: "Upload", at: 1 },
    { label: "Install", at: 2 },
    { label: "Launch", at: 3 },
    { label: "Running", at: 4 },
  ];
}

function currentStage(run: Run): number {
  switch (run.status) {
    case "building":
      return 0;
    case "installing":
      return 2;
    case "starting":
      return 3;
    case "running":
    case "restarting":
      return run.launch === "attach" ? 1 : 4;
    default:
      return -1;
  }
}

function StageBar({ run }: { run: Run }) {
  const list = stages(run);
  const active = currentStage(run);
  const ended = !ACTIVE.has(run.status);
  return (
    <ol className="flex flex-wrap items-center gap-1.5">
      {list.map((stage, index) => {
        const done = active > stage.at || (ended && run.status === "finished" && active === -1);
        const current = active === stage.at && !ended;
        return (
          <li key={stage.label} className="flex items-center gap-1.5">
            <span
              className={[
                "rounded-full border px-2.5 py-1 text-[11px]",
                current
                  ? "border-[var(--color-accent)]/60 bg-[var(--color-accent-soft)] text-[var(--color-accent)]"
                  : done
                    ? "border-[var(--color-border)] bg-[var(--color-surface)] text-[var(--color-text)]"
                    : "border-[var(--color-border)] text-[var(--color-subtle)]",
              ].join(" ")}
            >
              {stage.label}
            </span>
            {index < list.length - 1 ? <span className="text-[10px] text-[var(--color-subtle)]">→</span> : null}
          </li>
        );
      })}
    </ol>
  );
}

export function RunPage() {
  const { id = "" } = useParams();
  const runId = decodeURIComponent(id);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [live, setLive] = useState<Partial<Run>>({});
  const [showTerminal, setShowTerminal] = useState(true);

  const run = useQuery({
    queryKey: keys.run(runId),
    queryFn: () => getRun(runId),
    refetchInterval: (query) => (ACTIVE.has((query.state.data as Run | undefined)?.status ?? "") ? 3000 : false),
  });

  const control = useMutation({
    mutationFn: (action: "reload" | "restart" | "stop") => controlRun(runId, action),
    onSuccess: (_result, action) => {
      toast.info(
        action === "stop" ? "Stopping…" : action === "reload" ? "Updating the app…" : "Restarting the app…",
        action === "restart" ? "A full restart can take a few minutes on a slow phone." : undefined,
      );
      queryClient.invalidateQueries({ queryKey: keys.run(runId) });
      queryClient.invalidateQueries({ queryKey: keys.runs });
    },
    onError: (error: Error) => toast.error("That did not work", error.message),
  });

  const onStatus = useCallback((message: Partial<Run> & { type?: string }) => {
    const { type, ...rest } = message;
    if (type === "status" || type === "exit") {
      setLive((previous) => ({ ...previous, ...rest }));
    }
  }, []);

  const attach = useMutation({
    mutationFn: (run: Run) => startRun(run.project, run.device, run.mode, "0.0.0.0", 8090, [], "attach"),
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: keys.runs });
      navigate(`/runs/${encodeURIComponent(created.id)}`);
    },
    onError: (error: Error) => toast.error("Could not attach", error.message),
  });

  if (run.isLoading) {
    return (
      <Card className="space-y-3 p-4">
        <Skeleton className="h-4 w-52" />
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-[520px] w-full" />
      </Card>
    );
  }
  if (run.error || !run.data) {
    return <p className="text-sm text-[var(--color-danger)]">{(run.error as Error | null)?.message ?? "Run not found."}</p>;
  }

  const merged = { ...run.data, ...live } as Run;
  const active = ACTIVE.has(merged.status);

  return (
    <div className="space-y-3">
      <div>
        <Link
          to="/runs"
          className="inline-flex items-center gap-1 text-xs text-[var(--color-muted)] transition-colors hover:text-[var(--color-text)]"
        >
          <ChevronLeft size={13} />
          Runs
        </Link>
        <div className="mt-1.5 flex flex-wrap items-center gap-2.5">
          <h1 className="text-lg font-semibold tracking-tight">
            {merged.project} <span className="font-normal text-[var(--color-muted)]">on</span> {merged.device}
          </h1>
          <Badge tone={statusTone(merged.status)}>{merged.status}</Badge>
          <Badge>{merged.mode}</Badge>
          <span className="tnum text-xs text-[var(--color-subtle)]">started {timeAgo(merged.started_at)}</span>
          {merged.devtools ? (
            <a
              href={merged.devtools}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 text-xs text-[var(--color-accent)] hover:underline"
            >
              <ExternalLink size={12} />
              DevTools
            </a>
          ) : null}
        </div>
        {merged.reason ? <p className="mt-1 text-xs text-[var(--color-muted)]">{merged.reason}</p> : null}
      </div>

      <Card className="space-y-3 p-3">
        <StageBar run={merged} />
        {merged.progress ? (
          <p className="text-xs text-[var(--color-text)]">{merged.progress}</p>
        ) : merged.status === "running" ? (
          <p className="text-xs text-[var(--color-muted)]">
            The app is running. Edit your code, then press <span className="text-[var(--color-text)]">Update app</span> to
            see the change without reinstalling.
          </p>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <Tooltip label="Hot reload: pushes your latest code to the running app. Seconds.">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => control.mutate("reload")}
              disabled={!active || control.isPending}
            >
              <RefreshCw size={13} />
              Update app
            </Button>
          </Tooltip>
          <Tooltip label="Hot restart: rebuilds the app state. Can take minutes on a slow phone.">
            <Button
              size="sm"
              variant="secondary"
              onClick={() => control.mutate("restart")}
              disabled={!active || control.isPending}
            >
              <RotateCw size={13} />
              Restart app
            </Button>
          </Tooltip>
          <Button size="sm" variant="danger" onClick={() => control.mutate("stop")} disabled={!active || control.isPending}>
            <Square size={13} />
            Stop
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setShowTerminal((value) => !value)}>
            <TerminalSquare size={13} />
            {showTerminal ? "Hide details" : "Show details"}
          </Button>
          {!active ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => attach.mutate(merged)}
                disabled={attach.isPending}
                title="Connect to the app already installed on the phone. No upload; reload works, restart does not."
              >
                <Link2 size={13} />
                Attach without reinstall
              </Button>
              <Link to={`/projects/${encodeURIComponent(merged.project)}`} className="text-xs text-[var(--color-accent)] hover:underline">
                Run it again
              </Link>
            </>
          ) : null}
        </div>
      </Card>

      {showTerminal ? (
        <Card className="h-[calc(100vh-18rem)] min-h-[320px] overflow-hidden p-1.5">
          <RunTerminal runId={runId} onStatus={onStatus} />
        </Card>
      ) : null}
    </div>
  );
}
