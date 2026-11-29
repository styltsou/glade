import { expect, it } from "vitest";
import { MAX_DIFF_LINES, diffCounts, lineDiff } from "./lineDiff";

it("shows changed lines with a little context, and counts them", () => {
  const before = ["# Plan", "", "- one", "- two", "- three", "- four", "- five", "- six"].join("\n");
  const after = ["# Plan", "", "- one", "- TWO", "- three", "- four", "- five", "- six", "- seven"].join("\n");
  const diff = lineDiff(before, after, 1)!;
  expect(diff).toEqual([
    { kind: "same", text: "- one" },
    { kind: "removed", text: "- two" },
    { kind: "added", text: "- TWO" },
    { kind: "same", text: "- three" },
    { kind: "same", text: "- six" },
    { kind: "added", text: "- seven" },
  ]);
  expect(diffCounts(diff)).toEqual({ added: 2, removed: 1 });
});

it("treats a new file as all added, ignores line endings, and gives up on very long texts", () => {
  expect(diffCounts(lineDiff("", "a\nb\n")!)).toEqual({ added: 2, removed: 0 });
  expect(lineDiff("a\r\nb\r\n", "a\nb\n")).toEqual([]);
  expect(lineDiff("x\n".repeat(MAX_DIFF_LINES + 1), "y")).toBeNull();
});
