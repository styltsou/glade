import { Extension, InputRule, Mark, Node, type Editor } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import Text from "@tiptap/extension-text";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import { findMathSpans, matchMath, parseLiteralDollars, parseMath } from "@/lib/math";
import { MathView } from "./MathView";

/** Fired to open the source field of the formula at `pos`. */
export const EDIT_MATH_EVENT = "glade:edit-math";

export interface EditMathDetail {
	editor: Editor;
	pos: number;
}

/** Put an empty `$$` block at the selection and open its source field. */
export function insertMathBlock(editor: Editor) {
	editor.chain().focus().insertContent({ type: "mathBlock", attrs: { tex: "\n" } }).run();
	// The new block is the last one that starts before the cursor.
	let pos: number | null = null;
	editor.state.doc.nodesBetween(0, editor.state.selection.to, (node, at) => {
		if (node.type.name === "mathBlock" && !node.attrs.tex.trim()) pos = at;
	});
	if (pos !== null) editMath(editor, pos);
}

export function editMath(editor: Editor, pos: number) {
	// Kept for a node view that isn't mounted yet; a mounted one hears the event.
	(editor.storage as any).mathBlock.pending = pos;
	window.dispatchEvent(new CustomEvent<EditMathDetail>(EDIT_MATH_EVENT, { detail: { editor, pos } }));
}

const texAttribute = {
	default: "",
	parseHTML: (element: HTMLElement) => element.getAttribute("data-tex") ?? "",
	renderHTML: (attrs: Record<string, any>) => ({ "data-tex": attrs.tex }),
};

/** `$x$`, or `$$x$$` among other text. */
export const MathInline = Node.create({
	name: "mathInline",
	group: "inline",
	inline: true,
	atom: true,

	addAttributes() {
		return {
			tex: texAttribute,
			display: {
				default: false,
				parseHTML: (element: HTMLElement) => element.getAttribute("data-display") === "true",
				renderHTML: (attrs: Record<string, any>) => ({ "data-display": String(attrs.display) }),
			},
		};
	},

	// A heading's text, in the outline say, includes its formulas.
	extendNodeSchema(extension) {
		if (extension.name !== "mathInline") return {};
		return {
			leafText: (node: { attrs: Record<string, any> }) => {
				const mark = node.attrs.display ? "$$" : "$";
				return `${mark}${node.attrs.tex}${mark}`;
			},
		};
	},

	parseHTML() {
		return [{ tag: 'span[data-type="math-inline"]' }];
	},

	renderHTML({ HTMLAttributes }) {
		return ["span", { "data-type": "math-inline", ...HTMLAttributes }];
	},

	addNodeView() {
		return ReactNodeViewRenderer(MathView, { as: "span" });
	},

	addKeyboardShortcuts() {
		return {
			Enter: () => {
				const { selection } = this.editor.state;
				if (!(selection instanceof NodeSelection) || !["mathInline", "mathBlock"].includes(selection.node.type.name)) {
					return false;
				}
				editMath(this.editor, selection.from);
				return true;
			},
		};
	},

	// `$x$` becomes a formula as the closing dollar is typed.
	addInputRules() {
		return [
			new InputRule({
				find: (text) => {
					if (!text.endsWith("$")) return null;
					for (let i = text.indexOf("$"); i >= 0; i = text.indexOf("$", i + 1)) {
						if (matchMath(text, i)?.end === text.length) return { index: i, text: text.slice(i) };
					}
					return null;
				},
				handler: ({ state, range, match }) => {
					const span = matchMath(match[0], 0)!;
					// The text searched spells out earlier formulas; their dollars aren't typed ones.
					const typed = state.doc.textBetween(range.from, range.to, undefined, "\ufffc");
					if (!match[0].startsWith(typed) || typed.length < match[0].length - 1) return null;
					const $from = state.doc.resolve(range.from);
					const alone = $from.parent.type.name === "paragraph" && $from.parentOffset === 0
						&& range.to === $from.end();
					if (span.display && alone && $from.depth === 1) {
						const block = state.schema.nodes.mathBlock.create({ tex: span.tex });
						state.tr.replaceWith($from.before(), $from.after(), [block, state.schema.nodes.paragraph.create()]);
						state.tr.setSelection(TextSelection.create(state.tr.doc, $from.before() + block.nodeSize + 1));
						return;
					}
					const node = this.type.create({ tex: span.tex, display: span.display }, undefined, $from.marks());
					state.tr.replaceWith(range.from, range.to, node);
				},
			}),
		];
	},

	addStorage() {
		return {
			markdown: {
				serialize(state: any, node: any) {
					const { tex, display } = node.attrs;
					if (!tex.trim()) return;
					const mark = display ? "$$" : "$";
					// A bare pipe would end the table cell.
					state.write(mark + (state.inTable ? tex.replace(/\|/g, "\\|") : tex) + mark);
				},
				parse: {
					setup(md: Parameters<typeof parseMath>[0]) {
						parseMath(md);
						parseLiteralDollars(md);
					},
				},
			},
		};
	},
});

/** A `$$` block. `tex` is everything between the delimiters, line breaks and all. */
export const MathBlock = Node.create({
	name: "mathBlock",
	group: "block",
	atom: true,
	draggable: true,

	addAttributes() {
		return { tex: texAttribute };
	},

	parseHTML() {
		return [{ tag: 'div[data-type="math-block"]' }];
	},

	renderHTML({ HTMLAttributes }) {
		return ["div", { "data-type": "math-block", ...HTMLAttributes }];
	},

	addNodeView() {
		return ReactNodeViewRenderer(MathView);
	},

	// `$$` then a space or Enter, on an empty line.
	addInputRules() {
		return [
			new InputRule({
				find: /^\$\$\s$/,
				handler: ({ state, range }) => {
					const $from = state.doc.resolve(range.from);
					if ($from.parent.type.name !== "paragraph" || $from.parent.content.size > range.to - range.from) return null;
					const container = $from.node(-1);
					if (!container.canReplaceWith($from.index(-1), $from.indexAfter(-1), this.type)) return null;
					const pos = $from.before();
					state.tr.replaceWith(pos, $from.after(), this.type.create({ tex: "\n" }));
					state.tr.setSelection(NodeSelection.create(state.tr.doc, pos));
					const editor = this.editor;
					queueMicrotask(() => editMath(editor, pos));
				},
			}),
		];
	},

	addStorage() {
		return {
			pending: null as number | null,
			markdown: {
				serialize(state: any, node: any) {
					state.write("$$");
					state.text(node.attrs.tex, false);
					state.write("$$");
					state.closeBlock(node);
				},
				parse: {},
			},
		};
	},
});

/** A dollar written `\$`. */
export const LiteralDollar = Mark.create({
	name: "literalDollar",
	inclusive: false,

	parseHTML() {
		return [{ tag: "span[data-literal-dollar]" }];
	},

	renderHTML() {
		return ["span", { "data-literal-dollar": "" }, 0];
	},

	addStorage() {
		return { markdown: { serialize: { open: "", close: "" }, parse: {} } };
	},
});

const escapeHTML = (text: string) => text.replace(/</g, "&lt;").replace(/>/g, "&gt;");

/**
 * Text that spells a formula is written as it stands: escaped like other text,
 * `$\alpha$` typed or left in the note would gain a backslash on every save.
 */
export const MathText = Text.extend({
	addStorage() {
		return {
			markdown: {
				serialize(state: any, node: any) {
					const text: string = node.text;
					if (node.marks.some((mark: any) => mark.type.name === "literalDollar")) {
						state.text(escapeHTML(text).replace(/\$/g, "\\$"), false);
						return;
					}
					const write = (part: string, escape: boolean) => {
						if (part) state.text(escape ? escapeHTML(part) : part, escape);
					};
					let done = 0;
					for (const { start, end } of findMathSpans(text)) {
						write(text.slice(done, start), true);
						write(text.slice(start, end), false);
						done = end;
					}
					write(text.slice(done), true);
				},
				parse: {},
			},
		};
	},
});

export const MathSupport = Extension.create({
	name: "math",
	addExtensions: () => [MathText, LiteralDollar, MathInline, MathBlock],
});
