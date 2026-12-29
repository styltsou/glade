import type { Editor } from '@tiptap/core';
import type { MentionNodeAttrs } from '@tiptap/extension-mention';
import { PluginKey } from '@tiptap/pm/state';
import { findSuggestionMatch, type SuggestionOptions, type SuggestionProps } from '@tiptap/suggestion';
import type { VaultEntry } from '@/types';
import { useStore } from '@/store';
import { invoke } from '@tauri-apps/api/core';
import { relativeLink } from '@/lib/links';
import { isListed } from '@/lib/shownFiles';
import { paneNotePath } from './extensions/PaneNote';

export interface SuggestionItem {
  id: string;
  label: string;
  folder?: string;
  modified?: string | null;
}

type SuggestionCallback = (props: SuggestionProps<SuggestionItem, MentionNodeAttrs>) => void;
const callbacks = new WeakMap<Editor, { update: SuggestionCallback; close: () => void }>();
type NearbyNote = { name: string; path: string };
const searches = new WeakMap<Editor, ReturnType<typeof createNoteSearch>>();
const pluginKey = new PluginKey('noteLinkSuggestion');

export function findWikiLinkQuery(before: string) {
  const match = /(?<![!\[])\[\[([^\[\]|\r\n\0]*)$/.exec(before);
  if (!match || (/\\+$/.exec(before.slice(0, match.index))?.[0].length ?? 0) % 2 === 1) return null;
  return { from: match.index, query: match[1], text: match[0] };
}

/** An `@` being typed in Markdown source: after a space or at a line's start, as in notes, and not in code. `@{` is a date in the Obsidian Kanban plugin. */
export function findMentionQuery(before: string) {
  const match = /(?<!\S)@([^\s@{]*)$/.exec(before);
  if (!match) return null;
  const fences = before.match(/^[ \t]*(?:```|~~~)/gm)?.length ?? 0;
  const line = before.slice(before.lastIndexOf('\n') + 1);
  if (fences % 2 === 1 || (line.match(/`+/g)?.length ?? 0) % 2 === 1) return null;
  return { from: match.index, query: match[1], text: match[0] };
}

export function selectedNoteLink(from: string, id: string, title: string | null | undefined, useWiki: boolean) {
  const windows = /^Win/i.test(navigator.platform);
  const relative = windows ? relativeLink(from.replace(/\\/g, '/'), id.replace(/\\/g, '/')) : relativeLink(from, id);
  const label = title || id;
  const target = decodeURIComponent(relative.startsWith('../') ? relative : `./${relative}`);
  // Wiki targets are literal filenames. Use Markdown when a delimiter would change the target or label.
  const wikiAlias = useWiki && !/[#|\[\]\r\n]/.test(target) && !/[|\[\]\r\n]/.test(label);
  return { label, href: wikiAlias ? `[[${target}]]` : relative, wikiAlias };
}

export function createNoteSearch() {
  let nearby: { file: string; notes: Promise<NearbyNote[]> } | undefined;

  async function items(query: string, file?: string | null): Promise<SuggestionItem[]> {
    const { entries, target, showPdfs } = useStore.getState();
    const needle = query.trim().toLowerCase();

    // A loose file has no folder to search: offer the files next to it.
    if (target?.kind === 'file' && file) {
      if (nearby?.file !== file) {
        const notes = invoke<NearbyNote[]>('list_dir_markdown', { file }).catch(() => []);
        nearby = { file, notes };
      }
      const siblings = await nearby.notes;
      return siblings
        .filter((note) => note.name.toLowerCase().includes(needle) || note.path.toLowerCase().includes(needle))
        .slice(0, 10)
        .map((note) => ({ id: note.path, label: note.name }));
    }

    const allNotes: SuggestionItem[] = [];
    const flatten = (items: VaultEntry[], parentFolder?: string) => {
      for (const item of items ?? []) {
        if (item.is_dir) {
          flatten(item.children, item.path);
        } else if (isListed(item.path, showPdfs)) {
          allNotes.push({ id: item.id, label: item.name, folder: parentFolder, modified: item.modified });
        }
      }
    };
    flatten(entries);

    if (!needle) {
      return allNotes.sort((a, b) => {
        const aTime = a.modified ? new Date(a.modified).getTime() : 0;
        const bTime = b.modified ? new Date(b.modified).getTime() : 0;
        return bTime - aTime;
      }).slice(0, 10);
    }

    return allNotes
      .filter((item) => item.label.toLowerCase().includes(needle) || item.id.toLowerCase().includes(needle))
      .slice(0, 10);
  }

  return { items, reset: () => { nearby = undefined; } };
}

export function registerSuggestionCallbacks(
  editor: Editor,
  update: SuggestionCallback,
  close: () => void,
) {
  callbacks.set(editor, { update, close });
}

export function unregisterSuggestionCallbacks(editor: Editor) {
  callbacks.delete(editor);
}

export default {
  pluginKey,
  allowSpaces: true,
  findSuggestionMatch: (config) => {
    const { $position } = config;
    const before = $position.parent.textBetween(0, $position.parentOffset, undefined, '\0');
    const match = findWikiLinkQuery(before);
    if (!match) return findSuggestionMatch({ ...config, allowSpaces: false });
    if ($position.marks().some((mark) => mark.type.spec.code || mark.type.name === 'link')) return null;
    return {
      range: { from: $position.start() + match.from, to: $position.pos },
      query: match.query,
      text: match.text,
    };
  },

  command: ({ editor, range, props }) => {
    const active = pluginKey.getState(editor.state);
    if (!active?.active || active.range.from !== range.from || active.range.to !== range.to) return;
    const from = paneNotePath(editor) ?? useStore.getState().activeNote?.path;
    if (!from || !props.id) return;
    const { label, href, wikiAlias } = selectedNoteLink(from, props.id, props.label, active.text.startsWith('[['));
    editor
      .chain()
      .focus()
      .insertContentAt(range, [
        { type: 'text', text: label, marks: [{ type: 'link', attrs: { href, wikiAlias } }] },
        { type: 'text', text: ' ' },
      ])
      .run();
  },

  items: ({ editor, query }) => {
    let search = searches.get(editor);
    if (!search) {
      search = createNoteSearch();
      searches.set(editor, search);
    }
    return search.items(query, paneNotePath(editor) ?? useStore.getState().activeNote?.path);
  },

  render: () => {
    const update: SuggestionCallback = (props) => {
      const active = pluginKey.getState(props.editor.state);
      if (active?.active && active.text === props.text && active.range.from === props.range.from) {
        callbacks.get(props.editor)?.update(props);
      }
    };
    return {
      onStart: update,
      onUpdate: update,
      onExit: ({ editor }) => {
        searches.delete(editor);
        callbacks.get(editor)?.close();
      },
    };
  },
} satisfies Omit<SuggestionOptions<SuggestionItem, MentionNodeAttrs>, 'editor'>;
