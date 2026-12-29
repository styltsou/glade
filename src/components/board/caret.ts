/** Same length, but with nothing in a link's address to mistake for the text around it. */
const blankAddresses = (source: string) => source
  .replace(/\]\([^)\n]*\)/g, (address) => "\0".repeat(address.length))
  .replace(/\[\[[^\]|\n]*\|/g, (address) => "\0".repeat(address.length));

/**
 * Where in some Markdown the caret goes, given the text shown before it once
 * rendered: what is shown is found in the source in order, past the syntax.
 */
export function sourceCaret(source: string, before: string): number {
  const readable = blankAddresses(source);
  const wanted = before.replace(/\s+/g, "");
  if (!wanted) return /^\s*(?:(?:[-*+]|\d+[.)]|#+|>)\s+)*(?:\[[ xX]\]\s+)?/.exec(source)![0].length;
  let at = 0;
  for (const char of wanted) {
    const next = readable.indexOf(char, at);
    if (next < 0) return source.length;
    at = next + char.length;
  }
  return /\s$/.test(before) && /\s/.test(source[at] ?? "") ? at + 1 : at;
}

/** The text shown in `box` before a click; null when the click wasn't on text in it. */
export function textBefore(box: Element, x: number, y: number): string | null {
  const range = document.caretRangeFromPoint?.(x, y);
  if (!range || !box.contains(range.startContainer)) return null;
  range.setStart(box, 0);
  return range.toString();
}

/** What decides where the text of a field breaks and how large it is. */
const TEXT_STYLES = [
  "boxSizing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "fontFamily", "fontSize", "fontStyle", "fontWeight", "fontStretch", "fontVariant", "fontFeatureSettings", "fontKerning",
  "letterSpacing", "wordSpacing", "lineHeight", "textAlign", "textIndent", "textTransform", "tabSize", "wordBreak", "overflowWrap", "direction",
] as const;

/**
 * Where on screen the character at `at` in a text field is. A field doesn't tell, so its
 * text is laid out again, unseen, in an element that does.
 */
export function characterBox(field: HTMLTextAreaElement, at: number): { left: number; top: number; bottom: number } {
  const copy = document.createElement("div");
  const styles = getComputedStyle(field);
  for (const name of TEXT_STYLES) copy.style[name] = styles[name];
  Object.assign(copy.style, {
    position: "fixed", top: "0", left: "0", visibility: "hidden", borderStyle: "solid", whiteSpace: "pre-wrap",
    width: `${field.offsetWidth}px`,
  });
  const mark = document.createElement("span");
  // The rest of the word goes with it, or it could stay on a line the word doesn't fit on.
  mark.textContent = field.value[at] ?? "\u200b";
  copy.append(field.value.slice(0, at), mark, field.value.slice(at + 1));
  document.body.append(copy);
  const origin = copy.getBoundingClientRect();
  const place = mark.getBoundingClientRect();
  copy.remove();
  const box = field.getBoundingClientRect();
  const top = box.top + place.top - origin.top - field.scrollTop;
  return { left: box.left + place.left - origin.left, top, bottom: top + place.height };
}
