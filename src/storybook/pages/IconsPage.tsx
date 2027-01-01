import type { ReactNode } from "react";
import { ActionIcon } from "@/components/ActionIcon";
import { KindIcon } from "@/components/KindIcon";
import { ACTION_TILES, KIND_TILES } from "@/storybook/iconCatalog";

export function IconsPage() {
  return (
    <main className="min-h-screen bg-background px-5 py-9 text-foreground sm:px-8 lg:px-12">
      <div className="mx-auto max-w-6xl">
        <header className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Glade · Design system
            </p>
            <h1 className="text-3xl font-semibold tracking-[-0.04em] sm:text-4xl">Icons</h1>
          </div>
          <p className="max-w-md text-sm leading-relaxed text-muted-foreground sm:text-right">
            The rich, shaded drawings and the simple outline icons. Both follow the active theme
            and light/dark mode.
          </p>
        </header>

        <div className="flex flex-col gap-10">
          <IconSection
            title="Rich icons"
            description="Shaded, multicolored drawings from KindIcon and ActionIcon. Small icons are tuned for compact rows; large drawings appear from 32px up."
          >
            <TileGroup heading="Files and kinds">
              {KIND_TILES.map((tile) => (
                <IconTile key={`${tile.kind}-${tile.label}`} label={tile.label} id={tile.open ? `${tile.kind}:open` : tile.kind}>
                  <span className="flex items-center gap-2">
                    <KindIcon kind={tile.kind} open={tile.open} iconStyle="rich" className="size-4" richClassName="size-5" />
                    <KindIcon kind={tile.kind} open={tile.open} large iconStyle="rich" className="size-8" richClassName="size-8" />
                  </span>
                </IconTile>
              ))}
            </TileGroup>

            <TileGroup heading="Actions">
              {ACTION_TILES.map((tile) => (
                <IconTile key={tile.action} label={tile.label} id={tile.action}>
                  <ActionIcon action={tile.action} line={tile.line} iconStyle="rich" className="size-6" />
                </IconTile>
              ))}
            </TileGroup>
          </IconSection>

          <IconSection
            title="Simple icons"
            description="The minimal outline style (Settings → Appearance → Style → Minimal). Clean strokes that inherit the current text color."
          >
            <TileGroup heading="Files and kinds">
              {KIND_TILES.map((tile) => (
                <IconTile key={`${tile.kind}-${tile.label}`} label={tile.label} id={tile.open ? `${tile.kind}:open` : tile.kind}>
                  <KindIcon kind={tile.kind} open={tile.open} iconStyle="minimal" className="size-5" />
                </IconTile>
              ))}
            </TileGroup>

            <TileGroup heading="Actions">
              {ACTION_TILES.map((tile) => (
                <IconTile key={tile.action} label={tile.label} id={tile.action}>
                  <ActionIcon action={tile.action} line={tile.line} iconStyle="minimal" className="size-5" />
                </IconTile>
              ))}
            </TileGroup>
          </IconSection>
        </div>
      </div>
    </main>
  );
}

function IconSection({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section aria-label={title}>
      <div className="mb-4 border-b border-border pb-3">
        <h2 className="text-lg font-semibold tracking-[-0.02em]">{title}</h2>
        <p className="mt-1 max-w-2xl text-[13px] leading-relaxed text-muted-foreground">{description}</p>
      </div>
      <div className="flex flex-col gap-6">{children}</div>
    </section>
  );
}

function TileGroup({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{heading}</h3>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">{children}</ul>
    </div>
  );
}

function IconTile({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <li className="flex min-w-0 items-center gap-3 rounded-lg border border-border bg-card px-3 py-2.5 text-card-foreground">
      <span className="flex size-11 shrink-0 items-center justify-center rounded-md bg-secondary text-secondary-foreground">
        {children}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium">{label}</span>
        <span className="block truncate font-mono text-[10px] text-muted-foreground">{id}</span>
      </span>
    </li>
  );
}
