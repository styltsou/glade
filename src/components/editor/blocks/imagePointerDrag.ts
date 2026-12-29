import { Fragment, Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { NodeSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import { dropPoint } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { withoutSize } from "@/lib/embeds";
import { isPictureParagraph } from "@/lib/imageGrid";
import { dropCandidate, dropLineRect, insideColumn } from "./blockPointerDrag";
import { startPointerDrag, type DropLine } from "./pointerDrag";

/** Dragging an image: beside another one to make a grid, or between blocks to stand on its own. */

/** How much of an image's top and bottom means "above" and "below" rather than "beside". */
const EDGE = 0.18;
const EDGE_MOST = 36;
const GHOST_MOST = 220;

/** A place beside an image. */
export interface ImageSpot {
	/** Where an image dropped there goes in the document. */
	at: number;
	/** The line that shows it. */
	line: DropLine;
}

/** The place beside an image under (x, y), if there is one. Images in text, links and tables have none. */
export function imageSpot(view: EditorView, x: number, y: number): ImageSpot | null {
	const paragraph = document.elementFromPoint(x, y)?.closest("p.image-paragraph");
	if (!paragraph || !view.dom.contains(paragraph) || paragraph.closest("td, th")) return null;
	const images = Array.from(paragraph.querySelectorAll<HTMLElement>("img:not(.ProseMirror-separator)"));
	const boxes = images.map((image) => ({ image, rect: image.getBoundingClientRect() }));
	// In the space between two, the nearest.
	const away = (r: DOMRect) => Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
	const nearest = boxes.sort((a, b) => away(a.rect) - away(b.rect))[0];
	if (!nearest) return null;
	const whole = paragraph.getBoundingClientRect();
	const edge = Math.min(nearest.rect.height * EDGE, EDGE_MOST);
	if (y < whole.top + edge || y > whole.bottom - edge) return null;
	const pos = view.posAtDOM(nearest.image, 0);
	const node = view.state.doc.nodeAt(pos);
	if (node?.type.name !== "image" || !isPictureParagraph(view.state.doc.resolve(pos).parent)) return null;
	const { rect } = nearest;
	const after = x > rect.left + rect.width / 2;
	return {
		at: after ? pos + node.nodeSize : pos,
		line: { left: after ? rect.right + 4 : rect.left - 4, top: rect.top, width: 0, height: rect.height },
	};
}

/** Whether an image dropped at `at` would stay where it is: only spaces lie between. */
function staysPut(doc: ProseMirrorNode, from: number, at: number): boolean {
	if (!doc.resolve(from).sameParent(doc.resolve(at))) return false;
	const [start, end] = at <= from ? [at, from] : [from + 1, at];
	let only = true;
	doc.nodesBetween(start, end, (node, pos) => {
		if (node.isInline && pos >= start && pos < end && (!node.isText || node.text!.trim() !== "")) only = false;
	});
	return only;
}

/** Whether an image, of its own size or a set one, is all there is in its paragraph. */
function isAlone(doc: ProseMirrorNode, at: number): boolean {
	const { parent } = doc.resolve(at);
	return parent.type.name === "paragraph" && parent.textContent.trim() === "" && parent.childCount - spaces(parent) === 1;
}

/** Takes the image at `from` out, with the paragraph it is alone in. */
export function removeImage(state: EditorState, from: number): Transaction {
	const { doc } = state;
	const $from = doc.resolve(from);
	const tr = state.tr;
	if (isAlone(doc, from)) {
		// Deleting through the selection removes a now-empty list around it too.
		tr.setSelection(NodeSelection.create(doc, $from.before())).deleteSelection();
	} else {
		// With one of the spaces around it.
		const { nodeBefore } = $from;
		const nodeAfter = doc.resolve(from + 1).nodeAfter;
		const before = nodeBefore?.isText && /\s$/.test(nodeBefore.text!) ? 1 : 0;
		const after = before === 0 && nodeAfter?.isText && /^\s/.test(nodeAfter.text!) ? 1 : 0;
		tr.delete(from - before, from + 1 + after);
	}
	return tr;
}

/**
 * Move the image at `from` to `at`: a place in a paragraph of images, where it
 * joins them, or one between blocks, where it gets a paragraph of its own.
 */
export function moveImage(state: EditorState, from: number, at: number): Transaction | null {
	const { doc } = state;
	const image = doc.nodeAt(from);
	if (image?.type.name !== "image") return null;
	const $at = doc.resolve(at);
	const joins = $at.parent.isTextblock;
	const $from = doc.resolve(from);
	const alone = isAlone(doc, from);
	if (joins ? staysPut(doc, from, at) : alone && (at === $from.before() || at === $from.after())) return null;

	const tr = removeImage(state, from);
	const pos = tr.mapping.map(at, joins && at > from ? -1 : 1);
	const { schema } = state;
	if (joins) {
		const $pos = tr.doc.resolve(pos);
		// Sizes set by hand would break the grid's rows.
		const plain = image.type.create({ ...image.attrs, src: withoutSize(image.attrs.src ?? ""), width: null, height: null });
		const lead = $pos.nodeBefore && !$pos.nodeBefore.isText ? [schema.text(" ")] : [];
		const trail = $pos.nodeAfter && !$pos.nodeAfter.isText ? [schema.text(" ")] : [];
		tr.insert(pos, [...lead, plain, ...trail]);
		tr.setSelection(NodeSelection.create(tr.doc, pos + lead.length));
	} else {
		tr.insert(pos, schema.nodes.paragraph.create(null, image));
		tr.setSelection(NodeSelection.create(tr.doc, pos + 1));
	}
	return tr.setMeta("uiEvent", "drop");
}

function spaces(paragraph: ProseMirrorNode): number {
	let count = 0;
	paragraph.forEach((child) => {
		if (child.isText) count++;
	});
	return count;
}

/** Where between the blocks an image dragged from `from` can go. */
function betweenBlocks(view: EditorView, from: number, pointer: { x: number; y: number }): number | null {
	const { doc, schema } = view.state;
	const { x, y } = insideColumn(view, pointer);
	const candidate = dropCandidate(view, doc.resolve(from).before(), x, y);
	const image = doc.nodeAt(from);
	if (candidate == null || !image) return null;
	const at = dropPoint(doc, candidate, new Slice(Fragment.from(schema.nodes.paragraph.create(null, image)), 0, 0));
	return at == null || doc.resolve(at).parent.isTextblock ? null : at;
}

/** Start following the pointer from a press on an image. A click still opens it. */
export function startImageDrag(event: PointerEvent, view: EditorView, element: HTMLImageElement) {
	if (event.button !== 0 || event.pointerType === "touch" || !view.editable) return;
	if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return;
	const from = view.posAtDOM(element, 0);
	const node = view.state.doc.nodeAt(from);
	if (node?.type.name !== "image") return;
	let dropAt: number | null = null;

	startPointerDrag(event, view, {
		ghost: () => {
			const rect = element.getBoundingClientRect();
			const scale = Math.min(1, GHOST_MOST / Math.max(rect.width, rect.height));
			const ghost = document.createElement("img");
			ghost.src = element.currentSrc || element.src;
			ghost.className = "note-block-drag-ghost note-image-drag-ghost";
			// Small enough to see where it goes, held at the same point of the image.
			Object.assign(ghost.style, {
				left: `${event.clientX - (event.clientX - rect.left) * scale}px`,
				top: `${event.clientY - (event.clientY - rect.top) * scale}px`,
				width: `${rect.width * scale}px`,
				height: `${rect.height * scale}px`,
			});
			return ghost;
		},
		aim: (pointer) => {
			const spot = imageSpot(view, pointer.x, pointer.y);
			dropAt = spot ? spot.at : betweenBlocks(view, from, pointer);
			// Nothing to show where it would stay as it is.
			if (dropAt == null || !moveImage(view.state, from, dropAt)) {
				dropAt = null;
				return null;
			}
			return spot ? spot.line : dropLineRect(view, dropAt);
		},
		end: (drop) => {
			// The click that follows the release would open the image.
			const swallow = (e: MouseEvent) => {
				e.preventDefault();
				e.stopPropagation();
			};
			window.addEventListener("click", swallow, { capture: true, once: true });
			setTimeout(() => window.removeEventListener("click", swallow, true), 0);
			// The image may have changed under the drag (a reload from disk): only move the same one.
			const tr = drop && dropAt != null && view.state.doc.nodeAt(from) === node ? moveImage(view.state, from, dropAt) : null;
			if (!tr) return;
			view.dispatch(tr);
			view.focus();
		},
	});
}
