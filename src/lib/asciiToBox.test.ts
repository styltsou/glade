import { describe, expect, it } from "vitest";
import { asciiToBox, boxToAscii } from "./asciiToBox";

const lines = (...rows: string[]) => rows.join("\n");

describe("asciiToBox", () => {
  it("redraws boxes, junctions and arrows without moving anything", () => {
    expect(asciiToBox(lines(
      "+--------+      +----+",
      "| Editor |----->| md |",
      "+---+----+      +----+",
      "    |",
      "    v",
    ))).toBe(lines(
      "┌────────┐      ┌────┐",
      "│ Editor │─────▶│ md │",
      "└───┬────┘      └────┘",
      "    │",
      "    ▼",
    ));
  });

  it("goes back to the same ASCII", () => {
    const ascii = lines("+---+      +---+", "| a |<---->| b |", "+-+-+      +---+", "  ^", "  |");
    expect(boxToAscii(asciiToBox(ascii))).toBe(ascii);
  });

  it("turns other box styles into ASCII and keeps lone symbols", () => {
    expect(boxToAscii(lines("╔═╗ ╭─╮", "║a║ │▼│", "╚═╝ ╰─╯  ▶ play")))
      .toBe(lines("+-+ +-+", "|a| |▼|", "+-+ +-+  ▶ play"));
  });

  it("redraws an arrow pointing into a box", () => {
    expect(asciiToBox(lines("  |", "  v", "+-+-+", "|   |", "+---+")))
      .toBe(lines("  │", "  ▼", "┌─┴─┐", "│   │", "└───┘"));
  });

  it("redraws tables and titled borders", () => {
    expect(asciiToBox(lines("+---+---+", "| a | b |", "+---+---+", "| c | d |", "+---+---+")))
      .toBe(lines("┌───┬───┐", "│ a │ b │", "├───┼───┤", "│ c │ d │", "└───┴───┘"));
    expect(asciiToBox(lines("+-- Title --+", "|           |", "+-----------+")))
      .toBe(lines("┌── Title ──┐", "│           │", "└───────────┘"));
  });

  it("redraws free-standing arrows beside a box", () => {
    expect(asciiToBox(lines("+---+", "| a |  <---  b  --->  c", "+---+")))
      .toBe(lines("┌───┐", "│ a │  ◀───  b  ───▶  c", "└───┘"));
  });

  it("leaves punctuation inside a diagram alone", () => {
    expect(asciiToBox(lines("+-------------------+", "| e-mail a->b c++ v |", "+-------------------+")))
      .toBe(lines("┌───────────────────┐", "│ e-mail a->b c++ v │", "└───────────────────┘"));
  });

  it("leaves text without a box unchanged", () => {
    for (const text of [
      "ls -la | grep --color foo",
      "i --> 0",
      "1 + 2 - 3",
      "| a | b |\n|---|---|\n| 1 | 2 |",
      "- one\n- two",
      "x = c++ + d--;",
    ]) expect(asciiToBox(text)).toBe(text);
  });
});
