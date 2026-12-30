/** Text drawn with box-drawing or block characters, whose lines only join at a tight line height. */
export function isTextDiagram(text: string): boolean {
  return /[\u2500-\u259f]/.test(text);
}
