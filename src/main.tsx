import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./index.css";
// Initialize store mode on top level
import "./store";
import { ThemeProvider } from "./components/ThemeProvider";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { CrashScreen } from "./components/CrashScreen";
import { initMermaid } from "./lib/mermaid";
import { checkForUpdates } from "./lib/updater";

// Initialize mermaid rendering engine
initMermaid();

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ErrorBoundary fallback={(error) => <CrashScreen error={error} />}>
      <ThemeProvider>
        <App />
      </ThemeProvider>
    </ErrorBoundary>
  </React.StrictMode>,
);

// Quietly look for a newer release after startup settles.
setTimeout(() => void checkForUpdates(), 5000);
