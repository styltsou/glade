# Saving web pages as notes

Paste a web address into an empty note (its title or its body), and Glade offers to turn the note into that page. The link goes into the note first, so it is never lost, and a card below it asks. **Save page** accepts, and the same card then shows how far it is; once the article is in the note, it is above that. **Keep link** dismisses the card and leaves the link.

The page is read as soon as its address is pasted, before the answer, so the link can show its title instead of the address. Nothing is saved until **Save page**. A page that can't be read is only mentioned after that.

**Save web page as a note** in the command palette makes a new note with the same card, which asks for the address and then goes straight on.

If the page links to others on the same site, the card asks whether to save some of those too. It lists the article's links first, then pages in the site's menus that sit beside or below this one. Nothing is selected to begin with. Only one level is followed: links of the linked pages are not offered.

- An untitled note is named after the page. Pages saved together go into a new folder named after the first.
- A note whose file already has a name stays where it is. Pages saved with it go into a new folder beside it.
- A note that was changed while its page was read is left alone, and the page gets a note of its own.
- It goes on while another note is shown. **Stop** keeps the pages saved so far, and links to the others go to the web.
- The finished note opens in read mode.

## What ends up in the note

- `source`, and `author` and `published` when the page states them, as properties.
- The article's name as the H1, without the site's name.
- The article's own table of contents, with links to the note's headings. One in a sidebar or after the text is the site's, and is left out.
- Images, saved where pasted images go (the image folder setting). One that can't be fetched stays a link to the web.
- Galleries, and images set side by side, as an [image grid](image-grids.md). Their captions go below it, numbered when every image has one. Images under each other stay so.
- Links to a section of the page point at the heading in the note. Links between pages saved together point at the notes. All others keep their web address, including links to a place that has no heading, such as a figure.
- Embedded videos become links. Drawings in the page (inline SVG) become image files, without styles that came from the page's stylesheet.

## How it works

| Part | Where |
| --- | --- |
| Fetching pages and images, naming notes | `src-tauri/src/commands/web.rs` |
| Finding the article, sections and linked pages; writing the Markdown | `src/lib/webPage.ts` |
| The order of it all: read, name, save images, write | `src/lib/saveWebPage.ts` |
| What a note's page is up to, also while the note isn't shown | `src/store/slices/webPageSlice.ts` |
| The card in the note | `src/components/editor/WebPageCard.tsx` |
| Recognizing a pasted address | `src/lib/pasteWebPage.ts` |
| Heading names, and which heading a link means | `src/lib/headingAnchors.ts` |

Fetching is done in Rust because a site's cross-origin rules keep the webview from reading it. Extraction and conversion use [Defuddle](https://github.com/kepano/defuddle), pinned to an exact version and loaded only when a page is saved. Glade calls its `parse()`, never `parseAsync()`, which can ask third-party services for a page's text.

Names of notes are settled after every page is read and before any is written, so the links between them can be written once.

Defuddle takes an article's table of contents for a menu and drops it. `setContentsAside` puts a line of text in its place first, and `putContentsBack` exchanges that for the list afterwards.

`setGalleriesAside` does the same for galleries, which Defuddle puts under each other, or drops when their images link to larger copies. The page's stylesheets aren't read, so side by side is told from names (`gallery`, `row`, `carousel`), from styles on the element itself, and from several images in one `<figure>`. The box may hold only images and captions. One with other text, or with images that link elsewhere, is left to Defuddle.

The note with the link is only replaced through `replaceNote`, which saves what is typed first and checks that the note still holds nothing but the link.

## Limits

- Pages that need a sign-in, refuse automated requests, or load their text with scripts can't be read. Copy the text in the browser and paste it instead.
- Footnotes (`[^1]`) and math (`$x$`) are written as Markdown, but Glade's editor shows them as plain text.
- Images set side by side only by a stylesheet, under a name that doesn't say so, may come out under each other.
- Footnote marks in a gallery's captions are left out.
- A page saved later is not linked from ones saved before.
- A window showing a single file has no folder to save into, so it isn't offered there.
