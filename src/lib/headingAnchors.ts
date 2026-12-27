import { wikiTarget } from "./links";

/**
 * Links to a section of a note: `#the-heading`, `other.md#the-heading` or
 * `[[Other#The heading]]`. Sections are named the way GitHub names them, so the
 * same links work there.
 */

/** A heading's text as an anchor: "Why it's fast (2)" is "why-its-fast-2". */
export function headingSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/** The anchor of each heading in a note, in order. Repeats are numbered: `setup`, `setup-1`. */
export function headingSlugs(texts: string[]): string[] {
  const used = new Set<string>();
  return texts.map((text) => {
    const base = headingSlug(text);
    let slug = base;
    for (let n = 1; used.has(slug); n++) slug = `${base}-${n}`;
    used.add(slug);
    return slug;
  });
}

/** Letters and digits only, for links written by hand or by tools that name sections in their own way. */
export const looseKey = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, "");

/** The section a link names, decoded; null when it names none. */
export function linkSection(href: string): string | null {
  const wiki = wikiTarget(href);
  const target = (wiki ?? href).trim();
  const at = target.indexOf("#");
  if (at < 0) return null;
  const section = target.slice(at + 1);
  if (wiki !== null) return section.trim() || null;
  try {
    return decodeURIComponent(section) || null;
  } catch {
    return section || null;
  }
}

/** Which of these headings a section name means, or -1. */
export function findSection(texts: string[], section: string): number {
  const exact = headingSlugs(texts).indexOf(section.toLowerCase());
  if (exact >= 0) return exact;
  const loose = looseKey(section);
  return loose ? texts.findIndex((text) => looseKey(text) === loose) : -1;
}
