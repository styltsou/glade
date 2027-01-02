import { dayOf, formatMoment, type Day } from "@/lib/calendarDates";

/** What a new template for daily notes starts with: an example of a placeholder, and of what to fill in. */
export const STARTER = "# {{date:dddd D MMMM}}\n\n## Plan\n\n- \n\n## Notes\n";

const PLACEHOLDER = /\{\{\s*(?:(title)|(date|time)\s*(?::([^{}]*))?)\s*\}\}/gi;

/**
 * A template's text with its placeholders filled in, as Obsidian's core Templates does:
 * `{{title}}`, `{{date}}`, `{{time}}`, and the last two with a format, as in `{{date:dddd}}`.
 * `{{date}}` is the day of the note, which may not be today. What isn't known stays as written.
 */
export function fillTemplate(text: string, { day, title, now }: { day: Day; title: string; now: Date }): string {
  return text.replace(PLACEHOLDER, (written: string, isTitle?: string, kind?: string, format?: string) => {
    if (isTitle) return title;
    const date = kind!.toLowerCase() === "date";
    return formatMoment(format?.trim() || (date ? "YYYY-MM-DD" : "HH:mm"), date ? day : dayOf(now), now) ?? written;
  });
}
