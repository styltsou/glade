import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { classifyLinks } from "@/lib/openLink";
import { TooltipProvider } from "@/components/ui/tooltip";
import { PaneNote } from "./extensions/PaneNote";
import { LinkInteractionPopover } from "./LinkPopover";

vi.mock("@/lib/openLink", () => ({ classifyLinks: vi.fn(), resolveTypedHref: vi.fn() }));
afterEach(() => { document.body.replaceChildren(); vi.clearAllMocks(); });

it.each([
  ["inside", "target.md", false],
  ["outside", "../target.md", false],
  ["missing", "missing.md", false],
  ["web", "https://example.com", true],
] as const)("shows the generic card for %s links: %s", async (kind, href, visible) => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div"); document.body.append(host);
  const editor = new Editor({ extensions: [StarterKit, PaneNote], content: `<p><a href="${href}">Target</a></p>` });
  (editor.storage as any).paneNote.path = "source.md";
  document.body.append(editor.view.dom);
  vi.mocked(classifyLinks).mockResolvedValue([{ kind, href, abs: kind === "web" ? null : "/notes/target.md", rel: kind === "inside" ? "target.md" : null }]);
  const root = createRoot(host);
  act(() => root.render(<TooltipProvider><LinkInteractionPopover editor={editor} /></TooltipProvider>));
  await act(async () => {
    editor.view.dom.querySelector("a")!.dispatchEvent(new MouseEvent("pointerover", { bubbles: true }));
    await Promise.resolve();
  });
  expect(!!document.querySelector(".link-popover")).toBe(visible);
  act(() => root.unmount()); editor.destroy();
});
