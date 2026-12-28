import { afterEach, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useStore } from "@/store";
import { FileIcon } from "./FileIcon";

const initial = useStore.getState();
afterEach(() => useStore.setState(initial, true));

it("marks boards and PDFs, going by a loaded copy over the last folder scan", async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const file = (path: string, board?: boolean) => ({ id: path, name: path, path, is_dir: false, children: [], modified: null, created_at: null, tags: [], board });
  useStore.setState({ entries: [{ ...file("d"), is_dir: true, children: [file("d/plan.md", true), file("d/was.md", true)] }] });
  const loaded = { id: "d/was.md", path: "d/was.md", title: "was", body: "", preview: "", tags: [], created: null, updated: null, properties: { status: "none" as const, yaml: "", entries: [] } };
  useStore.setState({ noteCache: { [loaded.path]: loaded } });
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => root.render(<>{["d/plan.md", "d/was.md", "a.pdf", "a.md"].map((path) => <span key={path}><FileIcon path={path} plain={false} /></span>)}</>));
  expect([...host.querySelectorAll("span")].map((span) => span.querySelector("svg")?.getAttribute("class")?.match(/lucide-(square-kanban|file-type|file-text)/)?.[1] ?? null))
    .toEqual(["square-kanban", null, "file-type", null]);
  act(() => root.unmount());
});
