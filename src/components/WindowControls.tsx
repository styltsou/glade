import type { ReactNode } from "react";
import { Minus, X } from "lucide-react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Tip } from "@/components/ui/tooltip";
import { isLinux, isWindows } from "@/lib/keybindings";
import { cn } from "@/lib/utils";

const appWindow = getCurrentWindow();

/**
 * How each system draws them: `round` with a soft fill as in GNOME's own windows, `flat` and up to
 * the window's corner as in Windows, or like Glade's other buttons.
 */
const LOOK = isLinux() ? "round" : isWindows() ? "flat" : "plain";

/** What they take up at the window's right end, in px, with the space before and after them. */
export const CONTROLS_WIDTH = LOOK === "flat" ? 3 * 46 + 4 : 3 * 32 + 2 * 4 + 4 + 4;
/** The space after them, in px: flat ones end where the window does. */
export const CONTROLS_END = LOOK === "flat" ? 0 : 4;

/** Minimize, maximize and close. They keep working while a modal is open. */
export function WindowControls({ maximized }: { maximized: boolean }) {
  return (
    <div data-window-controls className={cn("flex shrink-0 items-center", LOOK === "flat" ? "h-full" : "gap-1")}>
      <Control label="Minimize" onClick={() => appWindow.minimize()}>
        {LOOK === "flat" ? <Glyph d="M0 5.5h10" /> : <Minus className={LOOK === "round" ? "size-3.5" : "size-4"} />}
      </Control>
      <Control label={maximized ? "Restore" : "Maximize"} onClick={() => appWindow.toggleMaximize()}>
        {LOOK === "flat"
          ? <Glyph d={maximized ? "M.5 2.5h7v7h-7zM2.5 2.5v-2h7v7h-2" : "M.5.5h9v9h-9z"} />
          : <Glyph size={8} d={maximized ? "M.5 2.5h5v5h-5zM2.5 2.5v-2h5v5h-2" : "M.5.5h7v7h-7z"} />}
      </Control>
      <Control label="Close" danger onClick={() => appWindow.close()}>
        {LOOK === "flat" ? <Glyph d="M.5.5l9 9M9.5.5l-9 9" /> : <X className={LOOK === "round" ? "size-3.5" : "size-4"} />}
      </Control>
    </div>
  );
}

function Control({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <Tip label={label} align={danger ? "end" : undefined}>
      <button
        onClick={onClick}
        aria-label={label}
        className={cn(
          "flex items-center justify-center transition-colors",
          LOOK === "plain" && "press size-8 rounded-md text-muted-foreground",
          LOOK === "plain" && (danger ? "hover:bg-destructive hover:text-white" : "hover:bg-foreground/[0.07] hover:text-foreground active:bg-foreground/[0.12]"),
          // As large to click as Glade's other buttons: only the circle in it is smaller.
          LOOK === "round" && "press group/control size-8 rounded-full text-foreground/75 hover:text-foreground",
          // A row short of the title bar, where the pages' top edge shows.
          LOOK === "flat" && "h-[calc(100%-1px)] w-[46px] self-start text-foreground/85 duration-100 focus-visible:outline-offset-[-2px]",
          // Close has Windows' own red, and the window's corner.
          LOOK === "flat" && (danger
            ? "rounded-tr-lg hover:bg-[#c42b1c] hover:text-white active:bg-[#c42b1c]/90 [[data-maximized=true]_&]:rounded-none"
            : "hover:bg-foreground/[0.07] active:bg-foreground/[0.12]"),
        )}
      >
        {LOOK !== "round" ? children : (
          <span className={cn(
            "flex size-6 items-center justify-center rounded-full bg-foreground/[0.08] transition-colors",
            danger
              ? "group-hover/control:bg-destructive group-hover/control:text-white group-active/control:bg-destructive/85"
              : "group-hover/control:bg-foreground/[0.14] group-active/control:bg-foreground/[0.2]",
          )}>
            {children}
          </span>
        )}
      </button>
    </Tip>
  );
}

/** With lines of 1px. Windows' own are 10px; 8px goes with the icons elsewhere. */
const Glyph = ({ d, size = 10 }: { d: string; size?: number }) => (
  <svg aria-hidden width={size} height={size} viewBox={`0 0 ${size} ${size}`} fill="none" stroke="currentColor"><path d={d} /></svg>
);
