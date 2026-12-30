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

it("keeps a board's details in the header", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const details = () => host.querySelector<HTMLButtonElement>('button[aria-label="Note details"]');
  const show = (board?: boolean) => act(() => root.render(
    <TooltipProvider>
      <NoteHeader notePath="a.md" noteTitle="a" saveStatus="idle" board={board} updated="2026-12-30T10:00:00Z" />
    </TooltipProvider>,
  ));
  show(true);
  expect(details()).not.toBeNull();
  await act(async () => details()!.click());
  expect(details()!.className).toContain("text-primary");
  expect(document.body.textContent).toContain("Last edited");
  expect(document.body.textContent).toContain("Tags");
  // A note keeps its tags and properties under its title.
  show(false);
  expect(details()).toBeNull();
  act(() => root.unmount());
  host.remove();
});
