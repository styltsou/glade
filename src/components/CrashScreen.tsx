import { useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { WindowResizeHandles } from "@/components/WindowResizeHandles";
import { showWindowOnce } from "@/lib/showWindow";
import { useStore } from "@/store";

/**
 * In place of the whole app when it fails to draw, which would otherwise leave an empty window that can't even be
 * closed. By now the editor has saved what was typed: it does as it goes away.
 */
export function CrashScreen({ error }: { error: Error | null }) {
  useEffect(() => void showWindowOnce(), []);

  const reload = () => window.location.reload();
  // For when what is open is what fails: a reload would only open it again.
  const goHome = () => useStore.getState().closeTarget().catch(() => {}).finally(reload);

  return (
    <main className="app-frame flex h-screen w-full flex-col overflow-hidden bg-background text-foreground">
      <div
        className="flex h-10 shrink-0 items-center justify-end px-1.5"
        onMouseDown={(event) => {
          if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return;
          event.preventDefault();
          void getCurrentWindow().startDragging();
        }}
      >
        <Button variant="ghost" size="icon-sm" aria-label="Close" className="text-muted-foreground hover:text-foreground" onClick={() => void getCurrentWindow().close()}><X /></Button>
      </div>
      <div role="alert" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 px-6 pb-10 text-center">
        <div>
          <p className="text-lg font-medium">Something went wrong</p>
          <p className="mt-1 text-sm text-muted-foreground">Glade couldn't show this window. Reloading usually fixes it.</p>
        </div>
        {error?.message && <p className="max-h-32 max-w-md overflow-y-auto rounded-lg bg-foreground/[0.04] px-3 py-2 font-mono text-xs leading-[1.5] break-words text-muted-foreground select-text">{error.message}</p>}
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void goHome()}>Go to Home</Button>
          <Button autoFocus onClick={reload}>Reload</Button>
        </div>
      </div>
      <WindowResizeHandles />
    </main>
  );
}
