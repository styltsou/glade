import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { openUrl } from "@tauri-apps/plugin-opener";

const state = vi.hoisted(() => ({
  target: { kind: "folder", path: "/notes" },
  entries: [{ path: "projects/Launch.md", name: "Launch", is_dir: false, modified: null }],
  openNote: vi.fn(),
}));
vi.mock("@/store", () => ({ useStore: { getState: () => state } }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn().mockResolvedValue(undefined) }));
import { AssistantMarkdown } from "./AssistantMarkdown";

const host = document.createElement("div");
const root = createRoot(host);
afterEach(async () => { await act(async () => root.render(null)); state.openNote.mockClear(); vi.mocked(openUrl).mockClear(); vi.unstubAllGlobals(); });

it("opens cited notes in the current root and leaves escaping paths inert", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => root.render(<AssistantMarkdown text={'[Launch](projects/Launch.md) [Absolute](/notes/projects/Launch.md) [Outside](../secret.md) [Encoded](%2e%2e/secret.md) [Web](https://example.com)'} />));
  const buttons = [...host.querySelectorAll<HTMLButtonElement>("button[data-note-link]")];
  expect(buttons.map((button) => button.textContent)).toEqual(["Launch", "Absolute"]);
  await act(async () => buttons[0].click());
  expect(state.openNote).toHaveBeenCalledWith("projects/Launch.md");
  expect(host.querySelectorAll("a")).toHaveLength(1);
  expect(host.querySelector('a')?.getAttribute("href")).toBe("https://example.com/");
});

it("opens streamed web citations and bare URLs in the browser with external styling", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => root.render(<AssistantMarkdown text="A source: [1](https://example.com/article?q=a&b=c)" />));
  const citation = host.querySelector<HTMLAnchorElement>("a.assistant-external-link")!;
  expect(citation.target).toBe("_blank");
  expect(citation.rel).toBe("noopener noreferrer");
  expect(citation.querySelector('[aria-hidden="true"]')?.textContent).toBe("↗");
  await act(async () => citation.click());
  expect(openUrl).toHaveBeenCalledWith("https://example.com/article?q=a&b=c");
  await act(async () => root.render(<AssistantMarkdown text="A source: [1](https://example.com/article?q=a&b=c). Also https://example.org/help" />));
  expect(host.querySelectorAll("a.assistant-external-link")).toHaveLength(2);
  expect(state.openNote).not.toHaveBeenCalled();
});

it("keeps unsafe schemes, unknown files, HTML and images inert", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => root.render(<AssistantMarkdown text={'[File](file:///etc/passwd) [App](custom://open) [Bad](javascript:alert(1)) [Missing](missing.md) ![Image](https://example.com/x.png) <a href="https://example.com">html</a>'} />));
  expect(host.querySelectorAll("button, img, script")).toHaveLength(0);
  expect([...host.querySelectorAll("a")].every((link) => link.protocol === "https:")).toBe(true);
  expect(openUrl).not.toHaveBeenCalled();
});

it("keeps bare Markdown filenames from becoming web domains", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  await act(async () => root.render(<AssistantMarkdown text="Read Note01.md, roadmap.markdown and draft.mdx. Source: https://example.com/" />));
  expect([...host.querySelectorAll("a")].map((link) => link.href)).toEqual(["https://example.com/"]);
});
