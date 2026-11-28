import { describe, expect, it } from "vitest";
import type { VaultEntry } from "@/types";
import { mentionTargets, notesInFolder, rankMentions } from "./assistantMentions";

const entry = (path: string, children?: VaultEntry[], modified: string | null = null): VaultEntry =>
  ({ id: path, name: path.split("/").pop()!.replace(/\.md$/, ""), path, is_dir: !!children, children: children ?? [], modified }) as VaultEntry;

const vault = [
  entry("projects", [
    entry("projects/glade.md", undefined, "2026-11-01"),
    entry("projects/archive", [entry("projects/archive/old-plan.md", undefined, "2025-01-01")]),
  ]),
  entry("plan.md", undefined, "2026-11-20"),
  entry("reading.md", undefined, "2026-10-01"),
];

describe("assistant mentions", () => {
  const targets = mentionTargets(vault);

  it("lists notes and folders with their parent folder", () => {
    expect(targets.map((t) => [t.path, t.parent, t.isDir])).toContainEqual(["projects/archive", "projects", true]);
    expect(targets.find((t) => t.path === "plan.md")?.parent).toBe("");
  });

  it("ranks name prefixes over name and path matches", () => {
    expect(rankMentions(targets, "pla", () => false).map((t) => t.path)).toEqual(["plan.md", "projects/archive/old-plan.md"]);
    expect(rankMentions(targets, "archive", () => false).map((t) => t.path)).toEqual(["projects/archive", "projects/archive/old-plan.md"]);
  });

  it("shows the most recently edited first with no query", () => {
    expect(rankMentions(targets, "", (t) => t.isDir, 2).map((t) => t.path)).toEqual(["plan.md", "projects/glade.md"]);
  });

  it("collects a folder's notes from every level below it", () => {
    expect(notesInFolder(targets, "projects").map((t) => t.path)).toEqual(["projects/glade.md", "projects/archive/old-plan.md"]);
  });
});
