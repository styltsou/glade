/**
 * Redraws an ASCII diagram (`+ - |` and arrow heads) with box-drawing characters, one character
 * for one, so nothing moves. Only shapes are touched: lines joined to a corner, and free-standing
 * arrows beside them. Text without a corner comes back unchanged.
 */
const UP = 1, RIGHT = 2, DOWN = 4, LEFT = 8;
// Indexed by the sides a line character connects to.
const GLYPHS = " │─└││┌├─┘─┴┐┤┬┼";
const HEADS: Record<string, string> = { ">": "▶", "<": "◀", v: "▼", "^": "▲" };

export function boxToAscii(text: string): string {
  const rows = text.split("\n").map((line) => Array.from(line));
  const isLine = (y: number, x: number) => /[\u2500-\u257f]/.test(rows[y]?.[x] ?? "");
  // A line, and not one that runs the other way, so it can lead into an arrow head.
  const leads = (y: number, x: number, across: RegExp) => isLine(y, x) && !across.test(rows[y][x]);
  const flat = /[─━═╌╍┄┅┈┉]/, upright = /[│┃║╎╏┆┇┊┋]/;
  return rows.map((row, y) => row.map((char, x) => {
    if (flat.test(char)) return "-";
    if (upright.test(char)) return "|";
    if (isLine(y, x)) return "+";
    // A triangle is an arrow head only at the end of a line; elsewhere it is just a character.
    if (char === "▶" && leads(y, x - 1, upright)) return ">";
    if (char === "◀" && leads(y, x + 1, upright)) return "<";
    if (char === "▼" && leads(y - 1, x, flat)) return "v";
    if (char === "▲" && leads(y + 1, x, flat)) return "^";
    return char;
  }).join("")).join("\n");
}

export function asciiToBox(text: string): string {
  const rows = text.split("\n").map((line) => Array.from(line));
  const at = (y: number, x: number) => rows[y]?.[x] ?? " ";
  const blank = (char: string) => /\s/.test(char);
  const edge = (char: string) => blank(char) || char === "|" || char === "+";

  // A head counts only where it can't be part of a word or an operator.
  const isHead = (y: number, x: number) => {
    const char = at(y, x);
    if (char === ">") return at(y, x - 1) === "-" && edge(at(y, x + 1));
    if (char === "<") return at(y, x + 1) === "-" && edge(at(y, x - 1));
    if (char !== "v" && char !== "^") return false;
    const line = at(char === "v" ? y - 1 : y + 1, x);
    return (line === "|" || line === "+") && blank(at(y, x - 1)) && blank(at(y, x + 1));
  };
  const joinsAcross = (y: number, x: number) => {
    const a = at(y, x), b = at(y, x + 1);
    if (a === "<") return b === "-" && isHead(y, x);
    if (b === ">") return a === "-" && isHead(y, x + 1);
    return (a === "-" || a === "+") && (b === "-" || b === "+");
  };
  const joinsDown = (y: number, x: number) => {
    const a = at(y, x), b = at(y + 1, x);
    // A head also joins the box it points into.
    if (a === "^") return (b === "|" || b === "+") && isHead(y, x);
    if (b === "v") return (a === "|" || a === "+") && isHead(y + 1, x);
    if (b === "^") return a === "+" && isHead(y + 1, x);
    if (a === "v") return b === "+" && isHead(y, x);
    return (a === "|" || a === "+") && (b === "|" || b === "+");
  };
  const sides = (y: number, x: number) =>
    (joinsDown(y - 1, x) ? UP : 0) | (joinsAcross(y, x) ? RIGHT : 0) |
    (joinsDown(y, x) ? DOWN : 0) | (joinsAcross(y, x - 1) ? LEFT : 0);

  const seen = new Set<string>();
  const corners: [number, number][][] = [];
  const arrows: [number, number][][] = [];
  rows.forEach((row, y) => row.forEach((_, x) => {
    if (seen.has(`${y},${x}`) || !sides(y, x)) return;
    const cells: [number, number][] = [[y, x]];
    seen.add(`${y},${x}`);
    let corner = false, head = false;
    // Grows while it is walked, until the whole shape is collected.
    for (const [cy, cx] of cells) {
      const mask = sides(cy, cx);
      if (at(cy, cx) === "+" && mask & (UP | DOWN) && mask & (LEFT | RIGHT)) corner = true;
      if (isHead(cy, cx)) head = true;
      const next: [number, number, number][] = [[UP, cy - 1, cx], [RIGHT, cy, cx + 1], [DOWN, cy + 1, cx], [LEFT, cy, cx - 1]];
      for (const [side, ny, nx] of next) {
        if (!(mask & side) || seen.has(`${ny},${nx}`)) continue;
        seen.add(`${ny},${nx}`);
        cells.push([ny, nx]);
      }
    }
    if (corner) corners.push(cells);
    // `--flag` and `a->b` are not arrows: one needs two cells of line and space around it.
    else if (head && cells.length > 2 && cells.every(([cy, cx]) => at(cy, cx) !== "-" && at(cy, cx) !== "<" || joinsAcross(cy, cx - 1) || edge(at(cy, cx - 1)))) arrows.push(cells);
  }));
  if (!corners.length) return text;

  const out = rows.map((row) => [...row]);
  for (const [y, x] of [...corners, ...arrows].flat()) {
    out[y][x] = isHead(y, x) ? HEADS[at(y, x)] : GLYPHS[sides(y, x)];
  }
  return out.map((row) => row.join("")).join("\n");
}
