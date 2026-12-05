import { useQuery } from "@tanstack/react-query";
import { lazy, useCallback, useState } from "react";
import { Navigate, Route, Routes } from "react-router-dom";

import { getAuth, keys } from "@/api/queries";
import { AppShell } from "@/components/AppShell";
import { Spinner } from "@/components/ui";
import { ActiveDeviceProvider } from "@/hooks/useActiveDevice";
import { useDeviceEvents } from "@/hooks/useDeviceEvents";
import { LiveContext } from "@/hooks/useLive";
import { LoginPage } from "@/pages/Login";
import { SetupPage } from "@/pages/Setup";

// Route pages load on demand, keeping the first paint focused on the shell and
// the page actually being opened.
const DashboardPage = lazy(() => import("@/pages/Dashboard").then((module) => ({ default: module.DashboardPage })));
const DevicesPage = lazy(() => import("@/pages/Devices").then((module) => ({ default: module.DevicesPage })));
const DeviceDetailPage = lazy(() => import("@/pages/DeviceDetail").then((module) => ({ default: module.DeviceDetailPage })));
const ConnectPage = lazy(() => import("@/pages/Connect").then((module) => ({ default: module.ConnectPage })));
const ProjectsPage = lazy(() => import("@/pages/Projects").then((module) => ({ default: module.ProjectsPage })));
const ProjectDetailPage = lazy(() => import("@/pages/ProjectDetail").then((module) => ({ default: module.ProjectDetailPage })));
const BuildsPage = lazy(() => import("@/pages/Builds").then((module) => ({ default: module.BuildsPage })));
const RunsPage = lazy(() => import("@/pages/Runs").then((module) => ({ default: module.RunsPage })));
const RunPage = lazy(() => import("@/pages/Run").then((module) => ({ default: module.RunPage })));
const SystemPage = lazy(() => import("@/pages/System").then((module) => ({ default: module.SystemPage })));
const SettingsPage = lazy(() => import("@/pages/Settings").then((module) => ({ default: module.SettingsPage })));

export default function App() {
  const auth = useQuery({ queryKey: keys.auth, queryFn: getAuth });
  const [live, setLive] = useState(false);
  const handleConnection = useCallback((connected: boolean) => setLive(connected), []);
  useDeviceEvents(Boolean(auth.data?.authenticated), handleConnection);

  if (auth.isLoading) {
    return (
      <div className="grid min-h-full place-items-center">
        <Spinner label="Starting Fenox" />
      </div>
    );
  }
  if (auth.error) {
    return (
      <div className="grid min-h-full place-items-center p-6 text-sm text-red-400">
        Cannot reach the Fenox hub.
      </div>
    );
  }
  if (!auth.data?.configured) {
    return <SetupPage />;
  }
  if (!auth.data.authenticated) {
    return <LoginPage />;
  }

  return (
    <LiveContext.Provider value={live}>
      <ActiveDeviceProvider>
        <Routes>
        <Route element={<AppShell />}>
          <Route index element={<DashboardPage />} />
          <Route path="devices" element={<DevicesPage />} />
          <Route path="devices/:id" element={<DeviceDetailPage />} />
          <Route path="connect" element={<ConnectPage />} />
          <Route path="projects" element={<ProjectsPage />} />
          <Route path="projects/:name" element={<ProjectDetailPage />} />
          <Route path="builds" element={<BuildsPage />} />
          <Route path="runs" element={<RunsPage />} />
          <Route path="runs/:id" element={<RunPage />} />
          <Route path="system" element={<SystemPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </ActiveDeviceProvider>
    </LiveContext.Provider>
  );
}
