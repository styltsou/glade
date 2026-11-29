import { describe, expect, it } from "vitest";
import type { VaultEntry } from "@/types";
import { addEntryToTree, moveEntryInTree, removeEntryFromTree, updateEntryInTree } from "./tree";

const note = (path: string, name = path.split("/").pop()!.replace(/\.md$/, "")): VaultEntry =>
  ({ id: path, name, path, is_dir: false, children: [], modified: null } as unknown as VaultEntry);
const folder = (path: string, children: VaultEntry[] = []): VaultEntry =>
  ({ id: path, name: path.split("/").pop()!, path, is_dir: true, children, modified: null } as unknown as VaultEntry);

const tree = () => [
  folder("work", [note("work/plan.md", "Plan"), folder("work/archive", [note("work/archive/old.md")])]),
  folder("home"),
  note("inbox.md"),
];
const paths = (entries: VaultEntry[]): string[] => entries.flatMap((e) => [e.path, ...paths(e.children)]);

describe("sidebar tree updates", () => {
  it("adds entries at the root or at the top of a nested folder", () => {
    expect(addEntryToTree(tree(), undefined, note("new.md"))[0].path).toBe("new.md");
    const nested = addEntryToTree(tree(), "work/archive", note("work/archive/new.md"));
    expect(nested[0].children[1].children.map((e) => e.path)).toEqual(["work/archive/new.md", "work/archive/old.md"]);
  });

  it("removes an entry wherever it is, with its children", () => {
    expect(paths(removeEntryFromTree(tree(), "work/archive/old.md"))).not.toContain("work/archive/old.md");
    expect(paths(removeEntryFromTree(tree(), "work"))).toEqual(["home", "inbox.md"]);
  });

  it("moves a folder with its descendants, renaming the folder but not notes", () => {
    const moved = moveEntryInTree(tree(), "work", "home/projects");
    expect(paths(moved)).toEqual(["home", "home/projects", "home/projects/plan.md", "home/projects/archive", "home/projects/archive/old.md", "inbox.md"]);
    const projects = moved[0].children[0];
    expect(projects.name).toBe("projects");
    expect(projects.children[0].name).toBe("Plan");
  });

  it("moves a note to the root and keeps its title", () => {
    const moved = moveEntryInTree(tree(), "work/plan.md", "plan.md");
    expect(moved[0]).toMatchObject({ path: "plan.md", name: "Plan" });
    expect(paths(moved[1].children)).toEqual(["work/archive", "work/archive/old.md"]);
  });

  it("leaves the tree unchanged when the source is missing", () => {
    const original = tree();
    expect(moveEntryInTree(original, "nowhere.md", "home/nowhere.md")).toBe(original);
  });

  it("updates one entry's fields in place", () => {
    const updated = updateEntryInTree(tree(), "work/archive/old.md", { name: "Old notes" });
    expect(updated[0].children[1].children[0].name).toBe("Old notes");
    expect(updated[2].name).toBe("inbox");
  });
});
