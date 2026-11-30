import React from "react";
import ReactDOM from "react-dom/client";
import { HashRouter, Navigate, Route, Routes } from "react-router-dom";
import "./index.css";
import { AppShell } from "./components/AppShell";
import { AuthProvider } from "./components/AuthProvider";
import { RequireAuth } from "./components/RequireAuth";
import { isAnyRunning } from "./lib/processor";
import { HistoryPage } from "./pages/HistoryPage";
import { ResultPage } from "./pages/ResultPage";
import { StatusPage } from "./pages/StatusPage";
import { UploadPage } from "./pages/UploadPage";

// Transskriberingen kører i fanen — advar, hvis den lukkes midt i behandlingen.
window.addEventListener("beforeunload", (e) => {
  if (isAnyRunning()) e.preventDefault();
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AuthProvider>
      <HashRouter>
        <AppShell>
          <RequireAuth>
            <Routes>
              <Route path="/" element={<UploadPage />} />
              <Route path="/jobs/:id/status" element={<StatusPage />} />
              <Route path="/jobs/:id" element={<ResultPage />} />
              <Route path="/historik" element={<HistoryPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </RequireAuth>
        </AppShell>
      </HashRouter>
    </AuthProvider>
  </React.StrictMode>,
);
