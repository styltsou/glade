import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  target: { kind: "folder", path: "/notes" },
  entries: [{ path: "projects/Launch.md", name: "Launch", is_dir: false, modified: null }],
  openNote: vi.fn(),
}));
vi.mock("@/store", () => ({ useStore: { getState: () => state } }));
import { AssistantMarkdown } from "./AssistantMarkdown";

const host = document.createElement("div");
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); state.openNote.mockClear(); vi.unstubAllGlobals(); });

it("opens cited notes in the current root without activating external or escaping links", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => root.render(<AssistantMarkdown text={'[Launch](projects/Launch.md) [Absolute](/notes/projects/Launch.md) [Outside](../secret.md) [Encoded](%2e%2e/secret.md) [Web](https://example.com)'} />));
  const buttons = [...host.querySelectorAll<HTMLButtonElement>("button[data-note-link]")];
  expect(buttons.map((button) => button.textContent)).toEqual(["Launch", "Absolute"]);
  await act(async () => buttons[0].click());
  expect(state.openNote).toHaveBeenCalledWith("projects/Launch.md");
  expect(host.querySelectorAll("a")).toHaveLength(0);
});
