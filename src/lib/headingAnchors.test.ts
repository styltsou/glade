import { describe, expect, it } from "vitest";
import { findSection, headingSlug, headingSlugs, linkSection } from "./headingAnchors";

describe("headingSlug", () => {
  it.each([
    ["Getting started", "getting-started"],
    ["Why it's fast (2)", "why-its-fast-2"],
    ["1.1  The Elements", "11--the-elements"],
    ["snake_case & more", "snake_case--more"],
    ["Σημειώσεις", "σημειώσεις"],
  ])("%s -> %s", (text, slug) => expect(headingSlug(text)).toBe(slug));

  it("numbers repeats, past names already taken", () => {
    expect(headingSlugs(["Setup", "Setup", "Setup 1", "Setup"])).toEqual(["setup", "setup-1", "setup-1-1", "setup-2"]);
  });
});

describe("linkSection", () => {
  it.each([
    ["#setup", "setup"],
    ["other.md#set%20up", "set up"],
    ["other.md#%", "%"],
    ["[[Other#Set up]]", "Set up"],
    ["[[#Set up]]", "Set up"],
    ["other.md", null],
    ["#", null],
  ])("%s -> %s", (href, section) => expect(linkSection(href)).toBe(section));
});

describe("findSection", () => {
  const headings = ["Title", "Set up", "Usage", "Set up"];
  it("takes the anchor, the heading's own text, or another tool's spelling of it", () => {
    expect(findSection(headings, "set-up")).toBe(1);
    expect(findSection(headings, "set-up-1")).toBe(3);
    expect(findSection(headings, "Set up")).toBe(1);
    expect(findSection(headings, "Set_Up")).toBe(1);
    expect(findSection(headings, "nowhere")).toBe(-1);
    expect(findSection(["???"], "!")).toBe(-1);
  });
});
