import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { PDFViewer, type ViewerConfig } from "@embedpdf/viewer-react";
import { useStore } from "@/store";
import { baseName } from "@/lib/paths";
import { isAbsolutePath } from "@/lib/links";
import { findEntryByPath } from "@/components/sidebar/file-tree-helpers";
import { Button } from "@/components/ui/button";

const viewerConfig: ViewerConfig = {
  readOnly: true,
  features: { "documents.open": false, "documents.tabs": false, comments: false },
  layout: (layout) => layout.tabs("never"),
};

/** EmbedPDF owns rendering, navigation, zoom, search and text selection. */
export function PdfViewer({ path }: { path: string }) {
  const mode = useStore((s) => s.resolvedMode);
  const target = useStore((s) => s.target);
  const entries = useStore((s) => s.entries);
  const pollExternal = useStore((s) => s.pollExternal);
  const externalPath = isAbsolutePath(path) ? path : `${target?.path ?? ""}/${path}`;
  const revision = useStore((s) => s.externalChanges[externalPath]?.seq ?? 0);
  const modified = findEntryByPath(entries, path)?.modified ?? null;
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let current = true;
    setFile(null);
    setError(null);
    invoke<ArrayBuffer>("read_pdf", { path }).then(
      (bytes) => {
        if (current) setFile(new File([bytes], baseName(path), { type: "application/pdf" }));
      },
      (reason) => {
        if (current) setError(String(reason));
      },
    );
    return () => { current = false; };
  }, [path, modified, revision, retry]);

  useEffect(() => {
    // Folder polling refreshes entry timestamps; a loose PDF has no tree entry.
    if (!pollExternal || target?.kind !== "file") return;
    const refresh = () => {
      if (document.visibilityState !== "hidden") setRetry((value) => value + 1);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [pollExternal, target?.kind]);

  return (
    <section aria-label={`PDF viewer: ${baseName(path)}`} className="flex min-h-0 flex-1 flex-col">
      {error ? (
        <div role="alert" className="m-auto flex max-w-md flex-col items-center gap-3 p-6 text-center">
          <p className="text-sm font-medium">Couldn’t open {baseName(path)}</p>
          <p className="break-words text-xs text-muted-foreground">{error}</p>
          <Button variant="outline" size="sm" onClick={() => setRetry((value) => value + 1)}>Try again</Button>
        </div>
      ) : file ? (
        <PDFViewer {...viewerConfig} src={file} theme={mode} style={{ flex: 1, minHeight: 0 }} />
      ) : (
        <p role="status" className="m-auto text-sm text-muted-foreground">Loading PDF…</p>
      )}
    </section>
  );
}
