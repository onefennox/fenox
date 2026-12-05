import { useEffect, useRef, useState } from "react";

import type { Build } from "@/api/types";
import { cn } from "@/lib/format";

/** Stream a build transcript, including the replay sent when the socket opens. */
export function useBuildLog(buildId: string | null, onFinished: () => void) {
  const [lines, setLines] = useState<string[]>([]);
  const [done, setDone] = useState(false);
  const [exitStatus, setExitStatus] = useState<Build["status"] | null>(null);
  const finished = useRef(onFinished);
  finished.current = onFinished;

  useEffect(() => {
    if (!buildId) {
      setLines([]);
      setDone(false);
      setExitStatus(null);
      return;
    }
    setLines([]);
    setDone(false);
    setExitStatus(null);
    const protocol = window.location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${protocol}://${window.location.host}/ws/builds/${encodeURIComponent(buildId)}`);

    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data) as { type: string; line?: string; status?: Build["status"] };
        if (message.type === "log" && message.line !== undefined) {
          setLines((current) =>
            current.length > 5000 ? [...current.slice(-4000), message.line!] : [...current, message.line!],
          );
        } else if (message.type === "exit") {
          setDone(true);
          if (message.status) setExitStatus(message.status);
          finished.current();
        }
      } catch {
        // Ignore malformed frames; the next valid frame can still arrive.
      }
    };
    socket.onerror = () => setDone(true);
    return () => socket.close();
  }, [buildId]);

  return { lines, done, exitStatus };
}

export function BuildLogView({ lines, className }: { lines: string[]; className?: string }) {
  const ref = useRef<HTMLPreElement>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const atBottom = node.scrollHeight - node.scrollTop - node.clientHeight < 80;
    if (atBottom) node.scrollTop = node.scrollHeight;
  }, [lines]);

  return (
    <pre
      ref={ref}
      className={cn(
        "scroll-thin overflow-auto rounded-[var(--radius-md)] border border-[var(--color-border)] bg-[var(--color-surface)] p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-[var(--color-muted)]",
        className,
      )}
    >
      {lines.length ? lines.join("\n") : "Waiting for output…"}
    </pre>
  );
}
