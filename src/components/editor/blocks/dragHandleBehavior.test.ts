import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { DragHandlePlugin, normalizeNestedOptions } from "@tiptap/extension-drag-handle";
import { afterEach, describe, expect, it, vi } from "vitest";
import { forwardBlockHover } from "./blockHover";

const editors: Editor[] = [];
afterEach(() => {
	editors.splice(0).forEach((editor) => editor.destroy());
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

function setup(childText = "child") {
	const editor = new Editor({
		extensions: [StarterKit],
		content: `<p>before</p><ul><li><p>parent</p><ul><li><p>${childText}</p></li></ul></li></ul><p>after</p>`,
	});
	editors.push(editor);
	const onNodeChange = vi.fn();
	const element = document.createElement("div");
	const { plugin } = DragHandlePlugin({
		editor,
		element,
		onNodeChange,
		nestedOptions: normalizeNestedOptions({ edgeDetection: "none" }),
	});
	editor.registerPlugin(plugin);
	for (const child of editor.view.dom.children) {
		vi.spyOn(child, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 200));
	}
	const frames = new Map<number, FrameRequestCallback>();
	let frameId = 0;
	vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
		frames.set(++frameId, callback);
		return frameId;
	});
	vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
	const flushHover = () => {
		const pending = [...frames.values()];
		frames.clear();
		pending.forEach((callback) => callback(0));
	};
	let childPos = -1;
	editor.state.doc.descendants((node, pos) => {
		if (node.type.name === "listItem" && node.textContent === childText) childPos = pos;
	});
	vi.spyOn(editor.view, "posAtCoords").mockReturnValue({ pos: childPos + 2, inside: childPos + 1 });
	editor.view.dom.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 100 }));
	flushHover();
	return { editor, element, onNodeChange, childPos, flushHover };
}

describe("nested drag-handle package patch", () => {
	it("keeps the hovered child after editing it, without another pointer move", () => {
		const { editor, onNodeChange, childPos } = setup();
		expect(onNodeChange).toHaveBeenLastCalledWith(expect.objectContaining({ pos: childPos }));
		editor.view.dispatch(editor.state.tr.insertText("!", childPos + 2));
		expect(onNodeChange).toHaveBeenLastCalledWith(expect.objectContaining({ pos: childPos }));
		expect(onNodeChange.mock.lastCall![0].node.type.name).toBe("listItem");
	});

	it("maps the child position when content before it changes", () => {
		const { editor, onNodeChange, childPos } = setup();
		editor.view.dispatch(editor.state.tr.insertText("!", 1));
		expect(onNodeChange).toHaveBeenLastCalledWith(expect.objectContaining({ pos: childPos + 1 }));
		expect(onNodeChange.mock.lastCall![0].node.textContent).toBe("child");
	});

	it("keeps the latest child hover when entering from the margin in the same frame", () => {
		const { editor, onNodeChange, childPos, flushHover } = setup();
		editor.commands.setMeta("hideDragHandle", true);
		vi.spyOn(editor.view.dom, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 0, 300, 200));
		const parentPos = editor.state.doc.child(0).nodeSize + 1;
		vi.mocked(editor.view.posAtCoords).mockImplementation(({ left }) => ({
			pos: (left < 80 ? parentPos : childPos) + 2,
			inside: (left < 80 ? parentPos : childPos) + 1,
		}));
		vi.mocked(editor.view.posAtCoords).mockClear();
		const marginMove = new MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 100 });
		document.body.dispatchEvent(marginMove);
		forwardBlockHover(editor.view.dom, document.createElement("div"), marginMove);
		editor.view.dom.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 100 }));
		flushHover();
		expect(editor.view.posAtCoords).toHaveBeenLastCalledWith({ left: 100, top: 100 });
		expect(onNodeChange).toHaveBeenLastCalledWith(expect.objectContaining({ pos: childPos }));
	});

	for (const reset of ["leave", "hide"] as const) {
		it(`does not restore a queued hover after ${reset === "leave" ? "leaving the editor" : "hiding the handle"}`, () => {
			const { editor, element, onNodeChange, flushHover } = setup();
			editor.view.dom.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 100 }));
			if (reset === "leave") {
				editor.view.dom.dispatchEvent(new MouseEvent("mouseleave", { relatedTarget: document.body }));
			} else {
				editor.commands.setMeta("hideDragHandle", true);
			}
			flushHover();
			expect(element.style.visibility).toBe("hidden");
			expect(onNodeChange.mock.lastCall![0].pos).toBe(-1);
		});
	}

	it("clears a missing hover target and can return to the same child", () => {
		const { editor, element, onNodeChange, childPos, flushHover } = setup();
		vi.mocked(editor.view.posAtCoords).mockReturnValue(null);
		editor.view.dom.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 100 }));
		flushHover();
		expect(element.style.visibility).toBe("hidden");
		expect(onNodeChange.mock.lastCall![0].pos).toBe(-1);
		vi.mocked(editor.view.posAtCoords).mockReturnValue({ pos: childPos + 2, inside: childPos + 1 });
		editor.view.dom.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 100 }));
		flushHover();
		expect(element.style.visibility).not.toBe("hidden");
		expect(onNodeChange.mock.lastCall![0].pos).toBe(childPos);
	});

	it("clears the last item when moving into blank space below the content", () => {
		const { editor, element, onNodeChange, flushHover } = setup();
		// Block rows end at 200; the editor can have additional blank padding.
		vi.spyOn(editor.view.dom, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 400, 400));
		editor.view.dom.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 250 }));
		flushHover();
		expect(element.style.visibility).toBe("hidden");
		expect(onNodeChange.mock.lastCall![0].pos).toBe(-1);
	});

	it("does not target the parent when leaving an empty nested item for editor whitespace", () => {
		const { editor, element, onNodeChange, childPos, flushHover } = setup("");
		expect(onNodeChange.mock.lastCall![0].pos).toBe(childPos);
		const parentPos = editor.state.doc.child(0).nodeSize + 1;
		// Background hits report inside: -1 even when the browser's nearest
		// caret resolves into the parent item. There is no block under the pointer.
		vi.mocked(editor.view.posAtCoords).mockReturnValue({ pos: parentPos + 2, inside: -1 });
		editor.view.dom.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 150 }));
		flushHover();
		expect(element.style.visibility).toBe("hidden");
		expect(onNodeChange.mock.lastCall![0].pos).toBe(-1);
	});
});
