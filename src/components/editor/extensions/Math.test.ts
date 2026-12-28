/** @vitest-environment jsdom */
import { afterEach, describe, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import { blockTex, cleanInlineTex, findMathSpans, matchMath } from "@/lib/math";
import { splitNoteTitle } from "@/lib/noteTitle";
import { createFidelity, serializeWithFidelity, splitSource, splitTrailingEmpties } from "@/lib/markdownFidelity";
import { serializeBlock } from "@/lib/blockSerializer";
import { blockLayout } from "@/lib/blockLayout";
import { baselineOf, isEmptyParagraph, topLevelNodes } from "@/lib/trailingBlanks";
import type { Node } from "@tiptap/pm/model";
import { extensions } from "../extensions";
import { executeSlashCommand, getSlashCommands } from "../SlashCommands";

const editors: Editor[] = [];
afterEach(() => editors.splice(0).forEach((editor) => editor.destroy()));

function open(content = "") {
	const editor = new Editor({ extensions, content });
	editors.push(editor);
	return editor;
}

const save = (editor: Editor): string =>
	// A table ends in a line break of its own, which saving a note trims too.
	(editor.storage as any).markdown.getMarkdown().replace(/\n+$/, "");

/** Type a character at a time, so input rules run as they do for a keyboard. */
function type(editor: Editor, text: string) {
	for (const char of text) {
		const { from, to } = editor.state.selection;
		const insert = () => editor.state.tr.insertText(char, from, to);
		const handled = editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, char, insert));
		if (!handled) editor.view.dispatch(insert());
	}
}

const math = (editor: Editor) => {
	const found: string[] = [];
	editor.state.doc.descendants((node) => {
		if (node.type.name.startsWith("math")) found.push(`${node.type.name}:${node.attrs.tex}`);
	});
	return found;
};

describe("what counts as math", () => {
	it.each(["$x$", "$a_1 + b^*$", "$\\frac{1}{2}$", "$$x$$", "the $n$th term", "$a < b$", "$\\$5$"])("reads %s", (text) => {
		expect(findMathSpans(text)).toHaveLength(1);
	});

	it.each([
		"$5 and $10",
		"between $5-$10",
		"$HOME/$USER",
		"$HOME:$PATH",
		"$FOO$BAR",
		"${a} and ${b}",
		"($/month) or ($/year)",
		"US$ and CA$",
		"$PATH and `$HOME`",
		"\\$x\\$",
		"a $ b $ c",
		"$$",
		"$x\ny$",
	])("leaves %j alone", (text) => {
		expect(findMathSpans(text)).toEqual([]);
	});

	it("needs the closing dollar", () => {
		expect(matchMath("$x", 0)).toBeNull();
		expect(matchMath("$$x$", 0)).toBeNull();
	});
});

describe("loading and saving", () => {
	it.each([
		"Euler: $e^{i\\pi} + 1 = 0$ holds.",
		"Subscripts $a_1 * b_2$ and *emphasis* around.",
		"$x_i$, $y^*$ and $\\{1, 2\\}$",
		"Inline $$\\sum_i x_i$$ display.",
		"$$\n\\int_0^1 x^2 \\, dx\n$$",
		"$$E = mc^2$$",
		"$$\n\\begin{aligned}\na &= b \\\\\n  &= c\n\\end{aligned}\n$$",
		"$$\na\n=\nb\n- c\n$$",
		"- item\n\n  $$\n  x\n  $$",
		"> $$\n> y_1\n> $$",
		"## Heading with $x^2$",
		"| a | b |\n| --- | --- |\n| $x_1$ | $\\|v\\|$ |",
		"A price: \\$5, or \\$x\\$ spelled out.",
		"Shell $HOME/$USER and $5 and $10.",
		"`$not$` math",
		"```\n$$\nx\n$$\n```",
		"An unclosed block:\n\n$$\n\nstill text",
		"$a<b$ and $c>d$",
	])("writes %j back as it was", (source) => {
		expect(save(open(source))).toBe(source);
	});

	it("reads formulas as math, not text", () => {
		const editor = open("Where $a_1$ is:\n\n$$\nx\n$$");
		expect(math(editor)).toEqual(["mathInline:a_1", "mathBlock:\nx\n"]);
	});

	it("keeps a formula as it was when its paragraph is edited", () => {
		const editor = open("Where $\\alpha_{i} * \\beta$ holds");
		editor.commands.insertContentAt(1, "So. ");
		expect(save(editor)).toBe("So. Where $\\alpha_{i} * \\beta$ holds");
	});

	it("keeps an escaped dollar when its paragraph is edited", () => {
		const editor = open("Costs \\$x\\$ today");
		editor.commands.insertContentAt(1, "It ");
		expect(save(editor)).toBe("It Costs \\$x\\$ today");
	});

	it("does not escape a formula left as text", () => {
		const editor = open("");
		editor.commands.insertContent({ type: "text", text: "see $\\alpha_*$ here" });
		expect(save(editor)).toBe("see $\\alpha_*$ here");
	});

	it("rewrites only the edited block of a note with math", () => {
		const source = "Intro $a_1$\n$$\n  x^2 \n\n= y\n$$\n\n*  star $b*c$\n\n$$z$$\n";
		const editor = open(source);
		const nodes = () => topLevelNodes(editor) as Node[];
		const loaded = nodes();
		const layout = blockLayout(editor, splitNoteTitle(source), splitTrailingEmpties(loaded, isEmptyParagraph).core as Node[])!;
		const fidelity = createFidelity(source, loaded, isEmptyParagraph, baselineOf, layout.regions)!;
		editor.commands.insertContentAt(1, "An ");
		const saved = serializeWithFidelity(fidelity, nodes(), (node) => serializeBlock(editor, node as Node), isEmptyParagraph);
		expect(saved).toBe("An " + source);
	});

	it("cuts a note into the same blocks as the editor", () => {
		const source = "# T\n\nbefore\n$$\na\n\n=\n$$\nafter";
		expect(splitSource(source).blocks).toEqual(["# T", "before", "$$\na\n\n=\n$$", "after"]);
		expect(open(source).state.doc.childCount).toBe(4);
		expect(splitNoteTitle("$$\n# not a title\n$$").heading).toBe("");
	});
});

describe("typing", () => {
	it("makes a formula at the closing dollar", () => {
		const editor = open();
		type(editor, "so $a_1$ and $b$");
		expect(math(editor)).toEqual(["mathInline:a_1", "mathInline:b"]);
		expect(save(editor)).toBe("so $a_1$ and $b$");
	});

	it("leaves prices alone", () => {
		const editor = open();
		type(editor, "$5 and $10, $HOME/$USER");
		expect(math(editor)).toEqual([]);
	});

	it("does nothing in code", () => {
		const editor = open("```\ncode\n```");
		editor.commands.setTextSelection(1);
		type(editor, "$x$");
		expect(math(editor)).toEqual([]);
	});

	it("turns a whole line of $$x$$ into a block", () => {
		const editor = open();
		type(editor, "$$x+1$$");
		expect(math(editor)).toEqual(["mathBlock:x+1"]);
		type(editor, "next");
		expect(save(editor)).toBe("$$x+1$$\n\nnext");
	});

	it("starts an empty block on $$ and a space", () => {
		const editor = open();
		type(editor, "$$ ");
		expect(math(editor)).toEqual(["mathBlock:\n"]);
		expect(save(editor)).toBe("$$\n$$");
	});
});

describe("the slash command", () => {
	it("is found by its other names", () => {
		expect(getSlashCommands("latex").map((item) => item.id)).toEqual(["math"]);
	});

	it("puts an empty block where it was typed and opens it", () => {
		const editor = open("before\n\n/math\n\nafter");
		let from = 0;
		editor.state.doc.descendants((node, pos) => {
			if (node.isTextblock && node.textContent === "/math") from = pos + 1;
		});
		executeSlashCommand(editor, { from, to: from + 5 }, "mathBlock");
		expect(save(editor)).toBe("before\n\n$$\n$$\n\nafter");
		const pending = (editor.storage as any).mathBlock.pending;
		expect(editor.state.doc.nodeAt(pending)?.type.name).toBe("mathBlock");
	});
});

describe("what the source field writes", () => {
	it.each(["y =", "a $ b", "x\\", "  z  ", "a\nb", "`q"])("reads back after cleaning %j", (value) => {
		const tex = cleanInlineTex(value, false);
		expect(matchMath(`$${tex}$`, 0)?.tex).toBe(tex);
	});

	it("keeps a block's layout", () => {
		expect(blockTex("y", "x")).toBe("y");
		expect(blockTex("y", "\nx\n")).toBe("\ny\n");
		expect(blockTex("a\nb", "x")).toBe("\na\nb\n");
		expect(blockTex("y", "\n")).toBe("\ny\n");
		expect(blockTex("", "\nx\n")).toBe("\n");
	});
});
