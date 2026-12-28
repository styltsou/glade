/**
 * The `type:` filter in the command palette: `type:note`, `type:board` or `type:pdf`
 * (plurals work too). A file has one type, so several together mean any of them.
 */

export const FILE_TYPES = ["note", "board", "pdf"] as const;
export type FileType = (typeof FILE_TYPES)[number];

export interface TypeQuery {
  /** The types asked for, null when there is no filter. Empty when none exists by that name. */
  types: FileType[] | null;
  /** The type still being typed at the end of the query, if it isn't a whole one yet. */
  partial: string | null;
  /** The query without its type tokens, otherwise as typed. */
  rest: string;
}

const TOKEN = /(^|\s)type:(\S*)/gi;

export function parseTypeQuery(query: string): TypeQuery {
  const types = new Set<FileType>();
  let filtered = false;
  let partial: string | null = null;
  const rest = query.replace(TOKEN, (token: string, space: string, typed: string, index: number) => {
    const value = typed.toLowerCase();
    const exact = FILE_TYPES.find((t) => value === t || value === `${t}s`);
    if (exact) types.add(exact);
    else if (index + token.length === query.length) partial = value;
    if (value) filtered = true;
    return space;
  });
  // A half-typed type narrows the list already, unless whole ones do.
  if (partial && types.size === 0) {
    for (const t of FILE_TYPES) if (t.startsWith(partial)) types.add(t);
  }
  return { types: filtered ? [...types] : null, partial, rest };
}
