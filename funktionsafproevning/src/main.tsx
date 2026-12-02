import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter, Route, Routes, Navigate } from "react-router-dom";
import "./index.css";
import Layout from "./components/Layout";
import ProjectList from "./pages/ProjectList";
import ProjectPage from "./pages/ProjectPage";
import RoomPage from "./pages/RoomPage";
import SettingsPage from "./pages/SettingsPage";
import PlanPage from "./pages/PlanPage";
import { requestPersistentStorage } from "./lib/storage";

requestPersistentStorage();

if (import.meta.env.PROD && "serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<ProjectList />} />
          <Route path="projekt/:projectId" element={<ProjectPage />} />
          <Route path="projekt/:projectId/lokale/:roomId" element={<RoomPage />} />
          <Route path="projekt/:projectId/tegning/:planId" element={<PlanPage />} />
          <Route path="indstillinger" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  </React.StrictMode>,
);
