import type { EditorView } from "@tiptap/pm/view";

/** Pointer travel before a press becomes a drag. */
const DRAG_THRESHOLD = 4;
/** Distance from the scroll area's top or bottom edge where dragging scrolls it. */
const SCROLL_EDGE = 56;
const SCROLL_MAX_STEP = 16;

export interface DropLine {
	left: number;
	top: number;
	width: number;
	/** Set for a line down the side of an image. */
	height?: number;
}

interface PointerDrag {
	/** What follows the pointer, already placed. Null when there is nothing to drag any more. */
	ghost: () => HTMLElement | null;
	/** Where a drop at the pointer lands: the line that shows it, or null for nowhere. */
	aim: (pointer: { x: number; y: number }) => DropLine | null;
	/** The drag is over; `drop` is false when it was cancelled. */
	end: (drop: boolean) => void;
	/** The press was released without moving. */
	onTap?: () => void;
}

/**
 * Dragging inside the editor, done with pointer events instead of native HTML
 * drag and drop, which doesn't work in the app's webview (WebKitGTK). Esc cancels.
 */
export function startPointerDrag(event: PointerEvent, view: EditorView, { ghost: makeGhost, aim, end, onTap }: PointerDrag) {
	const start = { x: event.clientX, y: event.clientY };
	const pointer = { ...start };
	const scroller = view.dom.closest<HTMLElement>(".note-scroll");
	let dragging = false;
	let ghost: HTMLElement | null = null;
	let line: HTMLElement | null = null;
	let scrollFrame = 0;

	const update = () => {
		if (!ghost || !line) return;
		ghost.style.translate = `${pointer.x - start.x}px ${pointer.y - start.y}px`;
		const rect = aim(pointer);
		line.style.display = rect ? "block" : "none";
		line.classList.toggle("beside", rect?.height !== undefined);
		if (!rect) return;
		Object.assign(line.style, {
			left: `${rect.left}px`,
			top: `${rect.top}px`,
			width: rect.height === undefined ? `${rect.width}px` : "",
			height: rect.height === undefined ? "" : `${rect.height}px`,
		});
	};

	// Near the scroll area's top or bottom edge, scroll toward it; faster the closer.
	const autoScroll = () => {
		scrollFrame = requestAnimationFrame(autoScroll);
		if (!dragging || !scroller) return;
		const r = scroller.getBoundingClientRect();
		const step =
			pointer.y < r.top + SCROLL_EDGE
				? -Math.ceil(((r.top + SCROLL_EDGE - pointer.y) / SCROLL_EDGE) * SCROLL_MAX_STEP)
				: pointer.y > r.bottom - SCROLL_EDGE
					? Math.ceil(((pointer.y - (r.bottom - SCROLL_EDGE)) / SCROLL_EDGE) * SCROLL_MAX_STEP)
					: 0;
		if (step === 0) return;
		const before = scroller.scrollTop;
		scroller.scrollTop += Math.max(-SCROLL_MAX_STEP, Math.min(SCROLL_MAX_STEP, step));
		// The ghost stays with the pointer; only the drop spot under it changed.
		if (scroller.scrollTop !== before) update();
	};

	const onMove = (e: PointerEvent) => {
		pointer.x = e.clientX;
		pointer.y = e.clientY;
		if (!dragging) {
			if (Math.hypot(pointer.x - start.x, pointer.y - start.y) < DRAG_THRESHOLD) return;
			ghost = makeGhost();
			if (!ghost) return finish(false);
			dragging = true;
			line = document.createElement("div");
			line.className = "note-block-drop-line";
			document.body.append(ghost, line);
			document.documentElement.dataset.draggingBlock = "";
			scrollFrame = requestAnimationFrame(autoScroll);
		}
		update();
	};

	const finish = (drop: boolean) => {
		window.removeEventListener("pointermove", onMove, true);
		window.removeEventListener("pointerup", onUp, true);
		window.removeEventListener("pointercancel", onCancel, true);
		window.removeEventListener("keydown", onKey, true);
		cancelAnimationFrame(scrollFrame);
		if (!dragging) return;
		ghost?.remove();
		line?.remove();
		delete document.documentElement.dataset.draggingBlock;
		end(drop);
	};

	const onUp = () => {
		const tapped = !dragging;
		finish(true);
		if (tapped) onTap?.();
	};
	const onCancel = () => finish(false);
	const onKey = (e: KeyboardEvent) => {
		if (e.key !== "Escape") return;
		e.preventDefault();
		e.stopPropagation();
		finish(false);
	};

	window.addEventListener("pointermove", onMove, true);
	window.addEventListener("pointerup", onUp, true);
	window.addEventListener("pointercancel", onCancel, true);
	window.addEventListener("keydown", onKey, true);
}
