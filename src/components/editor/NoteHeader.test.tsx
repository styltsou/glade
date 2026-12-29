import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { NoteHeader } from "./NoteHeader";

vi.mock("@/components/Breadcrumbs", () => ({ Breadcrumbs: () => null }));

it("has a button for the table of contents only where there can be one", () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  const contents = () => host.querySelector(".lucide-book-open");
  const show = (onToggleToc?: () => void) => act(() => root.render(<TooltipProvider><NoteHeader notePath="a.md" noteTitle="a" saveStatus="idle" onToggleToc={onToggleToc} /></TooltipProvider>));
  show(() => {});
  expect(contents()).not.toBeNull();
  // A board.
  show();
  expect(contents()).toBeNull();
  act(() => root.unmount());
});
