import { describe, expect, it } from "vitest";
import { describeChanges, describePermission, describeTool, inFolder, lineText, nameNote } from "./friendlyActivity";

const titles: Record<string, string> = { "roadmap.md": "2027 Roadmap", "ideas/launch.md": "Launch ideas", "index.md": "Index" };
const titleOf = (path: string) => titles[path];
const root = "/notes";

describe("plain wording for agent activity", () => {
  it("names notes by title, files by name, and only inside the folder", () => {
    expect(inFolder("/notes/a/b.md", root)).toBe("a/b.md");
    expect(inFolder("/elsewhere/b.md", root)).toBeNull();
    expect(nameNote("/notes/roadmap.md", root, titleOf)).toEqual({ path: "roadmap.md", name: "2027 Roadmap" });
    expect(nameNote("/notes/untitled-2.md", root, titleOf)).toEqual({ path: "untitled-2.md", name: "untitled-2" });
    expect(nameNote("/notes/data.csv", root, titleOf)).toEqual({ path: null, name: "data.csv" });
  });

  it("describes each kind of step without quoting commands", () => {
    const say = (tool: Parameters<typeof describeTool>[0]) => { const line = describeTool(tool, root, titleOf); return line && lineText(line); };
    expect(say({ id: "1", kind: "read", status: "in_progress", locations: ["/notes/roadmap.md"] })).toBe("Reading 2027 Roadmap");
    expect(say({ id: "2", kind: "edit", status: "completed", diffs: [{ path: "/notes/roadmap.md", old: "a", new: "b" }] })).toBe("Edited 2027 Roadmap");
    expect(say({ id: "3", kind: "edit", status: "completed", diffs: [{ path: "/notes/ideas/launch.md", old: null, new: "# Launch ideas" }] })).toBe("Created Launch ideas");
    expect(say({ id: "4", kind: "execute", title: "rm -rf old-drafts", status: "completed" })).toBe("Ran a command");
    expect(say({ id: "5", kind: "execute", status: "failed" })).toBe("A command didn't work");
    expect(say({ id: "6", kind: "search", status: "completed", locations: ["/notes/index.md"] })).toBe("Searched your notes");
    expect(say({ id: "7", kind: "think", status: "completed" })).toBeNull();
    expect(say({ id: "8", kind: "read", status: "completed", locations: ["/notes/a.md", "/notes/b.md", "/notes/c.md", "/notes/d.md", "/notes/e.md"] })).toBe("Read a, b, c and 2 more");
    expect(say({ id: "9", kind: "delete", status: "pending", locations: ["/notes/a.md", "/notes/b.md"] })).toBe("Deleting a and b");
    expect(say({ id: "10", kind: "read", locations: ["/notes/roadmap.md", "./roadmap.md"] })).toBe("Reading 2027 Roadmap");
  });

  it("names files in simple shell reads, including chained reads and quoted paths", () => {
    const say = (command: string) => lineText(describeTool({ id: "shell", kind: "execute", status: "in_progress", command, cwd: root }, root, titleOf)!);
    expect(say('cat roadmap.md && sed -n "1,80p" "ideas/launch.md"')).toBe("Reading 2027 Roadmap and Launch ideas");
    expect(say("cd ideas && head -n 20 launch.md")).toBe("Reading Launch ideas");
    expect(say('cat "a long name.md"')).toBe("Reading a long name");
    expect(say("rg todo .")).toBe("Searching your notes");
    expect(say("ls notes")).toBe("Searching your notes");
    expect(say("cat roadmap.md && python change.py")).toBe("Running a command");
    expect(say("cat roadmap.md > output.md")).toBe("Running a command");
    expect(say("find . -delete")).toBe("Running a command");
    expect(say('cat "$(touch output.md)"')).toBe("Running a command");
    expect(say("cat 'unfinished.md")).toBe("Running a command");
    expect(inFolder("../outside.md", root)).toBeNull();
    expect(inFolder("/notes/../outside.md", root)).toBeNull();
  });

  it("shows creation while an explicitly added file is still running, even with empty old text", () => {
    expect(lineText(describeTool({ id: "new", kind: "edit", status: "in_progress", diffs: [{ path: "/notes/ideas/launch.md", old: "", new: "# Launch", created: true }] }, root, titleOf)!)).toBe("Creating Launch ideas");
  });

  it("words Codex patch deletions as deletions, while empty replacements remain edits", () => {
    const say = (diffs: NonNullable<Parameters<typeof describeTool>[0]["diffs"]>) => lineText(describeTool({
      id: "codex-patch", title: "Editing files", kind: "edit", status: "in_progress", diffs,
    }, root, titleOf)!);
    expect(say([{ path: "/notes/roadmap.md", old: "# Roadmap", new: "", deleted: true }])).toBe("Deleting 2027 Roadmap");
    expect(say([{ path: "/notes/roadmap.md", old: "# Roadmap", new: "" }])).toBe("Editing 2027 Roadmap");
    expect(say([{ path: "/notes/roadmap.md", deleted: true, large: true }])).toBe("Deleting 2027 Roadmap");
    expect(say([
      { path: "/notes/roadmap.md", old: "# Roadmap", new: "", deleted: true },
      { path: "/notes/index.md", old: "a", new: "b" },
    ])).toBe("Editing 2027 Roadmap and Index");
  });

  it("summarises a turn from its checkpoint, the way the reader cares about", () => {
    const lines = describeChanges({
      changed: ["index.md"], created: ["ideas/launch.md"], deleted: ["old/first.md"],
      moved: [["inbox.md", "archive/inbox.md"], ["draft.md", "final.md"]], yours: [], relinked: ["index.md"],
      retitled: [{ path: "roadmap.md", from: "Roadmap", to: "2027 Roadmap", edited: false }],
    }, titleOf).map(lineText);
    expect(lines).toEqual([
      "Retitled Roadmap → 2027 Roadmap", "Edited Index", "Created Launch ideas",
      "Moved inbox to archive", "Renamed draft → final", "Deleted first", "Updated links in Index",
    ]);
  });

  it("phrases permission requests to complete 'The agent wants to …'", () => {
    const card = (kind: string, locations: string[] = []) => ({ id: "p", title: "rm -r old-drafts", kind, detail: "rm -r old-drafts", locations, options: [] });
    expect(lineText(describePermission(card("execute"), root, titleOf))).toBe("run a command in your notes folder");
    expect(lineText(describePermission(card("execute"), null, titleOf))).toBe("run a command");
    expect(lineText(describePermission(card("delete", ["/notes/roadmap.md"]), root, titleOf))).toBe("delete 2027 Roadmap");
    expect(lineText(describePermission(card("fetch"), root, titleOf))).toBe("look something up online");
  });
});
