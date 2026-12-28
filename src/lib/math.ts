import type MarkdownIt from "markdown-it";

/*
 * LaTeX in markdown: `$x$` and `$$x$$` in a line, and `$$` blocks. The content
 * is taken verbatim, so markdown never reads `_`, `*` or `\` inside it.
 */

export interface MathSpan {
	tex: string;
	display: boolean;
	/** Offset just past the closing delimiter. */
	end: number;
}

/** A single-dollar span can't end in one of these: `$HOME/$USER`, `($/month) or ($/year)`. */
const BAD_END = /[\s/:=([]$/;
/** Nor be followed by one of these: `$5 and $10`, `$FOO$BAR`, `${x}`. */
const BAD_NEXT = /[0-9A-Z$_{]/;

const escaped = (source: string, at: number) => {
	let slashes = 0;
	while (source[at - slashes - 1] === "\\") slashes++;
	return slashes % 2 === 1;
};

/** The math that opens at `start`, or null when the dollar there is just a dollar. */
export function matchMath(source: string, start: number, max = source.length): MathSpan | null {
	if (source[start] !== "$" || escaped(source, start)) return null;
	if (source[start - 1] === "$" && !escaped(source, start - 1)) return null;
	const display = source[start + 1] === "$";
	const from = start + (display ? 2 : 1);
	for (let i = from; i < max; i++) {
		if (source[i] === "\\") i++;
		else if (source[i] === "\n" && !display) return null;
		else if (source[i] === "$") {
			if (display && source[i + 1] !== "$") return null;
			const tex = source.slice(from, i);
			if (!tex.trim() || tex.includes("`")) return null;
			if (display) return { tex, display, end: i + 2 };
			if (/^\s/.test(tex) || BAD_END.test(tex) || BAD_NEXT.test(source[i + 1] ?? "")) return null;
			return { tex, display, end: i + 1 };
		}
	}
	return null;
}

/** Every math span in a run of plain text. */
export function findMathSpans(text: string): Array<MathSpan & { start: number }> {
	const spans: Array<MathSpan & { start: number }> = [];
	for (let at = text.indexOf("$"); at >= 0; at = text.indexOf("$", at + 1)) {
		const span = matchMath(text, at);
		if (!span) continue;
		spans.push({ ...span, start: at });
		at = span.end - 1;
	}
	return spans;
}

/** What was typed for a formula in a line, as something that reads back as that formula. */
export function cleanInlineTex(value: string, display: boolean): string {
	// A bare dollar would close the formula early, and a lone last backslash would escape the closing one.
	let tex = value
		.replace(/\s*\n\s*/g, " ")
		.replace(/`/g, "\\lq ")
		.replace(/\\.|\$/g, (m) => (m === "$" ? "\\$" : m))
		.trim();
	if (escaped(tex, tex.length)) tex = tex.slice(0, -1).trimEnd();
	if (tex && !display && BAD_END.test(tex)) tex += "{}";
	return tex;
}

/**
 * A `$$` block's new content. `previous` keeps its layout, `$$x$$` on one line or
 * the delimiters on lines of their own, which is what a new block gets.
 */
export function blockTex(value: string, previous: string): string {
	const body = value.replace(/\$\$/g, "").replace(/^(?:[ \t]*\n)+|\s+$/g, "");
	let lead = /^\s*/.exec(previous)![0];
	let tail = /\s*$/.exec(previous)![0];
	if (!previous.trim() || (body.includes("\n") && !lead.includes("\n"))) lead = tail = "\n";
	return body ? lead + body + tail : "\n";
}

const installed = new WeakSet<MarkdownIt>();

export function parseMath(md: MarkdownIt): void {
	if (installed.has(md)) return;
	installed.add(md);

	md.block.ruler.before(
		"fence",
		"math_block",
		(state, startLine, endLine, silent) => {
			const line = (n: number) => state.src.slice(state.bMarks[n] + state.tShift[n], state.eMarks[n]).trimEnd();
			if (state.sCount[startLine] - state.blkIndent >= 4) return false;
			const first = line(startLine);
			if (!first.startsWith("$$")) return false;

			// Without a closing `$$` at the end of a line, this is not a block.
			let close = startLine;
			const rest = first.slice(2);
			if (rest.includes("$$")) {
				if (rest.indexOf("$$") !== rest.length - 2 || !rest.slice(0, -2).trim()) return false;
			} else {
				for (;;) {
					if (++close >= endLine) return false;
					const text = line(close);
					if (text && state.sCount[close] < state.blkIndent) return false;
					const at = text.indexOf("$$");
					if (at < 0) continue;
					if (at !== text.length - 2) return false;
					break;
				}
			}
			if (silent) return true;

			const source = state.getLines(startLine, close + 1, state.blkIndent, false);
			const token = state.push("math_block", "div", 0);
			token.block = true;
			token.content = source.slice(source.indexOf("$$") + 2, source.lastIndexOf("$$"));
			token.map = [startLine, close + 1];
			state.line = close + 1;
			return true;
		},
		{ alt: ["paragraph", "reference", "blockquote", "list"] },
	);

	md.inline.ruler.before("escape", "math_inline", (state, silent) => {
		if (state.src[state.pos] !== "$") return false;
		const span = matchMath(state.src, state.pos, state.posMax);
		if (!span) {
			// Both dollars at once, or the second would open a formula of its own.
			if (state.src[state.pos + 1] !== "$") return false;
			if (!silent) state.pending += "$$";
			state.pos += 2;
			return true;
		}
		if (!silent) {
			const token = state.push("math_inline", "span", 0);
			token.content = span.tex;
			token.markup = span.display ? "$$" : "$";
		}
		state.pos = span.end;
		return true;
	});

	const attr = (value: string) => md.utils.escapeHtml(value);
	md.renderer.rules.math_block = (tokens, i) =>
		`<div data-type="math-block" data-tex="${attr(tokens[i].content)}"></div>`;
	md.renderer.rules.math_inline = (tokens, i) =>
		`<span data-type="math-inline" data-display="${tokens[i].markup === "$$"}" data-tex="${attr(tokens[i].content)}"></span>`;
}

const marked = new WeakSet<MarkdownIt>();

/** Keeps `\$` apart from a typed dollar, so an edit to its paragraph doesn't drop the backslash. */
export function parseLiteralDollars(md: MarkdownIt): void {
	if (marked.has(md)) return;
	marked.add(md);
	md.core.ruler.before("text_join", "literal_dollar", (state) => {
		for (const block of state.tokens) {
			for (const token of block.children ?? []) {
				if (token.type !== "text_special" || token.markup !== "\\$") continue;
				token.type = "html_inline";
				token.content = '<span data-literal-dollar="">$</span>';
			}
		}
	});
}
