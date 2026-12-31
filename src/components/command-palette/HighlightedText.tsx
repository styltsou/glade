import { Fragment } from "react";
import { InlineSeparator } from "@/components/ui/separator";

/** What the search puts between a board's cards, where a line is drawn. */
const BETWEEN_ITEMS = "\u001f";

interface HighlightedTextProps {
  text: string;
  query: string;
}

export function HighlightedText({ text, query }: HighlightedTextProps) {
  if (text.includes(BETWEEN_ITEMS)) {
    return <>{text.split(BETWEEN_ITEMS).map((item, i) => <Fragment key={i}>{i > 0 && <InlineSeparator />}<HighlightedText text={item.trim()} query={query} /></Fragment>)}</>;
  }
  if (!query.trim()) return <>{text}</>;

  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (terms.length === 0) return <>{text}</>;

  // Escape special characters for regex and create a pattern that matches any of the terms
  const escapedTerms = terms.map((t) =>
    t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  const regex = new RegExp(`(${escapedTerms.join("|")})`, "gi");

  const parts = text.split(regex);

  return (
    <>
      {parts.map((part, i) =>
        regex.test(part) ? (
          <span key={i} className="bg-primary/20 text-primary px-[1px] rounded-xs font-medium">
            {part}
          </span>
        ) : (
          part
        ),
      )}
    </>
  );
}
