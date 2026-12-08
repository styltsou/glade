# PDF viewer

PDF files appear alongside Markdown notes in the file tree, folder overview,
filename search and pinned files. Folders containing only PDFs remain visible.
PDF names keep their extension so they are easy to distinguish from notes.

Click to open in the current tab, Ctrl/Cmd-click or middle-click for a tab, or
Alt-click to open beside a note. PDFs use Glade's existing tab history, splits,
dragging, pins, close/reopen and per-folder tab restoration. Local PDF links in
notes open in Glade too. Open File and the command line also accept PDFs.

The read-only viewer uses `@embedpdf/viewer-react` 3.6 (Apache-2.0). EmbedPDF
provides page rendering, navigation, zoom, search, text selection and its own
document-loading/password/error UI. Glade supplies local bytes and a loading,
read-error and retry state. Editing and the viewer's independent file opening
and tabs are disabled. Files can still be renamed, moved, pinned or trashed
through Glade; Markdown-only editing, properties, export and duplication actions
are unavailable for PDFs.

## Integration

- `vault::scan_root` collects PDF paths separately from Markdown. The tree and
  folder cards include both; note text, tags and graph indexing only read Markdown.
- `read_pdf` reads bytes on a blocking worker and returns a binary IPC response.
  The viewer receives a `File`; no PDF upload or external viewer service is used.
- `PaneArea` loads `PdfViewer` on demand. Vite bundles the engine, workers and
  WebAssembly locally and preserves the library's lazy asset chunks.
- PDF opens clear `activeNote`, and PDF paths bypass note reads and prefetching.
  The Markdown write path still rejects PDFs.
- Filesystem creation, changes, removal and paired renames refresh the tree and
  open PDF views. PDF reads ignore results from superseded requests.

## Verification — 8 December 2026

- Frontend suite: 89 test files, 903 tests passed.
- Rust suite: 170 passed, 8 live-provider/performance tests intentionally ignored.
- TypeScript and production frontend build passed.

Automated checks cover PDF-only folders, binary reads and renames, rejecting PDF
paths in Markdown operations, watcher changes, PDF tabs and restoration, stale
note/PDF reads, local PDF links, filename labels, read errors/retry, and file
action shortcuts. The frontend build includes the local engine and worker assets.

A browser check used Glade's real file tree, tabs, pane area and PDF viewer with
mocked filesystem IPC and a local multipage PDF. It verified rendered pages,
zoom controls, page navigation and opening a Markdown note beside the PDF.

A packaged Tauri/WebKit desktop check has not been run. In-document PDF reading
position and zoom are not persisted across tab switches; PDF content is not
included in Glade's note full-text search or graph.
