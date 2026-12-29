import { afterEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { FolderPlus } from "lucide-react";
import { useStore } from "@/store";
import { ActionIcon } from "./ActionIcon";

const initial = useStore.getState();
afterEach(() => useStore.setState(initial, true));

it("draws a command as an object, or as its outline with minimal icons", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<ActionIcon action="new-folder" line={FolderPlus} className="size-4" />));
  expect(host.querySelector("svg")?.getAttribute("data-action")).toBe("new-folder");
  await act(async () => useStore.setState({ iconStyle: "minimal" }));
  expect(host.querySelector("svg")?.getAttribute("class")).toContain("lucide-folder-plus");
  act(() => root.unmount());
});
