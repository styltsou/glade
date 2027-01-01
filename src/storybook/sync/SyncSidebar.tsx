import { FolderMenu } from "@/components/FolderMenu";
import { SyncIndicator } from "@/components/sync/SyncIndicator";
import { useStore } from "@/store";
import type { SyncFolder } from "@/types";
import { FOLDERS, type SyncScreenProps } from "./SyncScreen";
import "./sync.css";

const STATES = {
  Synced: "synced",
  Syncing: "syncing",
  Paused: "paused",
  Offline: "offline",
  "Couldn't sync": "error",
  "Needs review": "deletions",
  "Signed out": "signedOut",
} satisfies Record<string, keyof typeof FOLDERS>;

/** The foot of the sidebar, where the sync's button and its menu are. */
export function SyncSidebar({ switches }: SyncScreenProps & { /** With buttons to go from one state to the next. */ switches?: boolean }) {
  const toSettings = useStore((s) => s.settingsOpen);
  const folder = useStore((s) => s.sync?.folder);
  return (
    <div className="sync-sidebar">
      {switches && (
        // Kept from the open menu, which would close at a press outside it.
        <div className="switches" onPointerDown={(event) => event.stopPropagation()} onMouseDown={(event) => event.preventDefault()}>
          <button type="button" aria-pressed={!folder} onClick={() => useStore.getState().setSyncFolder(null)}>Sync off</button>
          {Object.entries(STATES).map(([name, key]) => (
            <button key={key} type="button" aria-pressed={folder?.state === FOLDERS[key].state} onClick={() => useStore.getState().setSyncFolder(FOLDERS[key] as SyncFolder)}>{name}</button>
          ))}
        </div>
      )}
      <div data-story-box>
        {toSettings && <p>Not part of Glade: this story ends here. In the app, Settings opens on Sync.</p>}
        {/* As in Sidebar.tsx. */}
        <div className="flex shrink-0 items-center px-1.5 pb-1.5 pt-1">
          <FolderMenu />
          <SyncIndicator />
        </div>
      </div>
    </div>
  );
}
