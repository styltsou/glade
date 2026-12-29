import { expect, it } from "vitest";
import type { VaultEntry } from "@/types";
import { withoutPdfs } from "./shownFiles";

const file = (path: string, children?: VaultEntry[]): VaultEntry =>
  ({ id: path, name: path, path, is_dir: !!children, children: children ?? [], modified: null, created_at: null, tags: [] }) as VaultEntry;

it("leaves out PDFs at any depth and keeps every folder", () => {
  const tree = [file("papers", [file("papers/a.pdf"), file("papers/old", [file("papers/old/b.PDF")])]), file("scans.pdf", [file("scans.pdf/n.md")]), file("note.md"), file("c.pdf")];
  const before = structuredClone(tree);
  expect(withoutPdfs(tree)).toEqual([file("papers", [file("papers/old", [])]), file("scans.pdf", [file("scans.pdf/n.md")]), file("note.md")]);
  expect(tree).toEqual(before);
});
