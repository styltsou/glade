import { useMemo } from "react";
import MarkdownIt from "markdown-it";

// Preview only: raw HTML, network images, active diagrams and navigation stay inert.
const markdown = new MarkdownIt({ html: false, linkify: false, breaks: true }).disable("image");
markdown.renderer.rules.link_open = () => '<span class="underline decoration-muted-foreground/40">';
markdown.renderer.rules.link_close = () => "</span>";

export function AssistantMarkdown({ text }: { text: string }) {
  const html = useMemo(() => markdown.render(text), [text]);
  return <div className="assistant-markdown" dangerouslySetInnerHTML={{ __html: html }} />;
}
