# Image grids

A paragraph that holds two or more images and nothing else shows as a grid. There is no syntax for it: in the file they are images on consecutive lines, and any other Markdown editor shows them too.

```markdown
![Before](before.png)
![After](after.png)
```

- **Rows:** the images of a row share one height and fill the note's width; nothing is cropped or drawn larger than it is. How many go in a row depends on their shapes (`lib/imageGrid.ts`).
- **What stays a row of images:** linked images, images sized by hand (`<img width>`), images under 100 pixels high (badges, icons), and those in a table cell. Images with a hard break between them stay under each other.
- **Making one:** drop, paste or pick several images at once, or drag an image beside another. Images added while the cursor is in a grid join it.
- **Made for you:** notes made from PDFs and saved web pages have one where the original set images side by side.
- **Dragging:** the left or right half of an image means beside it; its top or bottom edge, or anywhere else, means between blocks. Esc cancels. A plain click still opens the image. Linked images aren't draggable.
- **Keys:** the arrow keys go from image to image, and Backspace and Delete remove one at a time.
- **Saving:** an edited grid is written one image per line, in quotes and lists too, but on one line in a table. A note that isn't edited keeps its text as it was.

| Part | File |
|---|---|
| What counts as a grid, rows and sizes | `src/lib/imageGrid.ts` |
| Showing, saving and deleting | `src/components/editor/extensions/LocalImage.ts` |
| Adding images | `src/lib/insertImage.ts`, `src/hooks/useImageDrop.ts` |
| Dragging images | `src/components/editor/blocks/imagePointerDrag.ts` |
| Dragging in general, shared with the block grip | `src/components/editor/blocks/pointerDrag.ts` |

The layout needs each image's size, so a grid takes shape once its images have loaded.
