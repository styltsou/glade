import { Button } from "@/components/ui/button";
import { effectiveMode, themes, type ThemeMeta } from "@/themes";

const GRAY_STEPS = Array.from({ length: 12 }, (_, index) => index + 1);

const SEMANTIC_TOKENS: { label: string; token: string }[] = [
  { label: "Background", token: "background" },
  { label: "Foreground", token: "foreground" },
  { label: "Card", token: "card" },
  { label: "Sidebar", token: "sidebar" },
  { label: "Primary", token: "primary" },
  { label: "Secondary", token: "secondary" },
  { label: "Muted", token: "muted" },
  { label: "Accent", token: "accent" },
  { label: "Border", token: "border" },
  { label: "Destructive", token: "destructive" },
  { label: "Syntax keyword", token: "syntax-keyword" },
  { label: "Syntax string", token: "syntax-string" },
  { label: "Syntax number", token: "syntax-number" },
  { label: "Syntax function", token: "syntax-function" },
  { label: "Syntax comment", token: "syntax-comment" },
];

export function ThemesPage({ mode }: { mode: "light" | "dark" }) {
  return (
    <main
      data-theme="glade"
      data-mode={mode}
      className="min-h-screen bg-background px-5 py-9 text-foreground sm:px-8 lg:px-12"
    >
      <div className="mx-auto max-w-6xl">
        <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Glade · Appearance
            </p>
            <h1 className="text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">
              Every theme, side by side.
            </h1>
          </div>
          <div className="max-w-md sm:text-right">
            <p className="text-sm leading-relaxed text-muted-foreground">
              Each card uses Glade's actual tokens for its own theme. This page ignores the theme
              picker so every theme stays side by side; the mode toggle switches all of them
              between light and dark.
            </p>
            <span className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-0.5 text-[11px] font-medium text-card-foreground">
              Showing {mode} colors
            </span>
          </div>
        </header>

        <section
          aria-label="Glade themes"
          className="grid grid-cols-1 gap-5 md:grid-cols-2"
        >
          {themes.map((theme) => (
            <ThemeCard key={theme.id} theme={theme} mode={mode} />
          ))}
        </section>
      </div>
    </main>
  );
}

function ThemeCard({ theme, mode }: { theme: ThemeMeta; mode: "light" | "dark" }) {
  const resolved = effectiveMode(theme.id, mode);

  return (
    <article
      data-theme={theme.id}
      data-mode={resolved}
      className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border bg-background text-foreground shadow-sm"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold">{theme.label}</h2>
          <p className="truncate font-mono text-[11px] text-muted-foreground">{theme.id}</p>
        </div>
        <span className="shrink-0 rounded-full border border-border bg-secondary px-2 py-0.5 text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
          {resolved}
        </span>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-4">
        <div className="overflow-hidden rounded-lg border border-border bg-background">
          <div className="flex items-center gap-2 border-b border-border bg-sidebar px-3 py-2 text-sidebar-foreground">
            <span className="size-1.5 rounded-full bg-primary" />
            <span className="text-[10px] font-medium">Glade</span>
            <span className="ml-auto flex gap-1">
              <span className="size-1.5 rounded-full bg-border" />
              <span className="size-1.5 rounded-full bg-border" />
            </span>
          </div>
          <div className="flex">
            <div className="hidden w-16 shrink-0 flex-col gap-1.5 border-r border-border bg-sidebar p-2 sm:flex">
              <div className="h-1.5 w-10 rounded-full bg-sidebar-accent" />
              <div className="h-1.5 w-7 rounded-full bg-sidebar-accent" />
              <div className="h-1.5 w-9 rounded-full bg-sidebar-accent" />
            </div>
            <div className="min-w-0 flex-1 p-3">
              <p className="text-[11px] font-semibold leading-tight">A quieter place for notes</p>
              <p className="mt-1 text-[10px] leading-relaxed text-muted-foreground">
                Every surface, text tone and accent comes from this theme's tokens.
              </p>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <Button size="xs">New note</Button>
                <Button variant="outline" size="xs">Import</Button>
                <span className="rounded-md border border-border bg-card px-1.5 py-0.5 text-[9px] text-card-foreground">#idea</span>
              </div>
            </div>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            <span>Gray scale</span>
            <span className="font-mono normal-case tracking-normal">1 – 12</span>
          </div>
          <div className="grid grid-cols-12 gap-1">
            {GRAY_STEPS.map((step) => (
              <div
                key={step}
                className="relative h-8 rounded-[4px] border border-foreground/5"
                style={{ background: `hsl(var(--gray-${step}))` }}
              >
                <span
                  className="absolute inset-x-0 bottom-1 text-center font-mono text-[8px]"
                  style={{ color: step >= 9 ? "hsl(var(--gray-1))" : "hsl(var(--gray-12))" }}
                >
                  {step}
                </span>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
            Semantic colors
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:grid-cols-3">
            {SEMANTIC_TOKENS.map(({ label, token }) => (
              <div key={token} className="flex min-w-0 items-center gap-1.5">
                <span
                  className="size-3 shrink-0 rounded-[4px] border border-foreground/15"
                  style={{ background: `hsl(var(--${token}))` }}
                />
                <span className="truncate text-[10px] text-muted-foreground">{label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-border bg-card p-3 font-mono text-[10px] leading-5 text-card-foreground">
          <div>
            <span style={{ color: "hsl(var(--syntax-keyword))" }}>const</span>{" "}
            <span style={{ color: "hsl(var(--syntax-function))" }}>glade</span> ={" "}
            <span style={{ color: "hsl(var(--syntax-string))" }}>"notes"</span>;
          </div>
          <div>
            <span style={{ color: "hsl(var(--syntax-comment))" }}>// {theme.label} in {resolved} mode</span>
          </div>
          <div>
            <span style={{ color: "hsl(var(--syntax-keyword))" }}>return</span>{" "}
            <span style={{ color: "hsl(var(--syntax-number))" }}>12</span>{" "}
            <span style={{ color: "hsl(var(--foreground))" }}>themes</span>;
          </div>
        </div>
      </div>
    </article>
  );
}
