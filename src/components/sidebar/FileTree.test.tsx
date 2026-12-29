import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FileTree } from "./FileTree";

const initial = useStore.getState();
afterEach(() => { useStore.setState(initial, true); vi.unstubAllGlobals(); });

it("hides PDFs but keeps the folder that only holds them", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const file = (path: string, children?: any[]): any => ({ id: path, name: path, path, is_dir: !!children, children: children ?? [], modified: null, created_at: null, tags: [] });
  useStore.setState({ isVaultLoading: false, entries: [file("papers", [file("papers/x.pdf")]), file("a.md"), file("b.pdf")], expandedFolders: ["papers"], showPdfs: false });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><FileTree /></TooltipProvider>));
  expect(host.textContent).toContain("papers");
  expect(host.textContent).not.toContain(".pdf");
  await act(async () => useStore.getState().setShowPdfs(true));
  expect(host.textContent).toContain("x.pdf");
  expect(host.textContent).toContain("b.pdf");
  act(() => root.unmount());
});
