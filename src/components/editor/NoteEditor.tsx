import { useEffect } from "react";
import { EditorContent, Editor } from "@tiptap/react";
import { Clock } from "lucide-react";
import { EditableTitle } from "./EditableTitle";
import { TagInput } from "@/components/TagInput";
import { RawEditor, type RawEditorHandle } from "./RawEditor";
import { PropertiesPanel } from "./PropertiesPanel";
import { WebPageCard } from "./WebPageCard";
import { EditorTools } from "./EditorTools";
import { TableControls } from "./tables/TableControls";
import { cn } from "@/lib/utils";
import { formatRelativeDate } from "@/lib/dates";

interface NoteEditorProps {
	activeNote: {
		title: string;
		path: string;
		updated: string | null;
		created: string | null;
		[key: string]: any;
	};
	editor: Editor | null;
	isRawMode: boolean;
	rawContent: string;
	/** Changes when another note is opened. */
	rawLoad: number;
	onRawChange: (value: string) => void;
	scrollRef: React.RefObject<HTMLDivElement | null>;
	onScroll: () => void;
	/** What the find bar is looking for, highlighted in the raw view. */
	findQuery?: string;
	currentMatchIndex?: number;
	caseSensitive?: boolean;
	wholeWord?: boolean;
	rawEditorRef?: React.Ref<RawEditorHandle>;
	isEditMode?: boolean;
	onExitEditMode?: () => void;
	/** Shown in place of the text, across the pane. */
	board?: React.ReactNode;
	/** Why a file that says it is a board isn't shown as one. */
	notice?: string | null;
}

export function NoteEditor({
	activeNote,
	editor,
	isRawMode,
	rawContent,
	rawLoad,
	onRawChange,
	scrollRef,
	onScroll,
	findQuery,
	currentMatchIndex,
	caseSensitive,
	wholeWord,
	rawEditorRef,
	isEditMode = false,
	board,
	notice,
}: NoteEditorProps) {
	// Update editor editable state when isEditMode changes
	useEffect(() => {
		if (editor) {
			editor.setEditable(isEditMode);
		}
	}, [editor, isEditMode]);

	return (
		<div
			ref={scrollRef as React.RefObject<HTMLDivElement>}
			onScroll={onScroll}
			// A board takes the width: its columns scroll to the pane's edges. Its name,
			// tags and properties are in the header, so the board starts right below it.
			className={cn("flex-1 overflow-auto note-scroll", board ? "px-8 py-3" : "px-16 py-8 @[46rem]/pane:px-24")}
		>
			<div className={board ? "flex min-h-full flex-col" : "max-w-215 mx-auto"}>
				{editor && <EditorTools editor={editor} scrollRef={scrollRef} raw={isRawMode} />}

				{!board && (
					<>
						<EditableTitle
							title={activeNote.title}
							path={activeNote.path}
							created={activeNote.created}
							onDone={() => {
								if (editor && isEditMode && !isRawMode && !board) editor.commands.focus("start");
							}}
						/>

						{activeNote.updated && (
							<div className="flex items-center gap-1.5 text-sm text-muted-foreground mb-4">
								<Clock className="w-4 h-4" />
								<span>Last edited {formatRelativeDate(activeNote.updated)}</span>
							</div>
						)}

						<div className="mb-8">
							<TagInput />
							<PropertiesPanel />
						</div>
					</>
				)}

				<WebPageCard path={activeNote.path} place="above" />

				{notice && (
					<p role="status" className="mb-4 rounded-lg border bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
						{notice}
					</p>
				)}

				{board && (
					// Its own box, so columns can scroll inside the height the pane has left.
					<div className="relative -mx-8 -mb-3 min-h-88 flex-1">
						<div className="absolute inset-0">{board}</div>
					</div>
				)}

				{isRawMode ? (
					<RawEditor
						ref={rawEditorRef}
						content={rawContent}
						load={rawLoad}
						onChange={onRawChange}
						findQuery={findQuery}
						currentMatchIndex={currentMatchIndex}
						caseSensitive={caseSensitive}
						wholeWord={wholeWord}
						readOnly={false}
					/>
				) : (
					// Mounted but hidden behind a board: the rest of the pane needs the editor's view.
					<EditorContent editor={editor} className={board ? "hidden" : "tiptap-editor-host"} />
				)}

				<WebPageCard path={activeNote.path} place="below" />

				{editor && isEditMode && !isRawMode && !board && <TableControls editor={editor} />}

			</div>
		</div>
	);
}
