import { afterEach, expect, it } from "vitest";
import { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import { NoteTable } from "./tableExtension";
import { NoteTableView } from "./tableView";

let editor: Editor;
let element: HTMLElement;
afterEach(() => {
  editor?.destroy();
  element?.remove();
});

function setup(editable: boolean) {
  element = document.createElement("div");
  document.body.append(element);
  editor = new Editor({
    element,
    editable,
    extensions: [
      StarterKit,
      NoteTable.configure({ resizable: true, View: NoteTableView }),
      TableRow,
      TableCell,
      TableHeader,
    ],
    content: "<table><tbody><tr><td><p>A</p></td></tr></tbody></table>",
  });
  return element;
}

it("wraps a table in the horizontal scroller in reading mode", () => {
  const dom = setup(false);
  expect(dom.querySelector(".note-table-scroller > .tableWrapper > table")).not.toBeNull();
});

it("keeps one scroller around the node view in edit mode", () => {
  const dom = setup(true);
  expect(dom.querySelectorAll(".note-table-scroller")).toHaveLength(1);
  expect(dom.querySelector(".note-table-scroller > .tableWrapper > table")).not.toBeNull();
});
