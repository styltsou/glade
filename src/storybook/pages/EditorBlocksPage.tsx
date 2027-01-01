import { EditorHarness } from "@/storybook/editor/EditorHarness";
import editorBlocks from "@/storybook/editor/fixtures/editor-blocks.md?raw";

export function EditorBlocksPage() {
  return (
    <main className="flex h-screen flex-col overflow-hidden bg-background text-foreground">
      <header className="shrink-0 border-b border-border bg-background px-5 py-6 sm:px-8 lg:px-12">
        <div className="mx-auto flex max-w-5xl flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Glade · Editor
            </p>
            <h1 className="text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">Editor blocks</h1>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-muted-foreground sm:text-right">
            Every rich block rendered by the real TipTap extensions and Glade styles. Hover a
            block for its gutter controls, pick a code language, or click a formula to edit it.
          </p>
        </div>
      </header>
      <div className="min-h-0 flex-1 overflow-hidden px-4 py-5 sm:px-8 lg:px-12">
        <article className="mx-auto h-full max-w-5xl overflow-hidden rounded-2xl border border-border bg-background shadow-sm">
          <EditorHarness content={editorBlocks} className="h-full" />
        </article>
      </div>
    </main>
  );
}
