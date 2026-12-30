import { useMemo, type MouseEvent } from "react";
import MarkdownIt from "markdown-it";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useStore } from "@/store";
import { mentionTargets } from "@/lib/assistantMentions";
import { relativeTo } from "@/lib/paths";
import { isTextDiagram } from "@/lib/textDiagram";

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

function webUrl(href: string): string | null {
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch { return null; }
}

// Raw HTML, network images, unknown note paths and non-web URL schemes stay inert.
const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true }).disable("image");
// `.md` is also a web TLD. A bare note filename must never become an external website.
markdown.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
markdown.renderer.rules.link_open = (tokens, index, _options, env) => {
  const href = tokens[index].attrGet("href") ?? "";
  const path = notePath(href, env.root, env.paths);
  const url = webUrl(href);
  if (path) {
    env.links.push("</button>");
    return `<button type="button" class="assistant-edit-note" data-note-link="${markdown.utils.escapeHtml(path)}">`;
  }
  if (url) {
    env.links.push('<span class="assistant-external-icon" aria-hidden="true">↗</span></a>');
    return `<a class="assistant-external-link" href="${markdown.utils.escapeHtml(url)}" target="_blank" rel="noopener noreferrer">`;
  }
  env.links.push("</span>");
  return '<span class="underline decoration-muted-foreground/40">';
};
const fence = markdown.renderer.rules.fence!;
markdown.renderer.rules.fence = (tokens, index, options, env, self) => {
  const html = fence(tokens, index, options, env, self);
  return isTextDiagram(tokens[index].content) ? html.replace("<pre", '<pre class="is-diagram"') : html;
};
markdown.renderer.rules.link_close = (_tokens, _index, _options, env) => env.links.pop();

export function AssistantMarkdown({ text }: { text: string }) {
  const { target, entries } = useStore.getState();
  const root = target?.kind === "folder" ? target.path : null;
  const html = useMemo(() => {
    const paths = new Set(mentionTargets(entries ?? []).filter((entry) => !entry.isDir).map((entry) => entry.path));
    return markdown.render(text, { root, paths, links: [] });
  }, [text, root, entries]);
  function openReference(event: MouseEvent<HTMLDivElement>) {
    const anchor = (event.target as Element).closest<HTMLAnchorElement>("a.assistant-external-link");
    if (anchor && event.currentTarget.contains(anchor)) {
      event.preventDefault();
      const url = webUrl(anchor.href);
      if (url) void openUrl(url).catch(() => {});
      return;
    }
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
