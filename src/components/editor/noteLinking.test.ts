import { describe, expect, it } from "vitest";
import { useStore } from "@/store";
import { createNoteSearch, findMentionQuery } from "./noteLinking";

describe("findMentionQuery", () => {
  it.each([
    ["@", 0, ""],
    ["see @big", 4, "big"],
    ["one\n@two", 4, "two"],
    ["`code` @big", 7, "big"],
    ["```\ncode\n```\n@big", 13, "big"],
  ])("finds the mention in %j", (before, from, query) => {
    expect(findMentionQuery(before)).toEqual({ from, query, text: `@${query}` });
  });

  it.each(["me@example.com", "see @big plan", "@{2026-12-28}", "run `npm i @tiptap", "```css\n@media", "a@", "@a@b"])("finds none in %j", (before) => {
    expect(findMentionQuery(before)).toBeNull();
  });
});

it("suggests PDFs to link to only while they are shown", async () => {
  const file = (path: string) => ({ id: path, name: path, path, is_dir: false, children: [], modified: null, created_at: null, tags: [] });
  const initial = useStore.getState();
  useStore.setState({ target: { kind: "folder", path: "/n" }, entries: [file("plan.md"), file("plan.pdf")] as never });
  const found = async () => (await createNoteSearch().items("plan")).map((item) => item.id);
  expect(await found()).toEqual(["plan.md", "plan.pdf"]);
  useStore.setState({ showPdfs: false });
  expect(await found()).toEqual(["plan.md"]);
  useStore.setState(initial, true);
});
