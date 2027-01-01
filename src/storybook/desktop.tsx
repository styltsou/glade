import { useLayoutEffect, useState, type ReactNode } from "react";
import type { Decorator } from "@storybook/react-vite";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { Lightbox } from "@/components/Lightbox";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useStore } from "@/store";

/** What the desktop side says in a story. Where it says nothing (undefined), .storybook/mocks/tauri.ts does. */
export interface Desktop {
  invoke: (command: string, args: any) => unknown;
  convertFileSrc?: (path: string) => string;
}

const own = globalThis as { __gladeDesktop?: Desktop };

/** Give a story its own desktop side and state. Returns what takes them away. */
export function giveDesktop(desktop: Desktop, state: Partial<ReturnType<typeof useStore.getState>>): () => void {
  const before = useStore.getState();
  own.__gladeDesktop = desktop;
  useStore.setState({ target: { kind: "folder", path: "/home/me/Notes" }, homeDir: "/home/me", ...state });
  return () => {
    delete own.__gladeDesktop;
    useStore.setState(before, true);
  };
}

/**
 * Start something before a story is drawn, and end it when the story closes. Not its `beforeEach`:
 * that runs again when the mode or theme is switched, and would undo what was clicked.
 */
export const whileOpen = <Args,>(start: (args: Args) => () => void): Decorator => (Story, { args, id }) => (
  <While key={id} start={() => start(args as Args)}><Story /></While>
);
function While({ start, children }: { start: () => () => void; children: ReactNode }) {
  const [end] = useState(start);
  useLayoutEffect(() => end, [end]);
  return children;
}

/** What the app has one of, for all it shows. */
export const withAppParts: Decorator = (Story, { globals }) => (
  <TooltipProvider>
    <Story />
    <Toaster theme={globals.mode === "light" ? "light" : "dark"} />
    <ConfirmDialog />
    <Lightbox />
  </TooltipProvider>
);

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Presses its way to the screen. */
export async function pressThrough(press: string[] = []) {
  const find = (label: string) => [...document.querySelectorAll<HTMLElement>("button")]
    .find((entry) => !entry.closest("[inert]") && (entry.getAttribute("aria-label") ?? entry.textContent ?? "").startsWith(label));
  for (const label of press) {
    for (let i = 0; i < 40 && !find(label); i++) await wait(100);
    await wait(350);
    const button = find(label);
    if (!button) throw new Error(`There is no button “${label}” to press`);
    // A menu opens as it is pressed down.
    button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" }));
    button.click();
  }
}
