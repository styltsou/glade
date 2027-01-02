# Graph view

## Implemented behavior

The opened root folder has one global **Graph** tab. **Graph** at the top of
the sidebar, **Open graph** in its folder menu and the command palette, and the
Ctrl/Cmd+Shift+G shortcut all open or focus the same tab, even when it is in
another pane. A loose file
has no global graph. Graph tabs use the existing tab pinning, dragging,
splitting, navigation history, closing/reopening and per-folder restoration.

Each readable, indexed Markdown note and each PDF is a node. Links to another
indexed note or PDF in the same root are connections. Inline links and
reference links resolve relative to the source note, using the existing
path/URL resolver. Duplicate links and reciprocal links draw one connection.
Images, code examples, self-links, missing targets and targets outside the root
are excluded. PDFs have no outgoing links of their own (their contents are not
parsed for annotations). Unlinked notes and PDFs are included by default, and
PDFs can be hidden with the **Show PDFs** filter. Symlinks cannot import notes
outside the root. The normal folder scanner's exclusions and 20,000-file cap
apply.

Clicking a node or its label opens/focuses the note in a separate tab; Alt-click
opens it in the other pane. Search highlights matching titles and paths while
keeping surrounding nodes visible. The first result is picked as you
type, and arrow keys move the pick while the field keeps the focus. Enter (or a
click) focuses the picked note in the graph and Ctrl/Cmd+Enter (or
Ctrl/Cmd-click) opens it. Folder and tag dropdowns, PDF visibility, unlinked-note visibility,
and label visibility live in the filter popover, whose button is tinted while
something is filtered out. A folder filter includes descendants;
edges are shown only when both endpoints pass the filters.

The canvas fills the pane; there is no header or breadcrumb (the tab already
names the view). Search and the filter button share one field in the top-right
corner; zoom in, zoom out and fit are stacked in the bottom-right corner. Both
look set into the page, with the fill of the sidebar's active row and no shadow;
only the result list and the filter popover are raised, as menus, and in dark
mode those are a step lighter than other menus so they stand out from the canvas.
They use the smallest shadow. While something is filtered out, **Reset filters**
floats under the filter card, tinted with the theme's accent. Note and
connection counts sit in the bottom-left corner. Colors use the app's semantic
theme tokens.

Nodes are sized by link count (4px radius for an unlinked note, up to 13px for
hubs at the fitted zoom) and grow as you zoom in. They are softly lit from above
like the graph's icon, faintly when small; Settings → Appearance → Style →
**Minimal** draws them flat. Note titles appear below nodes. A collision grid
shows about one label per 70px cell at the fitted zoom
(best-linked notes first) and fills in as you zoom in. Hovering a note names it
and all its neighbours, hides other labels and highlights its connections. Only
the node itself triggers hover; its size stays fixed while highlighted. Labels
remain clickable and use the bundled IBM Plex Sans font.

## Rendering and layout

This is one graph stack with three packages:

- **Sigma.js** (`sigma`): WebGL rendering, picking, pan/zoom and graph interaction.
- **Graphology** (`graphology`): the in-memory graph and its node/edge attributes.
- **ForceAtlas2** (`graphology-layout-forceatlas2`): the force model. Glade
  drives its iteration step directly (`src/lib/graphLayout.ts`) from its own
  module worker (`graphLayout.worker.ts`). The note links define topology; the
  layout algorithm arranges it visually.

The layout is computed to rest off-screen and the graph is drawn once,
already arranged; intermediate layout frames are never shown. Each run stops
on convergence or at a size-scaled iteration cap and a time budget (about 1s
for a first layout, 0.3s for a refinement). Strong-gravity mode keeps unlinked
notes and small islands next to the main cluster instead of on a distant ring;
Barnes–Hut repulsion is used above 250 notes.

A refreshed snapshot with the same notes and connections never interrupts or
restarts the layout. A topology change refines the existing positions: new
notes start beside the notes they link to, and nodes animate to their refined
positions (set instantly under reduced motion). The camera keeps a fixed frame
(custom bounding box) so refinement and pane resizes do not rescale the view;
Fit recomputes it. Pane resizes (sidebar collapse, splits) redraw the canvas in
the same frame, so it never shows a blank frame. Unmounting the graph cancels
the worker and releases the WebGL renderer. Graph code is lazy-loaded in its
own bundle.

Node positions, camera, fitted bounds, filters and the last snapshot survive
tab switches in memory for the current root, so reopening the tab draws
immediately. The tab itself is restored across app restarts;
graph positions, camera and filters are not persisted across restarts.

## Data refresh

`get_note_graph` resolves the root from the calling window, then builds a single
snapshot on Tauri's blocking worker pool. Each window has an index keyed by root
and relative note path. A snapshot walks the root once and reads/parses notes
whose modification time or length changed. Cached outgoing targets are resolved
against the current note set, so creating a formerly missing target or deleting
a target updates connections without reparsing unchanged source notes. Switching
roots discards the window's previous index; closing the window releases it.

The first snapshot is requested immediately. Later `filesVersion` and
`savedVersion` changes are debounced (200ms), covering both
external file events and Glade's own saves. Stale requests cannot replace a new
root's graph. Snapshot failures show a retry action; unreadable notes and the
indexing cap are reported in the view.

## Verification (2026-11-29)

- Full frontend suite: **776 tests passed** (`bun run test --maxWorkers=2`).
  Focused final renderer/view checks also passed. The default full-suite worker
  pool was interrupted after worker shutdown timeouts; the bounded rerun passed.
  Checks cover graph tab deduplication, pinning/restoration,
  history, reopening, command availability, graph reconciliation, filters,
  save/external refresh, stale requests, retries and layout/renderer cleanup.
- Rust graph tests: **4 passed** (`cargo test --lib graph::tests --offline`).
  These cover link types and exclusions, orphans, edits, moves,
  deletions, new link targets, root changes and symlink escapes.
- Production build: `bun run build` passed, with Sigma/Graphology/layout code
  emitted as a separate lazy graph chunk.
- Browser preview: checked the light and dark themes, search/focus, folder
  filtering, note opening in a separate tab and return to the graph. A synthetic
  **5,000-node / 5,949-connection** graph rendered and supported note search and
  opening. This is functional verification, not a measured frame-rate benchmark.

### Layout and controls rework (2026-11-29)

- Full frontend suite: **781 tests passed** (`bun run test --maxWorkers=2`),
  including renderer tests for drawing only after layout, not restarting the
  layout on same-topology refreshes, in-place refinement, same-frame redraw on
  resize, and a layout test that unlinked notes stay within 1.5× of the linked
  cluster's radius.
- Typecheck and production build passed; the layout worker is emitted as its
  own asset.
- Layout timing on synthetic graphs (Bun/JavaScriptCore): ~20ms for 60 notes,
  ~0.5s for 360, ~1s (time budget) for 1,700 and 5,500. In the browser pane
  360 notes took ~190ms. A 2D plot of that layout confirmed unlinked notes and
  isolated pairs sit at the cluster's edge.
- Not checked: Sigma rendering itself. The browser pane used for this pass has
  no WebGL, so the drawn graph, node animation and the resize fix still need
  a look in the desktop app.

### Inset controls and shared inputs (2026-12-29)

- Typecheck passed, and the graph view tests cover arrow-key picking, clicked
  results, the filter controls, reset and folder order.
- Browser preview, light and dark: search results, folder dropdown and
  checkboxes. Headless Chrome with software WebGL, light and dark: the controls
  over a drawn graph, and flat next to lit nodes, fitted and zoomed in.
- WebKitGTK frame times while zooming, flat and lit alike: median 17 ms at 1,000
  and 5,000 notes; p95 17–19 ms at 1,000 and 51–53 ms at 5,000. Not checked by
  eye in the desktop app.

## Remaining validation

- Live Tauri/WebKitGTK and Windows WebView2 checks with real folders, including
  sustained interaction, external changes and GPU/context availability.
- Measured frame-time and memory benchmarks on representative large real-world
  graphs. Synthetic browser rendering alone is not a desktop performance claim.
