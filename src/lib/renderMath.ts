/*
 * KaTeX, its stylesheet and fonts, fetched with the first formula shown.
 */

export type RenderedMath = { html: string; error: null } | { html: null; error: string };

type Katex = typeof import("katex").default;

let katex: Katex | null = null;
let loading: Promise<void> | null = null;

export const mathReady = () => katex !== null;

export function loadMath(): Promise<void> {
	loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([module]) => {
		katex = module.default;
	});
	return loading;
}

/** Null until KaTeX has loaded. */
export function renderMath(tex: string, display: boolean): RenderedMath | null {
	if (!katex) return null;
	try {
		// `trust` stays off: a note can't add links, classes or styles of its own.
		return { html: katex.renderToString(tex, { displayMode: display, throwOnError: true, strict: "ignore" }), error: null };
	} catch (e) {
		const message = e instanceof Error ? e.message : String(e);
		return { html: null, error: message.replace(/^KaTeX parse error: /, "") };
	}
}
