import { Table } from "@tiptap/extension-table";
import { tableMarkdown } from "./tableMarkdown";

/**
 * TipTap's table with Glade's markdown serializer, and with the same
 * horizontal scroller around tables rendered without the column-resizing
 * node view. In edit mode `NoteTableView` supplies the scroller; in reading
 * mode the table is rendered from this HTML, so it needs the wrapper too.
 */
export const NoteTable = Table.extend({
  addStorage: () => ({ markdown: tableMarkdown }),
  renderHTML(props) {
    const table = this.parent?.(props) ?? ["table", 0];
    return ["div", { class: "note-table-scroller" }, ["div", { class: "tableWrapper", "data-static": "" }, table]];
  },
});
