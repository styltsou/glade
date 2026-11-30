import { useMemo, type MouseEvent } from "react";
import MarkdownIt from "markdown-it";
import { useStore } from "@/store";
import { mentionTargets } from "@/lib/assistantMentions";
import { relativeTo } from "@/lib/paths";

/** Only known Markdown notes inside the open root may become clickable answer references. */
function notePath(href: string, root: string | null, paths: Set<string>): string | null {
  if (!root || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) return null;
  let path: string;
  try { path = decodeURIComponent(href.split(/[?#]/, 1)[0]).replace(/\\/g, "/"); }
  catch { return null; }
  const normalizedRoot = root.replace(/\\/g, "/");
  if (path.startsWith("/") || /^[a-z]:\//i.test(path)) path = relativeTo(normalizedRoot, path) ?? "";
  const parts = path.split("/").filter((part) => part && part !== ".");
  if (!parts.length || parts.some((part) => part.startsWith("."))) return null;
  const relative = parts.join("/");
  return /\.(md|markdown|mdx)$/i.test(relative) && paths.has(relative) ? relative : null;
}

// Raw HTML, network images, external navigation and unknown paths stay inert.
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable("image");
markdown.renderer.rules.link_open = (tokens, index, _options, env) => {
  const path = notePath(tokens[index].attrGet("href") ?? "", env.root, env.paths);
  env.links.push(!!path);
  return path ? `<button type="button" class="assistant-edit-note" data-note-link="${markdown.utils.escapeHtml(path)}">` : '<span class="underline decoration-muted-foreground/40">';
};
markdown.renderer.rules.link_close = (_tokens, _index, _options, env) => env.links.pop() ? "</button>" : "</span>";

export function AssistantMarkdown({ text }: { text: string }) {
  const { target, entries } = useStore.getState();
  const root = target?.kind === "folder" ? target.path : null;
  const html = useMemo(() => {
    const paths = new Set(mentionTargets(entries ?? []).filter((entry) => !entry.isDir).map((entry) => entry.path));
    return markdown.render(text, { root, paths, links: [] });
  }, [text, root, entries]);
  function openReference(event: MouseEvent<HTMLDivElement>) {
    const button = (event.target as Element).closest<HTMLButtonElement>("button[data-note-link]");
    if (!button || !event.currentTarget.contains(button)) return;
    const state = useStore.getState();
    if (state.target?.kind !== "folder" || state.target.path !== root) return;
    const paths = new Set(mentionTargets(state.entries ?? []).filter((entry) => !entry.isDir).map((entry) => entry.path));
    const path = notePath(button.dataset.noteLink ?? "", root, paths);
    if (path) void state.openNote(path);
  }
  return <div className="assistant-markdown" onClick={openReference} dangerouslySetInnerHTML={{ __html: html }} />;
}
