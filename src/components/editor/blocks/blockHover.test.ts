import { afterEach, describe, expect, it, vi } from "vitest";
import { isBetweenListItems } from "./blockHover";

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
	const target = editor.querySelector(selector)!;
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
	});

	it("does not suppress paragraphs outside lists", () => {
		setup("<p>Text</p>");
		expect(isGap("p", 10)).toBe(false);
	});
});
