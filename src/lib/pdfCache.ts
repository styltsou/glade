/**
 * The bytes of recently viewed PDFs, so coming back to one (a tab switch, a
 * split, reopening it) doesn't read the whole file over IPC again. Each entry
 * carries the stamp it was read under (the file's timestamp and its external
 * change count); another stamp means the file changed and is read again.
 * Kept small: PDFs can be large, and only the last few are worth holding.
 */
const LIMIT = 6;

type Entry = { stamp: string; bytes: Uint8Array };
const entries = new Map<string, Entry>();

/** The bytes read for `key` under `stamp`, or null when they may be stale. */
export function cachedPdf(key: string, stamp: string): Uint8Array | null {
  const entry = entries.get(key);
  if (!entry || entry.stamp !== stamp) return null;
  // Most recently used last, so the oldest is the first to go.
  entries.delete(key);
  entries.set(key, entry);
  return entry.bytes;
}

export function rememberPdf(key: string, stamp: string, bytes: Uint8Array) {
  entries.delete(key);
  entries.set(key, { stamp, bytes });
  while (entries.size > LIMIT) entries.delete(entries.keys().next().value!);
}

export function clearPdfCache() {
  entries.clear();
  places.clear();
}

/** Whether two reads of a file gave the same bytes. */
export function sameBytes(a: Uint8Array, b: Uint8Array) {
  if (a === b) return true;
  if (a.byteLength !== b.byteLength) return false;
  for (let index = 0; index < a.byteLength; index++) if (a[index] !== b[index]) return false;
  return true;
}

/**
 * Where each PDF tab was: the viewer's own view state (page, spot on it,
 * zoom), saved as the reader moves and applied when the tab's viewer opens
 * again after a tab switch. Keyed by tab and file, for this app run only.
 */
const PLACES_LIMIT = 50;
const places = new Map<string, unknown>();

export function pdfPlace<T>(key: string): T | null {
  return (places.get(key) as T | undefined) ?? null;
}

export function rememberPdfPlace(key: string, place: unknown) {
  places.delete(key);
  places.set(key, place);
  while (places.size > PLACES_LIMIT) places.delete(places.keys().next().value!);
}
