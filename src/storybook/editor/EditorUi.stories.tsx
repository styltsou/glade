import { useEffect, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { Editor } from "@tiptap/react";
import { BUBBLE_MENU_KEY } from "@/components/editor/bubbleMenu";
import { EditorHarness } from "./EditorHarness";
import editorUi from "./fixtures/editor-ui.md?raw";

const meta = {
  title: "Editor/Editor UI",
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const BlockHandles: Story = {
  name: "Block handles",
  render: () => <EditorHarness content={editorUi} />,
};

type AutoMenu = "slash" | "mention" | "bubble";

const BUBBLE_TEXT = "Select this sentence";

function AutoOpenMenu({ mode, content }: { mode: AutoMenu; content: string }) {
  const [editor, setEditor] = useState<Editor | null>(null);

  useEffect(() => {
    if (!editor) return;

    if (mode === "bubble") {
      const timer = window.setTimeout(() => {
        editor.chain().focus().setTextSelection({ from: 1, to: 1 + BUBBLE_TEXT.length }).run();
        editor.view.dispatch(editor.state.tr.setMeta(BUBBLE_MENU_KEY, "show"));
        editor.view.dispatch(editor.state.tr.setMeta(BUBBLE_MENU_KEY, "updatePosition"));
      }, 120);
      return () => window.clearTimeout(timer);
    }

    const frame = requestAnimationFrame(() => {
      editor.chain().focus().insertContent(mode === "slash" ? "/" : "@").run();
    });
    return () => cancelAnimationFrame(frame);
  }, [editor, mode]);

  return <EditorHarness content={content} notePath="Editor UI.md" onEditor={setEditor} />;
}

export const SlashMenu: Story = {
  name: "Slash menu",
  render: () => <AutoOpenMenu mode="slash" content="" />,
};

export const BubbleMenu: Story = {
  name: "Bubble menu",
  render: () => <AutoOpenMenu mode="bubble" content={`${BUBBLE_TEXT} to format it.`} />,
};

export const MentionMenu: Story = {
  name: "Mention menu",
  render: () => <AutoOpenMenu mode="mention" content="" />,
};
