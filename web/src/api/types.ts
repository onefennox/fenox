export interface AuthState {
  configured: boolean;
  authenticated: boolean;
}

export type DeviceType = "usb" | "emulator" | "wireless";

export interface Device {
  id: string;
  type: DeviceType;
  model?: string | null;
  serial?: string | null;
  ip?: string | null;
  port?: string | null;
  disabled: boolean;
  online: boolean;
}

export interface PendingDevice {
  id: string;
  state: "unauthorized" | "offline";
}

export interface DeviceList {
  devices: Device[];
  pending: PendingDevice[];
}

export interface DiscoverResult {
  added: string[];
  pending: { ip: string; port: string }[];
  devices: Device[];
}

export interface Telemetry {
  battery: string;
  charging: boolean | null;
  screen: string;
  android: string;
  storage: string;
  app: string;
  model: string;
}

export interface SystemInfo {
  version: string;
  python: string;
  platform: { linux: boolean; macos: boolean; wsl: boolean };
  adb: { windows_exe: string | null; server_port: number };
  data_dir: string;
  reach: string;
  port: number;
}

export interface SessionSummary {
  id: string;
  project: string;
  device: string;
  status: string;
}

export interface DeviceEvent {
  type: "devices";
  devices: Device[];
  pending: PendingDevice[];
  sessions: SessionSummary[];
}

export interface Project {
  path: string;
  /** Shown first, and stays visible when the project list is collapsed. */
  pinned?: boolean;
  port: string;
  api_local: string;
  api_remote?: string;
  socket_local?: string;
  socket_remote?: string;
  additional_ports?: string[];
  web_hostname?: string;
  web_port?: string;
  extra_defines?: string[];
  backend?: { path: string; cmd: string };
  package?: string;
}

export type RunStatus =
  | "starting"
  | "building"
  | "installing"
  | "running"
  | "restarting"
  | "stopping"
  | "stopped"
  | "finished"
  | "failed"
  | "crashed"
  | "lost";

export interface Run {
  id: string;
  project: string;
  device: string;
  serial: string | null;
  mode: "local" | "remote";
  web_hostname?: string;
  web_port?: number;
  extra_defines?: string[];
  launch?: "run" | "attach";
  reason?: string;
  progress?: string;
  status: RunStatus;
  pid: number | null;
  vm_service: string | null;
  devtools: string | null;
  exit_code: number | null;
  started_at: string;
  ended_at: string | null;
}

export interface Thread {
  thread_id: string;
  address: string;
  label: string;
  date: string;
  when: string;
  count: string;
  unread: number;
  snippet: string;
}

export interface Message {
  id: string;
  address: string;
  label: string;
  when: string;
  date: string;
  direction: string;
  read: boolean;
  body: string;
}

export interface Call {
  id: string;
  number: string;
  label: string;
  when: string;
  date: string;
  kind: string;
  duration: string;
  new: boolean;
}

export interface Contact {
  id: string;
  name: string;
  number: string;
}

export interface Calendar {
  id: string;
  name: string;
  account: string;
}

export interface CalendarEvent {
  id: string;
  title: string;
  when: string;
  begin: string;
  end: string;
  all_day: boolean;
  where: string;
  calendar_id: string;
}

export interface DeviceInfo {
  props: Record<string, string>;
  battery: Record<string, string>;
  storage: string;
}

export interface FileEntry {
  name: string;
  path: string;
  type: "dir" | "file" | "link";
  size: number;
  modified: string;
  mode: string;
  owner: string;
  group: string;
}

export interface FileList {
  path: string;
  parent: string;
  entries: FileEntry[];
}

/** One subdirectory offered by the host folder picker. */
export interface HostDir {
  name: string;
  path: string;
  /** True when this directory is a Flutter app root (pubspec.yaml + android/). */
  flutter: boolean;
}

export interface DirQuick {
  label: string;
  path: string;
}

/** A directory listing of the host machine, for choosing a folder. */
export interface DirListing {
  path: string;
  parent: string | null;
  dirs: HostDir[];
  truncated: boolean;
  /** True when the listed directory is itself a Flutter app root. */
  flutter: boolean;
  /** A project name derived from this folder; present for Flutter app roots. */
  suggested_name?: string;
  quick: DirQuick[];
}

export interface Settings {
  reach: string;
  reach_label: string;
  reach_levels: { id: string; label: string }[];
  port: number;
  remote_domain: string;
  flutter_path: string;
  adb_path: string;
  projects_dir: string;
  urls: string[];
  notes: string[];
  token: string | null;
  restart_required: boolean;
}

export interface ToolCheck {
  name: string;
  purpose: string;
  present: boolean;
  version: string;
  path: string;
  required: boolean;
  installable: boolean;
  requires_sudo: boolean;
  manual: string | null;
}

export interface DoctorReport {
  platform: { linux: boolean; wsl: boolean; macos: boolean };
  adb: {
    windows_exe: string | null;
    server_port: number;
    active_port?: number | null;
    version?: string | null;
  };
  tools: ToolCheck[];
  notes: { tone: string; text: string }[];
  findings?: ConnectionFinding[];
  connected?: string[];
  ok?: boolean;
  required_missing?: string[];
}

export interface ToolsReport {
  os: string;
  adb: {
    client: string | null;
    server: string | null;
    candidates: string[];
    env: Record<string, string | null>;
    port?: number;
    detected_port?: number | null;
  };
  flutter: { path: string | null; candidates: string[]; env: Record<string, string | null> };
  scrcpy: { binary: string | null; version: string | null; server: string | null };
}

/** One connection problem, with the remedy attached. */
export interface ConnectionFinding {
  id: string;
  severity: "error" | "warn" | "info";
  title: string;
  detail: string;
  /** The exact command that fixes it, when a command is what is needed. */
  fix: string | null;
  /** True when Fenox can run `fix` itself, without administrator rights. */
  auto: boolean;
  scope: string | null;
  /** Further steps to run after `fix`, in order. */
  also: string[];
  /** Where the commands have to be run when that is not the current shell. */
  runs_in: "here" | "windows";
}

export interface MdnsService {
  kind: "pairing" | "connect" | "legacy";
  ip: string;
  port: string;
  name: string;
}

export interface ConnectionReport {
  findings: ConnectionFinding[];
  wireless: { pairing: MdnsService[]; connect: MdnsService[] };
  usbipd: { relevant: boolean; installed: boolean; version: string };
  adb_version: string;
}

/** One build run and the artifact it produced. */
export interface Build {
  id: string;
  project: string;
  kind: string;
  label: string;
  status: "running" | "succeeded" | "failed" | "cancelled";
  started_at: string;
  ended_at: string;
  exit_code: number | null;
  artifact: string;
  artifact_name: string;
  artifact_size: number;
  artifact_sha256: string;
  error: string;
  path: string;
  /** False for an AAB, which is a Play upload rather than something a phone installs. */
  installable: boolean;
  config?: {
    mode: "local" | "remote";
    api_url: string;
    socket_url: string;
    extra_defines: string[];
  };
}

export interface BuildKind {
  id: string;
  label: string;
  hint: string;
  mode: "local" | "remote";
  installable: boolean;
}

export interface BuildList {
  builds: Build[];
  kinds: BuildKind[];
}

export interface QualityAction {
  id: string;
  label: string;
  hint: string;
}

export interface QualityResult {
  action: string;
  ok: boolean;
  output: string;
  seconds: number;
}

export interface ProjectEntry {
  name: string;
  path: string;
  dir: boolean;
  size: number;
}

export interface ProjectTree {
  path: string;
  parent: string;
  root: string;
  entries: ProjectEntry[];
}

export interface ActivityItem {
  kind: "build" | "run" | "device";
  id: string;
  title: string;
  detail: string;
  status: string;
  at: string;
  href: string;
}

export interface ActivityFeed {
  items: ActivityItem[];
  devices: ActivityItem[];
}

export interface Capture {
  name: string;
  kind: string;
  path: string;
  size: number;
  at: string;
}

export interface CaptureList {
  directory: string;
  captures: Capture[];
}
