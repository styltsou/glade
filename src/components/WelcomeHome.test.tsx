import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useStore } from "@/store";
import { TooltipProvider } from "@/components/ui/tooltip";
import { WelcomeHome } from "./WelcomeHome";

const initial = useStore.getState();
afterEach(() => { useStore.setState(initial, true); vi.unstubAllGlobals(); });

it("leaves hidden PDFs out of recent files without forgetting them", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const entry = (path: string) => ({ path, name: path.split("/").pop()!, exists: true });
  const home = { pinned_folders: [], recent_folders: [entry("/scans.pdf")], recent_files: [entry("/n/paper.pdf"), entry("/n/a.md")] };
  useStore.setState({ home, showPdfs: false });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><WelcomeHome /></TooltipProvider>));
  const names = () => [...host.querySelectorAll("section .font-medium.truncate")].map((el) => el.textContent);
  expect(names()).toEqual(["scans.pdf", "a.md"]);
  expect(useStore.getState().home).toBe(home);
  await act(async () => useStore.getState().setShowPdfs(true));
  expect(names()).toEqual(["scans.pdf", "paper.pdf", "a.md"]);
  act(() => root.unmount());
});

it("draws the open buttons in the picked icon style", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  useStore.setState({ home: { pinned_folders: [], recent_folders: [], recent_files: [] }, iconStyle: "rich" });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><WelcomeHome /></TooltipProvider>));
  const kinds = () => [...host.querySelectorAll("button [data-kind]")].map((el) => el.getAttribute("data-kind"));
  expect(kinds()).toEqual(["folder", "note"]);
  await act(async () => useStore.setState({ iconStyle: "minimal" }));
  expect(kinds()).toEqual([]);
  expect(host.querySelector(".lucide-folder-open")).not.toBeNull();
  expect(host.querySelector(".lucide-file-text")).not.toBeNull();
  act(() => root.unmount());
});
