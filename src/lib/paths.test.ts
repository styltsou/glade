import { describe, expect, it } from "vitest";
import { baseName, dirName, isUntitled, pathSegments, relativeTo, shortenPath, splitExtension } from "./paths";

describe("path helpers", () => {
  it("takes the last segment across separators and trailing slashes", () => {
    expect(baseName("/notes/work/plan.md")).toBe("plan.md");
    expect(baseName("C:\\notes\\plan.md")).toBe("plan.md");
    expect(baseName("/notes/work/")).toBe("work");
    expect(baseName("plan.md")).toBe("plan.md");
  });

  it("splits the extension but keeps dotfiles and extensionless names whole", () => {
    expect(splitExtension("work/plan.v2.md")).toEqual({ stem: "plan.v2", ext: ".md" });
    expect(splitExtension(".gitignore")).toEqual({ stem: ".gitignore", ext: "" });
    expect(splitExtension("README")).toEqual({ stem: "README", ext: "" });
  });

  it("recognises untitled note names only", () => {
    for (const name of ["Untitled.md", "untitled-2.md", "Untitled 14.md", "notes/untitled.md"]) expect(isUntitled(name)).toBe(true);
    for (const name of ["Untitled draft.md", "my untitled.md", "untitled-.md", "untitled-x.md"]) expect(isUntitled(name)).toBe(false);
  });

  it("returns the parent directory, or the filesystem root", () => {
    expect(dirName("/notes/work/plan.md")).toBe("/notes/work");
    expect(dirName("C:\\notes\\plan.md")).toBe("C:\\notes");
    expect(dirName("/plan.md")).toBe("/");
    expect(dirName("plan.md")).toBe("/");
  });

  it("shortens the home directory only on a path boundary", () => {
    expect(shortenPath("/home/ana/notes", "/home/ana")).toBe("~/notes");
    expect(shortenPath("/home/ana", "/home/ana")).toBe("~");
    expect(shortenPath("/home/anabel/notes", "/home/ana")).toBe("/home/anabel/notes");
    expect(shortenPath("/home/ana/notes", "")).toBe("/home/ana/notes");
  });

  it("breaks a path into breadcrumb segments, with home as ~ and a leading root", () => {
    expect(pathSegments("/home/ana/Documents/notes", "/home/ana")).toEqual(["~", "Documents", "notes"]);
    expect(pathSegments("/home/ana", "/home/ana")).toEqual(["~"]);
    expect(pathSegments("/", "/home/ana")).toEqual(["/"]);
    expect(pathSegments("/opt/notes", "/home/ana")).toEqual(["/", "opt", "notes"]);
    expect(pathSegments("C:\\notes\\work", "")).toEqual(["C:", "notes", "work"]);
  });

  it("makes paths relative to a root, rejecting siblings that share a prefix", () => {
    expect(relativeTo("/notes", "/notes/work/plan.md")).toBe("work/plan.md");
    expect(relativeTo("/notes/", "/notes/plan.md")).toBe("plan.md");
    expect(relativeTo("/notes", "/notes-archive/plan.md")).toBeNull();
    expect(relativeTo("/notes", "/notes")).toBeNull();
  });
});
