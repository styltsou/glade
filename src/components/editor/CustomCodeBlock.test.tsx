import { act } from "react";
import { createRoot } from "react-dom/client";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { all, createLowlight } from "lowlight";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CustomCodeBlock } from "./CustomCodeBlock";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let unmount = () => {};
afterEach(() => act(async () => unmount()));

const lowlight = createLowlight(all);
// Double lines, which ASCII can't hold.
const boxed = "╔═══╗\n║ a ║\n╚═══╝";
const ascii = "+---+\n| a |\n+---+";

async function open(editable: boolean) {
  let editor!: Editor;
  function Page() {
    const created = useEditor({
      editable,
      extensions: [StarterKit.configure({ codeBlock: false }), CustomCodeBlock.configure({ lowlight, defaultLanguage: "plaintext" })],
      content: `<pre><code>${boxed}</code></pre>`,
    });
    editor = created!;
    return <EditorContent editor={created} />;
  }
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  unmount = () => { root.unmount(); container.remove(); };
  await act(async () => root.render(<TooltipProvider><Page /></TooltipProvider>));
  const button = (label: string) => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  await act(() => vi.waitFor(() => expect(button("Copy code")).not.toBeNull()));
  const click = (label: string) => act(async () => button(label)!.click());
  return { editor, button, click, source: () => editor.state.doc.firstChild!.textContent };
}

describe("code block drawings", () => {
  it("restores the exact drawing when switched back while editing", async () => {
    const { click, source } = await open(true);
    for (let round = 0; round < 2; round++) {
      await click("Convert to ASCII");
      expect(source()).toBe(ascii);
      await click("Draw with solid lines");
      expect(source()).toBe(boxed);
    }
  });

  it("offers no switch while viewing, and follows the mode", async () => {
    const { editor, button } = await open(false);
    expect(button("Convert to ASCII")).toBeNull();
    await act(async () => { editor.setEditable(true); });
    expect(button("Convert to ASCII")).not.toBeNull();
  });
});
