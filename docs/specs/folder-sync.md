# Folder sync

Status: Google Drive (2026-12-29) and Dropbox (2026-12-31) are implemented. Both were run in the real
app on Linux against stand-ins for the services; they have **not** been run against Google or Dropbox
themselves, nor on Windows or macOS. Setting them up, and what to check first:
[folder-sync-setup.md](../folder-sync-setup.md). GitHub is planned.

Glade keeps a folder the same on several computers through the user's own cloud storage. The folder
on disk stays the real thing: sync is optional, per folder, and nothing is written into the folder
except the user's files.

## Why Google Drive first

- The `drive.file` scope is **non-sensitive**: no paid assessment and no restricted-scope review.
  ([scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth))
- The desktop sign-in is the same loopback + PKCE flow as Dropbox, and any free port works.
  ([desktop OAuth](https://developers.google.com/identity/protocols/oauth2/native-app))
- Drive reports a SHA-256 for each file, lets Glade set the modified time, and has its own trash.

**The cost of that scope:** Glade only sees files *Glade* put in Drive (from any computer). A file
dropped into the folder on drive.google.com or from a phone is not picked up. Seeing everything
needs the full `drive` scope, which is restricted and has to go through Google's verification.
For the same reason, files moved on drive.google.com into a folder *made there* drop out of the
sync: they stay on each computer, with an error saying so. Moving them between folders Glade made is fine.

Google's docs mark the desktop client secret optional, but developers report the token endpoint asks
for it. Google does not treat it as confidential in a desktop app. It is still kept out of the
repository: see [Keys](#keys).

## Keys

Glade is open source and ships without keys, so that nobody has to maintain a registration for everyone.
People enter their own in Settings → Sync, following [folder-sync-setup.md](../folder-sync-setup.md), which is
written for an agent to carry out. In order:

1. The user's own (`keys.rs`): the client id in `<Glade config>/sync/keys.json`, Google's secret in the system keyring.
2. The environment Glade runs in, then the one it was built in (`sync.env`, `build.rs`). A build with keys
   connects without asking.

The user's own come first because the synced folders belong to the app that made them: with another
app's keys Drive and Dropbox don't show them, and the sync stops with "no longer in your cloud storage".
Nothing is deleted then. It is also why every computer needs the same keys. Changing keys keeps the
connected account, but it has to be signed in to again.

## Dropbox

- Glade is an **app folder** app: it can reach `Apps/<app name>` and nothing else in the user's Dropbox, but it
  sees everything in there, including files added from a phone or the website. Drive has no such permission.
- **Case:** `Note.md` and `note.md` are one file there. Files take the spelling they have on this
  computer (`ignores_case`, `spell_as_here`), so changing only the case of a name deletes nothing. The other
  computers and Dropbox keep the old spelling. Of two files here that differ only in case, one syncs and
  the other is reported.
- Changes are sent with the version they replace (`rev`), so Dropbox refuses one that would overwrite an
  edit Glade hasn't seen. The next pass then settles it.
- Files over 8 MiB go up in chunks. The modified time is exact to the second.
- Sign-in is PKCE with no secret, on one of three fixed ports: Dropbox compares the whole redirect address.

## Behaviour

While `bun run tauri dev` runs, <http://localhost:1420/previews/sync.html> shows every screen of Settings → Sync with
sample data. It uses the real code and follows changes to it.

- **Set up:** Settings → Sync → Add keys, once, then Connect (browser sign-in), then turn on "Sync this folder". The switch
  is only there once a service is connected. It asks which folder there to sync with: the one it had before or the one
  of its name first, a new one, or any other. Nothing syncs until one is picked. With none there yet, it makes one.
  On another computer: do the same with a folder that is open, also an empty one. Or, with none open or one that already
  syncs, pick from the list ("Get a folder from …") and where it goes: a new folder, or one that is already on this
  computer. An empty folder is just filled. If it has files of its own, Glade first shows what a merge does.
- **Names:** the two folders can have different names. Settings then says which one it is. Neither is renamed.
- **Keys** stay until they are removed or changed by hand: not with a sign-out, a disconnect or a switch.
- **There:** `My Drive/Glade/<folder name>/…` or `Dropbox/Apps/<app name>/<folder name>/…`, ordinary files.
- **One service at a time:** see [Switching services](#switching-services).
- **When it runs:** when a synced folder opens, a few seconds after a change in it, when the window
  regains focus, every two minutes while open, on "Try again" after an error, and on "Sync now"
  while offline or in the command palette. A sync that takes less than half a second isn't shown. Only folders open in a window sync.
- **What syncs:** every file, not just notes. Left out: hidden files and folders, `.git`,
  `node_modules`, `target`, symlinks, and empty folders.
- **Status:** the service's icon with a dot (green: synced, pulsing amber: syncing, amber: waiting for the user,
  grey: offline or signed out, a grey ring: paused, red: failed) beside the folder's name at the foot of the sidebar.
- **Pause:** from the sidebar's sync menu or the actions; Settings offers to resume. It ends the pass at once, also in the middle
  of a file, and lasts across restarts. The baseline stays, so resuming is as after being closed for long, and a
  large upload goes on where it was.
- **Turn off:** the "Sync this folder" switch in Settings. It forgets the link, the baseline and unfinished uploads. The
  files stay on both sides. Turned on it is a first setup, which lists the one it had first.
- **Set up again:** only where trying again is no help (`stuck`: the folder is gone from the service, belongs to another
  account of it, or Glade's record is damaged). It turns the sync off and on again in one go.

### Conflicts: last write wins

A file changed on both sides since the last sync takes the version with the later modified time
(a clock in the future counts as now; an exact tie goes to the greater hash, so every computer picks
the same one). Same content is never a conflict. What was replaced is recoverable:

- a local version is first copied to `<Glade config>/sync/replaced/<folder key>/<timestamp>/…`, kept 30 days.
  The same when only the other side changed but its version is older, as when a backup was put back there;
- a version there stays in the service's version history.

A file deleted on one side and edited on the other is kept: the edit wins.

### First setup, long gaps and starting again

- **First setup:** without a baseline nothing is ever deleted, both sides are merged. When both have
  files that aren't all the same, Glade first shows how many go each way and which ones differ, and waits
  for "Merge and sync" (`sync_preview`). An empty folder there is only filled. An older one there gets what
  is newer here, and files deleted here since come back.
- **Closed or offline for long:** the baseline stays, so the next pass knows what each side did since.
  Files deleted elsewhere go to the trash here, unless they were edited here meanwhile.
- **Turned off and on, set up again, or moved to another service:** that drops the baseline, so it is a first setup again. Files
  deleted on one side in the meantime come back. Signing out alone keeps the baseline.
- "Later" is the file's modified time. An old copy of a folder made with new times (some copy tools,
  `git clone`) looks later than it is; the list of differing files is there to catch that. The created date
  isn't used: it says when this copy was made, not which one is newer.

### Switching services

Glade is connected to one service at a time. Connecting another says so first, and replaces the old account
only once the new sign-in worked; one that fails or is given up on changes nothing. Then:

- **The old account** is signed out on this computer. The keys of both services stay, so switching back is one sign-in.
- **A pass that still runs** with the old service ends at its next request, and a question about deletions goes away undecided.
- **Folders move by themselves, each when it is open** (`useSyncMove`, `moveSync`): to the folder of the name it had at the old service, at the new
  service, or a new one. It shows as syncing with the new service from the start (`onItsWay`). It only asks when both
  sides have files that differ: Settings then shows what merging does. After an error it tries again every two
  minutes and when the window regains focus.
- **A paused folder** stays paused, and moves when it is resumed.
- **Folders not opened since** keep their link and baseline, so switching back resumes them as after being closed for long.
- **Moving a folder** replaces the link and drops the
  baseline, so it is a first setup: both sides are merged and nothing is deleted. The files at the old service stay
  there and get no more changes. Notes on unfinished uploads are dropped, and a pause ends.
- **Other computers** stay with the old service until they are switched as well. Until then the two don't see each
  other's changes.

### Deletions

Deletions go to the system trash locally, and to Drive's trash or Dropbox's deleted files remotely, never permanent. Safeguards:

- The folder is missing, or any part of it can't be listed: the pass stops. Unreadable is not deleted.
- Before a local file goes to the trash, the service is asked about that file itself. Missing from a listing
  alone is not deleted.
- The synced folder is gone from the service: the pass stops with an error. Local files are not touched.
- One pass would delete more than 10 files on a side, all of 3 or more, or any because the other side
  has no files left: it lists them and asks.
  Nothing is deleted until then; other files keep syncing. "Delete them" applies it, up to the number shown; "Keep them" brings the files back
  from the other side. Files that only moved don't count.

## Design

`src-tauri/src/sync/`:

| File | Owns |
| --- | --- |
| `provider.rs` | `SyncProvider` and `AuthProvider`, the only things a new service implements |
| `error.rs` | `SyncError`: what the user is told, and what the engine does about it |
| `engine.rs` | One pass over one folder. Knows no service, no Tauri |
| `state.rs` | Links and baselines on disk, in Glade's config folder |
| `manager.rs` | When passes run, status, events to windows |
| `accounts.rs`, `keys.rs`, `oauth.rs`, `secrets.rs` | Connected accounts, the user's own keys, loopback + PKCE sign-in, system keyring |
| `http.rs` | Shared by the services: retries, waiting, token renewal, resumed downloads |
| `uploads.rs` | Bytes moved so far, and notes on large uploads that were cut off |
| `google_drive.rs`, `dropbox.rs` | The services |
| `commands.rs` | Tauri commands |

A pass compares three things per path: the file here, the file there, and the **baseline** (the hash
both had after the last sync).

| Here | There | Result |
| --- | --- | --- |
| same as baseline | same | nothing |
| changed / new | same / missing without baseline | upload |
| same / missing without baseline | changed / new | download |
| changed | changed | same content: adopt; otherwise last write wins |
| missing | same | trash there |
| same | missing | trash here |
| missing | changed | download |
| changed | missing | upload |
| missing | missing | forget |

Hashes are the provider's own kind (`local_hash`), so both sides compare without a download: SHA-256
for Drive, the content hash for Dropbox, the blob SHA-1 for GitHub. A file whose size and modified
time match the baseline is not read again.

Transfers run before deletions. A local file is checked again right before it is replaced or
trashed; if it changed meanwhile it is left for the next pass. Downloads go to a hidden temporary
file and are renamed into place. The baseline is saved as the pass goes, so an interrupted first
sync resumes: files already there have the same content and are adopted.

A large upload goes up in chunks, and the service's session for it is noted in Glade's config folder
(for 6 days; the services drop it after 7). The next pass that uploads the same content to the same
place goes on with it, also after a restart. If anything is wrong with the session, the file goes up
from its start. A download goes on after a lost connection, but not after a restart.

Names from a service are untrusted: anything that isn't a plain relative path is skipped and
reported (`..`, separators, control characters, hidden names, names Windows can't hold when on Windows).

Refresh tokens are kept in the system keyring, never in a file. Tokens never reach the frontend, a
log or an error message. Disconnecting forgets the sign-in on this computer without revoking it:
Google ends every sign-in of the account at once, which would stop the user's other computers. To
take away access everywhere, remove Glade in the account's connected apps.

## Adding a provider

Implement `SyncProvider` and `AuthProvider`, add a `ProviderKind`, and register the service in
`Accounts::open`, as `google_drive::service` is. The UI needs its id in `SyncProviderId` and a mark in
`ProviderIcon`, and its place in `PLACES`. Its keys go in `keys.rs`, `KEYS` in `SyncSettings`, `build.rs` and `release.yml`. The engine and the
commands need no change. `http.rs` does the requests and `http/fake.rs` the test server; `dropbox.rs` is the shorter example.

- **GitHub:** the Git Data API fits the same calls, but one commit per file is noisy: it should
  collect a pass into one commit, which needs an end-of-pass call on the trait.

## Not in this version

Renames are a delete and an upload. Two computers uploading the same file in the same moment: the
later upload wins at Drive, with the other in its version history; Dropbox refuses the second until the next pass. An edit that keeps both the size and
the modified time (to the millisecond) isn't noticed. No live push (polling only). Changes made in the last seconds
before quitting go up at the next open. Several accounts of one service. Choosing files to exclude.

## Commands and events

Types are in `src/types.ts` (`Sync…`), snake_case as elsewhere. Commands act on the calling window's folder.

| Command | |
| --- | --- |
| `sync_overview() → SyncOverview` | Reads only what is saved here: no network |
| `sync_connect({ provider })` | Opens the browser; resolves once signed in, rejects otherwise. Replaces the service connected before |
| `sync_pause({ paused })` | Stops syncing the folder for now, or goes on |
| `sync_cancel_connect()` | Ends a waiting sign-in |
| `sync_disconnect({ provider })` | Folders stay linked, as `signed_out` |
| `sync_set_keys({ provider, clientId, secret })` | The user's own keys. The secret never comes back |
| `sync_remove_keys({ provider })` | Back to the build's, if it has any |
| `sync_remote_folders({ provider }) → SyncRemoteFolder[]` | |
| `sync_preview({ provider, remoteId }) → SyncPreview` | What `sync_enable` with that folder would do first. Changes nothing |
| `sync_enable({ provider, remoteId })` | `remoteId: null` makes a new folder there, named as the local one. Moves a folder linked to another service over, under the name it had there |
| `sync_disable()` | Forgets the link, to set the folder up again. Files stay on both sides |
| `sync_now()` | |
| `sync_review({ apply })` | Answers `needs_review`: delete them, or keep and bring back |
| `sync_download({ provider, remoteId, name, parent }) → string` | Makes `parent/name`, links it, returns its path. Opening it syncs it |

| Event | Payload |
| --- | --- |
| `sync-folder` (to the folder's windows) | `SyncFolder \| null` |
| `sync-accounts` (to all windows) | none: read `sync_overview` again |
