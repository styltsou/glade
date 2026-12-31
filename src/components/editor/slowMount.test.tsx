import { startTransition, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { expect, it } from "vitest";

// TipTap gives up an editor that isn't on the page a tick after it was made. A first render takes longer on a busy
// computer, and what then reached for the editor's view took the whole window down. See patches/@tiptap%2Freact.
const extensions = [StarterKit];

function Slow() {
	const until = performance.now() + 12;
	while (performance.now() < until);
	return null;
}

function Note({ seen }: { seen: (editor: Editor) => void }) {
	const editor = useEditor({ extensions });
	return <><Uses editor={editor} seen={seen} />{Array.from({ length: 6 }, (_, i) => <Slow key={i} />)}</>;
}

function Uses({ editor, seen }: { editor: Editor; seen: (editor: Editor) => void }) {
	useEffect(() => seen(editor), [editor, seen]);
	return null;
}

it("keeps an editor whose first render is slow", async () => {
	(globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
	const root = createRoot(document.createElement("div"));
	// A transition is split up, so timers run before it is done.
	const editor = await new Promise<Editor>((seen) => startTransition(() => root.render(<Note seen={seen} />)));
	expect(editor.isDestroyed).toBe(false);
	expect(editor.view.dom).toBeInstanceOf(HTMLElement);
	root.unmount();
});
