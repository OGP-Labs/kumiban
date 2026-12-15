// SPDX-License-Identifier: FSL-1.1-MIT
// Kumiban web app entry (React + react-router). Styles: tokens.css via base.css, self-hosted fonts.
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./ui/styles/fonts.css";
import "./ui/styles/base.css";
import "./ui/auth.css";
import "./ui/shell.css";
import "./ui/notifications.css";
import "./ui/board.css";
import "./ui/styles/polish.css";
import "./ui/settings.css";
import { initialTheme } from "./ui/lib/theme.ts";
import { App } from "./integration/app.tsx";

initialTheme();
// the installed app shows /offline when it opens without a connection (src/server/offline.ts)
if (import.meta.env.PROD && "serviceWorker" in navigator) void navigator.serviceWorker.register("/sw.js").catch(() => {});
createRoot(document.getElementById("root") as HTMLElement).render(<StrictMode><App /></StrictMode>);
