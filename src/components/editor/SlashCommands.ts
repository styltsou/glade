import { Extension } from '@tiptap/core';
import { OPEN_LINK_FORM_EVENT } from "./LinkUrlForm";
import { Suggestion } from '@tiptap/suggestion';
import { PluginKey } from 'prosemirror-state';
import type { SuggestionProps, SuggestionKeyDownProps } from '@tiptap/suggestion';
import type { Editor } from '@tiptap/react';
import { useStore } from '@/store';
import { pickImage } from '@/lib/insertImage';
import { askAI } from '@/lib/assistant';
import { insertMathBlock } from './extensions/Math';
import { AI_ENABLED } from '@/lib/features';

export interface SlashCommandItem {
  id: string;
  label: string;
  icon: string;
  command: string;
  /** How the block is written in markdown, shown muted beside the name. */
  markdown?: string;
  /** Other words that find it. */
  keywords?: string;
  /** Turns the whole note into something else, so only offered while it has no text. */
  emptyNoteOnly?: boolean;
}

export const slashCommandsList: SlashCommandItem[] = [
  ...(AI_ENABLED ? [{ id: "ai", label: "Write with AI", icon: "Sparkles", command: "assistant" }] : []),
  { id: "text", label: "Text", icon: "Type", command: "paragraph" },
  { id: "h1", label: "Heading 1", icon: "H1", command: "heading1", markdown: "#" },
  { id: "h2", label: "Heading 2", icon: "H2", command: "heading2", markdown: "##" },
  { id: "h3", label: "Heading 3", icon: "H3", command: "heading3", markdown: "###" },
  { id: "h4", label: "Heading 4", icon: "H4", command: "heading4", markdown: "####" },
  { id: "bullet", label: "Bullet list", icon: "List", command: "bulletList", markdown: "-" },
  { id: "ordered", label: "Ordered list", icon: "ListOrdered", command: "orderedList", markdown: "1." },
  { id: "task", label: "Task list", icon: "CheckSquare", command: "taskList", markdown: "- [ ]" },
  { id: "quote", label: "Blockquote", icon: "Quote", command: "blockquote", markdown: ">" },
  { id: "code", label: "Code block", icon: "Code", command: "codeBlock", markdown: "```" },
  { id: "table", label: "Table", icon: "Table", command: "table", markdown: "| |" },
  { id: "hr", label: "Separator", icon: "Minus", command: "horizontalRule", markdown: "---" },
  { id: "diagram", label: "Diagram", icon: "GitBranch", command: "mermaidBlock", markdown: "```mermaid" },
  { id: "math", label: "Math block", icon: "Sigma", command: "mathBlock", markdown: "$$", keywords: "latex equation formula" },
  { id: "kanban", label: "Kanban board", icon: "Kanban", command: "kanban", keywords: "kanban board", emptyNoteOnly: true },
  { id: "link", label: "Add link", icon: "Link2", command: "link", markdown: "[]()" },
  { id: "image", label: "Image", icon: "Image", command: "image", markdown: "![]()", keywords: "image grid gallery" },
];

export function getSlashCommands(query: string, emptyNote = false): SlashCommandItem[] {
  const offered = slashCommandsList.filter((item) => emptyNote || !item.emptyNoteOnly);
  if (!query) {
    return offered;
  }
  const normalizedQuery = query.toLowerCase();
  const expandedQueries = [normalizedQuery];

  const headingMatch = normalizedQuery.match(/^h(\d+)$/);
  if (headingMatch) {
    expandedQueries.push(`heading ${headingMatch[1]}`);
  }

  return offered.filter((item) =>
    expandedQueries.some((term) => item.label.toLowerCase().includes(term) || item.keywords?.includes(term))
  );
}

export const slashCommandsPluginKey = new PluginKey('slashCommands');

type SlashCommandCallback = (props: SuggestionProps<SlashCommandItem>) => void;
type ExitCallback = () => void;

const callbacks = new WeakMap<Editor, {
  onStart: SlashCommandCallback;
  onUpdate: SlashCommandCallback;
  onExit: ExitCallback;
}>();

export function registerSlashCommandCallbacks(
  editor: Editor,
  onStart: SlashCommandCallback,
  onUpdate: SlashCommandCallback,
  onExit: ExitCallback
) {
  callbacks.set(editor, { onStart, onUpdate, onExit });
}

export function unregisterSlashCommandCallbacks(editor: Editor) {
  callbacks.delete(editor);
}

export function executeSlashCommand(editor: Editor, range: { from: number; to: number }, command: string) {
  const text = editor.state.doc.textBetween(range.from, range.to);
  const slashPos = text.lastIndexOf('/');
  const deleteEnd = slashPos > 0 ? range.from + slashPos + 1 : range.to;
  
  const cursorPos = range.from;
  
  editor.chain().focus().deleteRange({
    from: range.from,
    to: deleteEnd,
  }).run();
  
  editor.commands.setTextSelection({
    from: cursorPos,
    to: cursorPos,
  });
  
  switch (command) {
    case "assistant":
      askAI(editor);
      break;
    case "paragraph":
      editor.chain().focus().setParagraph().run();
      break;
    case "heading1":
      editor.chain().focus().toggleHeading({ level: 1 }).run();
      break;
    case "heading2":
      editor.chain().focus().toggleHeading({ level: 2 }).run();
      break;
    case "heading3":
      editor.chain().focus().toggleHeading({ level: 3 }).run();
      break;
    case "heading4":
      editor.chain().focus().toggleHeading({ level: 4 }).run();
      break;
    case "bulletList":
      editor.chain().focus().toggleBulletList().run();
      break;
    case "orderedList":
      editor.chain().focus().toggleOrderedList().run();
      break;
    case "taskList":
      editor.chain().focus().toggleTaskList().run();
      break;
    case "blockquote":
      editor.chain().focus().toggleBlockquote().run();
      break;
    case "codeBlock":
      editor.chain().focus().toggleCodeBlock().run();
      break;
    case "table":
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
      break;
    case "horizontalRule":
      editor.chain().focus().setHorizontalRule().run();
      break;
    case "link":
      // Handled by CaretLinkPopover: an inline form at the caret, not a system dialog.
      window.dispatchEvent(new CustomEvent(OPEN_LINK_FORM_EVENT, { detail: editor }));
      break;
    case "image":
      void pickImage(editor, (editor.storage as any)?.paneNote?.path);
      break;
    case "kanban": {
      const path = (editor.storage as any).paneNote?.path;
      if (path) void useStore.getState().makeBoard(path);
      break;
    }
    case "mermaidBlock":
      editor.chain().focus().insertContent({
        type: 'mermaidBlock',
        attrs: { source: 'graph TD\n  A[Start] --> B[End]' },
      }).run();
      break;
    case "mathBlock":
      insertMathBlock(editor);
      break;
    default:
      break;
  }
}

export const SlashCommands = Extension.create<{ omit: string[] }>({
  name: 'slashCommands',

  /** Commands that make no sense where this editor is, by id. */
  addOptions() {
    return { omit: [] };
  },

  addProseMirrorPlugins() {
    const { omit } = this.options;
    return [
      Suggestion({
        pluginKey: slashCommandsPluginKey,
        editor: this.editor,
        char: '/',
        command: ({ editor, range, props }: { editor: Editor; range: { from: number; to: number }; props: SlashCommandItem }) => {
          executeSlashCommand(editor, range, props.command);
        },
        items: ({ query, editor }: { query: string; editor: Editor }) => {
          // Nothing but this command being typed: the title is kept apart from the text.
          const { doc } = editor.state;
          const empty = doc.childCount === 1 && doc.firstChild!.type.name === "paragraph" && doc.firstChild!.textContent === `/${query}`;
          return getSlashCommands(query, empty).filter((item) => !omit.includes(item.id));
        },
        render: () => {
          return {
            onStart: (props: SuggestionProps<SlashCommandItem>) => {
              if (!props.clientRect) {
                return;
              }
              callbacks.get(this.editor)?.onStart(props);
            },
            onUpdate: (props: SuggestionProps<SlashCommandItem>) => {
              if (!props.clientRect) {
                return;
              }
              callbacks.get(this.editor)?.onUpdate(props);
            },
            onKeyDown: (props: SuggestionKeyDownProps) => {
              if (props.event.key === 'Escape') {
                callbacks.get(this.editor)?.onExit();
                return true;
              }
              return false;
            },
            onExit: () => {
              callbacks.get(this.editor)?.onExit();
            },
          };
        },
      }),
    ];
  },
});
