import { useEffect, useMemo, useRef, useState } from "react";
import { NodeViewWrapper, type NodeViewProps } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover";
import { Tip } from "@/components/ui/tooltip";
import { blockTex, cleanInlineTex } from "@/lib/math";
import { loadMath, mathReady, renderMath } from "@/lib/renderMath";
import { EDIT_MATH_EVENT, type EditMathDetail } from "./Math";

/** A formula in the note, and the field its source is edited in. */
export function MathView({ node, editor, getPos, selected, updateAttributes, deleteNode }: NodeViewProps) {
	const block = node.type.name === "mathBlock";
	const tex: string = node.attrs.tex;
	const display = block || node.attrs.display;

	const [ready, setReady] = useState(mathReady);
	useEffect(() => {
		if (!ready) void loadMath().then(() => setReady(true));
	}, [ready]);
	const rendered = useMemo(() => (tex.trim() ? renderMath(tex, display) : null), [tex, display, ready]);

	/** The text in the field, or null while it is closed. */
	const [draft, setDraft] = useState<string | null>(null);
	/** The source as the field opened, for Escape. */
	const before = useRef(tex);
	const open = () => {
		if (!editor.isEditable || draft !== null) return;
		before.current = tex;
		setDraft(block ? tex.replace(/^(?:[ \t]*\n)+|\s+$/g, "") : tex);
	};

	const openRef = useRef(open);
	openRef.current = open;
	useEffect(() => {
		const storage = (editor.storage as any).mathBlock;
		if (storage.pending !== null && storage.pending === getPos()) {
			storage.pending = null;
			openRef.current();
		}
		const listen = (event: Event) => {
			const detail = (event as CustomEvent<EditMathDetail>).detail;
			if (detail.editor !== editor || detail.pos !== getPos()) return;
			storage.pending = null;
			openRef.current();
		};
		window.addEventListener(EDIT_MATH_EVENT, listen);
		return () => window.removeEventListener(EDIT_MATH_EVENT, listen);
	}, [editor, getPos]);

	// The note follows the field as it is typed in, so nothing is lost if the field goes away.
	const change = (value: string) => {
		setDraft(value);
		updateAttributes({ tex: block ? blockTex(value, before.current) : cleanInlineTex(value, display) });
	};

	/** Close the field. With `refocus`, the cursor goes on after the formula. */
	const close = (refocus: boolean, cancel = false) => {
		setDraft(null);
		const pos = getPos();
		if (pos === undefined) return;
		if (cancel && tex !== before.current) updateAttributes({ tex: before.current });
		const empty = !(cancel ? before.current : (editor.state.doc.nodeAt(pos)?.attrs.tex ?? "")).trim();
		if (empty) deleteNode();
		if (!refocus) return;
		const end = empty ? pos : pos + node.nodeSize;
		const { doc } = editor.state;
		editor.view.dispatch(editor.state.tr.setSelection(TextSelection.near(doc.resolve(Math.min(end, doc.content.size)))).scrollIntoView());
		editor.view.focus();
	};

	const Tag = block ? "div" : "span";
	return (
		<NodeViewWrapper as={Tag} className={block ? "math-block" : "math-inline"} data-selected={selected || draft !== null || undefined}>
			<Popover open={draft !== null} onOpenChange={(next) => !next && close(false)}>
				<PopoverAnchor asChild>
					<Tag className="math-rendered" onClick={open} contentEditable={false}>
						{rendered?.html != null ? (
							<Tag dangerouslySetInnerHTML={{ __html: rendered.html }} />
						) : (
							<Tip label={rendered?.error}>
								<Tag className={rendered?.error ? "math-source math-error" : "math-source"}>
									{tex.trim() || "Empty formula"}
								</Tag>
							</Tip>
						)}
					</Tag>
				</PopoverAnchor>
				{/* Gone as soon as it closes: one reopened while fading out would not take the keyboard. */}
				{draft !== null && <PopoverContent
					side="bottom"
					sideOffset={6}
					className="w-[min(26rem,calc(100vw-2rem))] p-2"
					onCloseAutoFocus={(e) => e.preventDefault()}
					// Its own Escape handling restores the source first.
					onEscapeKeyDown={(e) => e.preventDefault()}
				>
					<textarea
						autoFocus
						aria-label="LaTeX source"
						className="math-field"
						rows={block ? 3 : 1}
						spellCheck={false}
						placeholder={block ? "\\int_0^1 x^2 \\, dx" : "E = mc^2"}
						value={draft}
						onFocus={(e) => e.currentTarget.setSelectionRange(e.currentTarget.value.length, e.currentTarget.value.length)}
						onChange={(e) => change(e.target.value)}
						onKeyDown={(e) => {
							// Keys typed here stay out of the app's shortcuts.
							e.stopPropagation();
							if (e.nativeEvent.isComposing) return;
							const done = e.key === "Enter" && (block ? e.ctrlKey || e.metaKey : !e.shiftKey);
							if (!done && e.key !== "Escape") return;
							e.preventDefault();
							close(true, e.key === "Escape");
						}}
					/>
					<div className="math-hint">
						{rendered?.error ? (
							<span className="math-error">{rendered.error}</span>
						) : (
							<span>{block ? "Ctrl+Enter to finish" : "Enter to finish"}, Esc to undo</span>
						)}
					</div>
				</PopoverContent>}
			</Popover>
		</NodeViewWrapper>
	);
}
