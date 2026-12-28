import { useMemo, type MouseEvent } from "react";
import MarkdownIt from "markdown-it";
import { parseWikiLinks } from "@/components/editor/extensions/wikiLinks";
import { openLink } from "@/lib/openLink";

const markdown = new MarkdownIt({ html: false, linkify: true, breaks: true }).disable("image");
parseWikiLinks(markdown);

/** A card's Markdown. Its links open as they do in a note. */
export function CardText({ text, notePath }: { text: string; notePath: string }) {
  // The plugin writes a line break inside a card's line as <br>.
  const html = useMemo(() => markdown.render(text.replace(/<br\s*\/?>/gi, "\n")), [text]);

  const follow = (event: MouseEvent) => {
    const link = (event.target as Element).closest("a");
    if (!link) return;
    // Not an edit of the card, and never the window leaving the app.
    event.preventDefault();
    event.stopPropagation();
    const modifier = event.ctrlKey || event.metaKey;
    void openLink(link.getAttribute("href") ?? "", modifier, notePath, event.altKey ? "side" : modifier ? "tab" : "active");
  };

  return (
    <div
      className="min-w-0 break-words text-sm leading-5 [&_a]:cursor-pointer [&_a]:underline [&_a]:underline-offset-2 [&_code]:rounded [&_code]:bg-muted [&_code]:px-1 [&_code]:font-mono [&_code]:text-[0.9em] [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ol]:pl-4 [&_p+p]:mt-2 [&_pre]:overflow-x-auto [&_ul]:list-disc [&_ul]:pl-4"
      onClick={follow}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
