import { afterEach, describe, expect, it, vi } from "vitest";
import { forwardBlockHover, isBetweenListItems, retargetListHover } from "./blockHover";

let editor: HTMLDivElement;
afterEach(() => {
	editor?.remove();
	vi.restoreAllMocks();
});

function setup(html: string) {
	editor = document.createElement("div");
	editor.innerHTML = html;
	document.body.append(editor);
	for (const element of editor.querySelectorAll("[data-top]")) {
		const top = Number(element.getAttribute("data-top"));
		const bottom = Number(element.getAttribute("data-bottom"));
		vi.spyOn(element, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 300, bottom - top));
	}
}

function isGap(selector: string, y: number) {
	const target = selector === "editor" ? editor : editor.querySelector(selector)!;
	const event = new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: y });
	target.dispatchEvent(event);
	return isBetweenListItems(editor, event);
}

describe("list hover gaps", () => {
	for (const wrapped of [false, true]) {
		const item = (html: string) => wrapped ? `<div class="react-renderer node-taskItem">${html}</div>` : html;
		const list = `<ul data-top="0" data-bottom="60">
			${item('<li data-top="0" data-bottom="20"><label><button>Check</button></label><p>First</p></li>')}
			${item('<li data-top="30" data-bottom="50"><p>Second</p></li>')}
		</ul>`;

		describe(wrapped ? "task items in React wrappers" : "plain list items", () => {
			it("lets hovering item text reveal the handles", () => {
				setup(list);
				expect(isGap("p", 10)).toBe(false);
			});
			it("lets hovering the checkbox reveal the handles", () => {
				setup(list);
				expect(isGap("button", 10)).toBe(false);
			});
			it("suppresses hover changes in the gap between items", () => {
				setup(list);
				expect(isGap("ul", 25)).toBe(true);
			});
		});
	}

	it("uses the innermost list's gap even inside an outer item", () => {
		setup(`<ul data-top="0" data-bottom="100"><li data-top="0" data-bottom="100"><p>Parent</p>
			<ul data-top="20" data-bottom="80"><div class="react-renderer node-taskItem">
				<li data-top="20" data-bottom="40"><p>Nested</p></li>
			</div><div class="react-renderer node-taskItem">
				<li data-top="60" data-bottom="80"><p>Nested again</p></li>
			</div></ul>
		</li></ul>`);
		expect(isGap("ul ul p", 30)).toBe(false);
		expect(isGap("ul ul", 50)).toBe(true);
		// Margin forwarding dispatches on the editor root, not the nested list.
		expect(isGap("editor", 50)).toBe(true);
		expect(isGap("editor", 30)).toBe(false);
	});

	it("does not suppress paragraphs outside lists", () => {
		setup("<p>Text</p>");
		expect(isGap("p", 10)).toBe(false);
	});
});

describe("margin hover forwarding", () => {
	it("does not replay a margin hover after the pointer enters a child item", () => {
		setup("<ul><li><p>Parent</p><ul><li><p>Child</p></li></ul></li></ul>");
		vi.spyOn(editor, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 0, 300, 200));
		const controls = document.createElement("div");
		const moves: number[] = [];
		editor.addEventListener("mousemove", (event) => moves.push(event.clientX));
		const marginMove = new MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 100 });
		document.body.dispatchEvent(marginMove);
		forwardBlockHover(editor, controls, marginMove);
		// Forward immediately; Tiptap's next frame must see the newer child hover.
		expect(moves).toEqual([54]);
		editor.querySelector("ul ul p")!.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientX: 150, clientY: 100 }));
		expect(moves).toEqual([54, 150]);
	});

	it("does not forward movement over controls or unrelated buttons", () => {
		setup('<button>Action</button><p>Text</p>');
		vi.spyOn(editor, "getBoundingClientRect").mockReturnValue(new DOMRect(50, 0, 300, 200));
		const controls = document.createElement("div");
		const handler = vi.fn();
		editor.addEventListener("mousemove", handler);
		for (const target of [controls, editor.querySelector("button")!]) {
			const event = new MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 100 });
			target.dispatchEvent(event);
			handler.mockClear();
			forwardBlockHover(editor, controls, event);
			expect(handler).not.toHaveBeenCalled();
		}
	});
});

describe("indented list gutters", () => {
	it("retargets empty ancestor space beside the last child to the child row", () => {
		setup(`<ul data-top="0" data-bottom="100"><li data-top="0" data-bottom="100"><p>Parent</p>
			<ul data-top="30" data-bottom="100"><li data-top="30" data-bottom="60"><p>First</p></li>
			<li data-top="70" data-bottom="100"><p>Last</p></li></ul>
		</li></ul>`);
		const parent = editor.querySelector("li")!;
		const child = editor.querySelector("ul ul li:last-child")!;
		vi.spyOn(child, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 70, 260, 30));
		const forwarded = vi.fn();
		child.addEventListener("mousemove", forwarded);
		const event = new MouseEvent("mousemove", { bubbles: true, clientX: 10, clientY: 85 });
		parent.dispatchEvent(event);
		expect(retargetListHover(editor, event)).toBe(true);
		expect(forwarded).toHaveBeenCalledOnce();
		const projected = forwarded.mock.calls[0][0] as MouseEvent;
		expect(projected.clientX).toBe(44);
		expect(projected.clientY).toBe(85);
		// The projected move must terminate instead of dispatching recursively.
		expect(retargetListHover(editor, projected)).toBe(false);
	});

	it("keeps the parent's own row independently targetable", () => {
		setup('<ul data-top="0" data-bottom="100"><li data-top="0" data-bottom="100"><p>Parent</p><ul data-top="30" data-bottom="100"><li data-top="30" data-bottom="100"><p>Child</p></li></ul></li></ul>');
		const event = new MouseEvent("mousemove", { bubbles: true, clientX: 100, clientY: 10 });
		editor.querySelector("p")!.dispatchEvent(event);
		expect(retargetListHover(editor, event)).toBe(false);
	});

	it("projects a bullet-marker hit inside the child instead of using the parent's caret position", () => {
		setup('<ul data-top="0" data-bottom="100"><li data-top="0" data-bottom="100"><p>Parent</p><ul data-top="30" data-bottom="100"><li data-top="30" data-bottom="100"><p>Child</p></li></ul></li></ul>');
		const child = editor.querySelector("ul ul li")!;
		vi.spyOn(child, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 30, 260, 70));
		const forwarded = vi.fn();
		child.addEventListener("mousemove", forwarded);
		// A marker belongs to its <li> even though it is left of the <li>'s box.
		const event = new MouseEvent("mousemove", { bubbles: true, clientX: 25, clientY: 85 });
		child.dispatchEvent(event);
		forwarded.mockClear();
		expect(retargetListHover(editor, event)).toBe(true);
		expect(forwarded.mock.calls[0][0].clientX).toBe(44);
		expect(retargetListHover(editor, forwarded.mock.calls[0][0])).toBe(false);
	});
});
