# PDF viewer

PDF files appear alongside Markdown notes in the file tree, folder overview,
filename search and pinned files. Folders containing only PDFs remain visible.
PDF names keep their extension so they are easy to distinguish from notes.

Click to open in the current tab, Ctrl/Cmd-click or middle-click for a tab, or
Alt-click to open beside a note. PDFs use Glade's existing tab history, splits,
dragging, pins, close/reopen and per-folder tab restoration. Local PDF links in
notes open in Glade too. Open File and the command line also accept PDFs.

Settings → Notes → **Show PDFs** (on by default, `showPdfs` in the store) decides
only whether PDFs are listed. Turned off, they are left out of the file tree,
folder overviews and counts, palette results and recents, Home and quick
switcher recents, link suggestions and chat mentions (`src/lib/shownFiles.ts`).
Nothing is forgotten: the scan, the saved recents and the pins keep them, so
they all return when it is turned on. Folders stay listed even when PDFs are all
they hold; their overview reads as empty and says how many PDFs are hidden, with
a button to show them. Links, pinned files, open tabs, Open File, the command
line and an explicit `type:pdf` search still reach them.

The read-only viewer uses `@embedpdf/viewer-react` 3.6 (Apache-2.0). EmbedPDF
provides page rendering, navigation, zoom, search, text selection and its own
password/error UI. Glade supplies local bytes, the one loading state, and a
read-error and retry state. Editing and the viewer's independent file opening
and tabs are disabled. Glade dresses the viewer's chrome with its own theme
tokens, shares the page background with its tab strip (no divider under the
toolbar), and opens documents fitted to the width but never past 100% (the
stage's `automatic` zoom, Adobe's "Automatic"): a narrow pane fits the page,
a wide or full-screen one shows it at its own size, centered, rather than
blown up (a US Letter page is 816px wide at 100%); the editing bars and floating pager
are removed. The toolbar is Glade's own, laid out like the note header: the
document's breadcrumb trail on the left, and all controls on the right
(`ToolbarItem` slots render Glade-styled buttons with Lucide icons and Glade
tooltips, driving the viewer's commands, while `useStageState` supplies the
page numbers). The controls are page navigation with fit-width, and the pages
toggle; the zoom widget is gone (wheel or fit-width zooms). The pages drawer is
a Glade panel (`glade-thumbnails`) on the right, a card with a gutter, running
the full height of the pane beside the toolbar, which narrows to make room
exactly as the note view's contents and links panels do. It has no title
header (numbered page previews explain themselves): the toolbar toggle, a stack
of pages icon, opens and closes it (with an active state), and it closes only
after its slide-out (240ms in, 160ms out). Page previews mount only
as they scroll near view. The outline is not a drawer: it reuses the note
view's preview rail (the shared `SectionRail`), one dash per outline entry
(shorter with depth), the current entry highlighted, with the same hover
scaling, keyboard behavior and outline card on hover or focus, clickable to
jump. It sits exactly where the notes rail does (marks 6px in from the pane
edge, centered in the pages area below the toolbar), on a glass tab flush with
the pane edge: background-colored at 90% with a blur, rounded right corners, no
border or shadow. Its padding is 6px on both sides of the marks: the tab is
clipped (`clip-path`, so nothing else moves and the card stays put) to the
longest mark drawn, 20px at rest and growing to 28px as a hovered mark
lengthens, with the marks' own 100ms ease. At fit-width (16px page margin,
kept on purpose) the resting tab covers the page's left 4px. Over the viewer's canvas it is invisible, so the rail looks
identical to the notes one; it only shows, subtly, where a page passes under
it (barely in light mode, as a dark tab over a white page in dark mode). It
sits on its own compositing layer at the notes rail's z-index, so a page
fitted to width stays under it. Top-level outline entries take the notes
rail's H2 mark length and nested ones the H3 (a note's title is its H1). The
outline card opens where the notes card does; its rows, in notes and PDFs
alike, hover with a translucent foreground tint (6%) rather than the opaque
accent. Over a PDF the card is 94% opaque instead of the notes' 65%: a white,
high-contrast page (even in dark mode) showed too much through the glass. Search is a
classic find bar
(Mod+F, opened by overriding the viewer's `search:find` command): search as
you type, match count, previous/next, match case and whole word, Escape to
close. Like a browser's, it opens on the selected text, if any (on one line),
which it then clears so the matches show. Selected text gets Glade's own
bubble in place of the library's (whose bar is removed from the layout): the
note bubble's glass card and shadow with two labelled actions, Copy (through
Glade's clipboard plugin, then clearing the selection, as the library's copy
does) and Find (the find bar on that text). It shows once the selection
settles, centered above the text and below it without room, 20px away so it
clears the knob the selection grips have past the first and last lines, kept
8px inside the view, and it follows the text as the view scrolls or zooms,
hiding while the text is out of view. The grips stay. Selected text is tinted
like a note's (primary at 25%); in dark mode, where a theme's primary is light
and the page stays white, the tint and grips use the primary darkened (mixed
55% with black) so they show on the page. Keys: Left/Right move a page and Home/End go to the first or last (the
viewer's own commands); page moves, from keys, toolbar buttons or thumbnails,
jump instantly rather than glide (the stage's `scrollBehavior`); Up/Down scroll a 40px step, as in a browser, rather
than jumping a page, since at fit-width a page is taller than the pane. The
viewer's keys listen only while focus is inside it, so a PDF takes focus as
its document opens, in the focused pane, unless focus is in a text field, a
dialog or menu, or a tab strip being walked with the keyboard (a tab or file
clicked with the mouse hands over). Up/Down count only on the pages or the
viewer's own chrome, not in Glade's slotted find bar, thumbnails, outline rail
or toolbar. Files can still be renamed, moved, pinned or trashed through Glade;
Markdown-only editing, properties, export and duplication actions are
unavailable for PDFs.

## Notes from PDFs

**Create Markdown note** (the PDF's breadcrumb menu, the file tree, cards, pins,
tabs and the command palette) writes the PDF's text as a new note next to it,
`Paper.md` beside `Paper.pdf` or `Paper-2.md` and so on when that is taken. It
starts with the title as its H1 and a link to the PDF. It opens beside the PDF
when that is on screen, else in a new tab. The PDF is only read.

- `convert_pdf` (`commands/pdf_note.rs`) returns the Markdown and writes
  nothing. `pdf_markdown.rs` reads the text with `pdf-inspector` (MIT, Rust,
  local, no OCR) and repairs it: headings from the PDF's outline, or their
  section numbers; margin stamps and repeated page headers and footers
  dropped; raised and lowered text as Unicode (`10⁻⁴`), since the editor has
  no such marks.
- Figures and tables with a caption: `pdf_ink.rs` reads where each page has
  images, lines and shapes, and `pdf_captions.rs` finds the area each "Figure 3"
  or "Table II" belongs to, above, below or beside it. A figure comes back as an
  area of the page with a `glade-pdf-picture-N` line next to its caption, and its
  labels (axis numbers, box names) leave the text. Numbered headings and full
  sentences always stay. A captioned table becomes a picture only when its text
  came out loose, in pieces or incomplete. A figure of several parts, "(a)" and
  "(b)", is one picture with the captions of its parts.
- Before looking, what repeats at the top or bottom of the pages is set aside, so
  a header never ends up in a figure. An edge that cuts through a label or a line
  moves out around it, and one that takes in running text moves back.
- A paragraph or a list of authors that `pdf-inspector` took for a table, for the
  wide spaces in its lines, is turned back into text.
- A table without a caption is looked up on its page by its own words. When that
  area holds text the table lacks (exponents are the usual loss), or its cells
  were cut wrongly, it becomes a picture too. Larger images without a caption are
  added where they stand, unless they repeat from page to page or lie behind text.
  Those on the first page of a paper are left out: logos and covers. Images level
  with each other go on consecutive lines, which a note shows as a grid.
- `lib/pdfNote.ts` has the viewer's engine draw the areas (`lib/pdfEngine.ts`,
  twice the page's size, without link frames) and saves them like pasted images,
  so the image folder setting applies. A table that can't be found or drawn stays
  as text with a line saying which page to check it against; a figure that can't
  be drawn leaves a line with its page.
- `create_pdf_note` then writes the note once, and never over another file.
- A scanned or password-protected PDF makes no note, and a message says why. In
  a mixed one, the message lists the pages left out.
- Not covered: reading scans (OCR), equations as LaTeX (they come out as
  approximate text), tables in pictures as editable tables, and drawings made of
  characters, which stay as text.

## Integration

- `vault::scan_root` collects PDF paths separately from Markdown. The tree and
  folder cards include both; note text, tags and graph indexing only read Markdown.
- `read_pdf` reads bytes on a blocking worker and returns a binary IPC response.
  The viewer receives a `File`; no PDF upload or external viewer service is used.
- Loading: one state from the lazy chunk through the document opening. The
  `Suspense` fallback and the viewer's cover are the same `PdfLoading` (main
  chunk), a blank page whose message fades in only after 400ms. `PdfViewer`
  mounts the viewer before the bytes arrive (`src` null, so it starts up
  during the read) and covers it until `viewer.watch` sees the active
  document leave `loading` (ready, locked or failed: the viewer shows a
  password prompt or error itself).
- Engine: one module-level `localEngine()` from `@embedpdf/engine` (pinned to
  the viewer's exact version so Vite bundles a single copy), passed as the
  viewer's borrowed `engine` and warmed on first mount. The PDFium worker and
  wasm boot once per app run, not once per open.
- Document ids: a shared engine refuses a second open under an id that is
  open or still closing (checked: `InvalidArg`), and the viewer would use the
  file name. So `src` is the engine's own open input,
  `{ kind: "bytes", id: "<name>#<n>", bytes }`, with a fresh id per open. The
  element opens it as it is (`documentFromSrc`); the local door's `src` type
  names only URLs, files and bytes, hence a cast. The viewer passes a byte
  view, which the engine copies, so cached bytes stay usable.
- Bytes cache (`lib/pdfCache.ts`): the last six PDFs' bytes, keyed by absolute
  path and stamped with the tree timestamp and external change count. A
  folder PDF with a matching stamp opens without `read_pdf`. A loose PDF (no
  timestamp) is read again on mount and on window focus, and its bytes
  replace the open document only when they differ, so focus no longer tears
  the viewer down.
- Place per tab: `PaneArea` passes the tab id, and `RememberPlace` (in the
  header region) keeps the stage's view state (`getViewState()`: page, the
  spot on it, zoom and the other stage settings) under `tab id:path` in
  `lib/pdfCache.ts` (last 50, this app run only). It saves 150ms after the
  camera settles and again before the viewer's DOM goes, and nothing before
  the document is placed. On reopen it applies the saved state with
  `applyViewState()` one frame after the stage has pages, so it wins over the
  stage's first placement; the loading cover stays up until then (but not
  over a locked or failed document), so the page appears where you left it.
- Rendering uses `render.format: "bmp"`, the local engine's fast path (no PNG
  encode or encoder-worker round trip per page and tile).
- `PaneArea` loads `PdfViewer` on demand. Vite bundles the engine, workers and
  WebAssembly locally and preserves the library's lazy asset chunks.
  `@embedpdf/react` is a direct dependency for the stage and search hooks the
  toolbar and find bar use.
- PDF opens clear `activeNote`, and PDF paths bypass note reads and prefetching.
  The Markdown write path still rejects PDFs.
- Filesystem creation, changes, removal and paired renames refresh the tree and
  open PDF views. PDF reads ignore results from superseded requests.

## Verification

- 27 December 2026 (figures and tables by caption): Rust tests for the drawing
  reader (turned, cropped, clipped and white), figures, their parts, captions in
  the margin, repeated headers, ruled and loose tables, invented tables, logos,
  and what stays as text; the full Rust (215, 9 ignored) and frontend (1087)
  suites, TypeScript and the production build passed. Over 107 research papers,
  figure captions with a picture next to them went from 96 of 793 to 956 of 985,
  and table captions with neither text nor picture from 74 to 5. 22 of the 29
  figures left are drawn with characters in one RFC, and stay as text. Of 40
  random areas looked at in the last sample, 39 held the whole figure or table
  and 1, a code listing, lost lines at both ends. An earlier build of the
  same day drew all 100 pictures of three papers with the real engine in 1.5
  seconds; the drawing code has not changed since. Known gaps: a figure without a
  caption that is drawn rather than an image, and a figure that is only text, such
  as an unframed code listing. Not checked: the Tauri app itself.

- 23 December 2026 (notes from PDFs): the Rust suite passed (196, 8 ignored as
  before), with new tests for titles, headings, stamps, scans, tables and file
  naming; new frontend tests cover the flow, its messages, turned pages and the
  menu. Run over 116 research papers: 115 converted and the one scan was
  refused; most took well under two seconds in a debug build. In the 57 with a
  usable outline, 95% of its titles became headings, and 5% of headings were
  not in it. 345 tables stayed text (28 with the warning) and 183 became
  pictures; of the random samples looked at, most held the whole table or
  figure, a few with some neighbouring text. In a browser with mocked file
  access, the real engine drew pages turned by 0, 90, 180 and 270 degrees, with
  offset crop boxes, and the note opened beside its PDF with its pictures. Not
  checked: the Tauri app itself.

- 23 December 2026 (loading and engine): `PdfViewer.test.tsx` 12 passed,
  covering the open input and its unique ids, the shared engine and `bmp`
  render config, the single loading cover, cached reopen without a read, and
  loose-file focus checks that keep unchanged bytes. TypeScript passed.
  Later the same day, place per tab: `PdfViewer.place.test.tsx` (4, with a
  fake stage: restore once pages exist, no restore without a save, save on
  close and after scrolling settles, no save before placement) and a
  `PdfViewer.test.tsx` case for the cover waiting on a saved place; 17 PDF
  tests passed, TypeScript passed, full suite 974 of 978 with the failures
  again load timeouts (`aiDisabled`, `ModelPicker`, `bubbleMenu`) that pass
  alone. Not checked live: that `applyViewState` lands on the saved spot in
  the real viewer, rather than the stage's first placement overriding it. A
  production build emitted one engine wasm and worker, with engine code only
  in the lazy `PdfViewer` chunk. Full frontend suite: 972–973 of 973 across
  runs; the failures were 5-second timeouts in unrelated editor tests
  (`bubbleMenu`, `blockText`), which pass alone. A bun script against the
  engine confirmed a duplicate document id is refused. Not checked: the real
  Tauri/WebKit app (time to first page, tab-switch return, that only one
  loading state is visible).

- 22 December 2026: frontend suite 92 test files, 956 tests. One full run
  passed; later runs under load hit 5-second timeouts in unrelated editor and
  assistant tests (`aiDisabled`, `bubbleMenu`, `ModelPicker`), which pass when
  run alone. TypeScript and production frontend build passed. The Rust suite
  was not rerun (last run 8 December: 170 passed, 8 live-provider/performance
  tests intentionally ignored).
- 8 December 2026: frontend suite 89 test files, 903 tests passed; Rust suite
  170 passed, 8 live-provider/performance tests intentionally ignored;
  TypeScript and production frontend build passed.

Automated checks cover PDF-only folders, binary reads and renames, rejecting PDF
paths in Markdown operations, watcher changes, PDF tabs and restoration, stale
note/PDF reads, local PDF links, filename labels, read errors/retry, the
reading-only toolbar configuration, and file action shortcuts. The frontend
build includes the local engine and worker assets.

Browser checks rendered the viewer with local PDFs: on 8 December inside
Glade's real file tree, tabs and pane area with mocked filesystem IPC (rendered
pages, zoom controls, page navigation, a Markdown note beside the PDF), and on
22 December in light and dark mode through a temporary harness (Glade's own
toolbar with Lucide icons: thumbnails toggle, page navigation and zoom; the
thumbnails panel docked beside the pages; borderless chrome sharing the page
background; fit-width opening (since replaced by the capped fit); and the classic find bar opened with Mod+F,
with a text PDF showing a highlighted match, its count and Escape closing).
On 23 December a temporary harness opened a six-page PDF from a sidebar-style
button: focus moved into the viewer once it opened, Right went to page 2 with
no click on the PDF, and five Down presses scrolled a few lines (5 × 40px) without leaving page 2, which five Up
presses undid. The same day, in light and dark mode, selecting text showed the
selection bubble above it, which followed the text on scroll; Find opened the
find bar on the selected lines with the match found and the selection
cleared; Copy sent the selected text to the clipboard plugin's `write_text`
and cleared the selection; and in dark mode the selection tint and grips
showed on the white page. With the capped fit, a 1280px pane opened a Letter
page at 816px, centered; narrowing the pane to 600px fitted it (592px) and
widening it again stopped at 816px; the Fit width button still filled the
pane (948px of 980). A zoom that smoothly shrank after opening, seen in the
desktop app, did not happen in the harness: the page held its fitted size
from the moment the loading cover lifted. Its cause is not yet known.

A packaged Tauri/WebKit desktop check has not been run. Switching tabs still
unmounts the viewer (`PaneArea` renders only the active tab), so the document
is opened again on return, now from cached bytes on a warm engine, and put
back where the tab was. Reading position and zoom are kept per tab for the app
run only, not across restarts; PDF content is not
included in Glade's note full-text search or graph.
