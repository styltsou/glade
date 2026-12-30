# Set up folder sync

Folder sync signs in to Google Drive and Dropbox as an app registered with each. Registering is
free, takes about ten minutes for Google and five for Dropbox, and is done once. The two are
independent: set up one, and add the other whenever you like. Until then Settings → Sync says the
build isn't set up for that service.

In short:

1. [Register Glade with Google](#1-google-drive), [with Dropbox](#2-dropbox), or both.
2. [Put the keys](#3-give-the-keys-to-glade) in `src-tauri/keys/sync.env`.
3. [Run Glade](#4-run-it) and connect in Settings → Sync.
4. [Check it](#5-check-it-with-a-real-account) with a few throwaway notes.

## 1. Google Drive

You need a Google account. Any will do; it doesn't have to be the one you sync with.

1. In the [Google Cloud console](https://console.cloud.google.com/), open the project picker at the top →
   **New project**, name it e.g. "Glade", create it, and make sure it is the selected project in every step below.
2. [Turn on the Drive API](https://console.cloud.google.com/apis/enableflow;apiid=drive.googleapis.com) for it.
3. Open [Google Auth platform → Branding](https://console.cloud.google.com/auth/branding) → **Get started**:
   app name "Glade", your support email, audience **External**, your contact email. Leave the logo out:
   it can bring in a brand review.
4. [Data Access](https://console.cloud.google.com/auth/scopes) → **Add or remove scopes** →
   `https://www.googleapis.com/auth/drive.file` → **Update** → **Save**. Google lists it as non-sensitive.
   It only lets Glade see files that Glade put in Drive.
5. [Audience](https://console.cloud.google.com/auth/audience) → **Publish app**. While the app is in
   *Testing*, only listed test users can sign in and every sign-in ends after 7 days.
6. [Clients](https://console.cloud.google.com/auth/clients) → **Create client** → type **Desktop app** →
   **Create**. There is no redirect address to fill in.
7. Copy both the **client ID** (ends in `.apps.googleusercontent.com`) and the **client secret** now, as
   the secret may not be shown again.

## 2. Dropbox

You need a Dropbox account; a free one will do.

1. Open the [App Console](https://www.dropbox.com/developers/apps) → **Create app**:
   - API: **Scoped access**
   - Type of access: **App folder**. Not *Full Dropbox*; this can't be changed later.
   - Name: "Glade". Names are unique across Dropbox, so if it is taken use another, such as
     "Glade Notes". The name is also the folder's: files go to `Apps/<name>`. If it isn't "Glade",
     change `PLACES` in `src/components/sync/SyncSettings.tsx` so that Settings shows the right place.
2. **Permissions** tab: tick these four, then **Submit**.
   - `account_info.read` (already ticked)
   - `files.metadata.read`
   - `files.content.read`
   - `files.content.write`
3. **Settings** tab → **OAuth 2** → **Redirect URIs**: add each of these, exactly as written. Glade uses
   the first whose port is free.
   - `http://127.0.0.1:47821/dropbox`
   - `http://127.0.0.1:47822/dropbox`
   - `http://127.0.0.1:47823/dropbox`
4. Just below, leave **Allow public clients (Implicit Grant & PKCE)** on *Allow*.
5. At the top of the Settings tab, copy the **App key**. Glade doesn't use the app secret, so leave it there.

The app starts in *Development* status, where it works for you right away. The same tab has **Enable
additional users** for up to 500 people. Once 50 have connected, apply for production there within two
weeks, or nobody new can connect. It is free, but Dropbox reviews the app.

## 3. Give the keys to Glade

Create the file `src-tauri/keys/sync.env` with the lines you have:

```
GLADE_GOOGLE_CLIENT_ID=….apps.googleusercontent.com
GLADE_GOOGLE_CLIENT_SECRET=…
GLADE_DROPBOX_APP_KEY=…
```

It is git-ignored. Keep it that way: the keys end up inside the app, as with every desktop app, and
give nobody access to a user's files, but they don't belong in a public repository.

**For releases**, add repository secrets with the same three names on GitHub (Settings → Secrets and
variables → Actions → **New repository secret**). `release.yml` passes them on. A release built without
a service's keys simply can't connect to it.

## 4. Run it

```bash
bun run tauri dev
```

The keys are read when Glade is built, so stop and start it after changing them.
`bun run install:local` builds with the same file.

Then in Glade: open a folder → Settings → **Sync** → **Connect** beside the service. The browser opens;
allow access, and return to Glade. Then **Sync this folder**.

- Google may warn that it hasn't verified the app. It is your own: **Advanced** → **Go to Glade**.
- On another computer: connect the same account, then **Get a folder from …** in the same place. Don't
  copy the folder over by hand first.
- A folder syncs with one service at a time.

## 5. Check it with a real account

None of this has been run against the real services yet, only against stand-ins for them. Use a folder
with a few throwaway notes first, and go through it for each service you set up.

- [ ] **Connect** opens the browser; afterwards Glade shows your name and email.
- [ ] **Cancel** while waiting, and denying access in the browser, both return to Connect.
- [ ] **Sync this folder**: the files appear in `My Drive/Glade/<folder name>` or
      `Dropbox/Apps/Glade/<folder name>`, and the sidebar shows it synced.
- [ ] Edit a note: the new version is there a few seconds later.
- [ ] Quit and reopen Glade: still connected, and it syncs by itself.
- [ ] Dropbox only: put a file in the folder from the website or a phone. It arrives within two minutes.
      (At Google, files Glade didn't put there aren't seen.)
- [ ] Dropbox only: change just the case of a note's name, `note.md` → `Note.md`. Nothing is deleted.
- [ ] Attach a file larger than 8 MB: it arrives whole.
- [ ] On another computer, get the folder from the list. Edits travel both ways.
- [ ] Change the same note on both sides while one is offline: the later change wins, and the other is in
      `~/.config/glade/sync/replaced/` or in the service's version history.
- [ ] **Stop syncing**, change a note, then sync with the same folder again: it shows what merging does and
      waits for **Merge and sync**.
- [ ] Delete a folder of more than 10 notes: Glade lists them and asks before anything goes.
- [ ] Delete a note: it goes to the trash on the other side.
- [ ] Turn off the network: the sidebar says offline, and it recovers when it is back.
- [ ] **Disconnect**: files stay on both sides, and the "Glade" entry is gone from the system keyring.

## If something goes wrong

| What you see | Cause |
| --- | --- |
| "isn't set up" in Settings although the keys are in the file | Glade wasn't restarted, a name is misspelled, or Google's secret is missing |
| Google: `accessNotConfigured` | The Drive API isn't on for this project (step 1.2) |
| Google: "Access blocked" or only test users can sign in | The app isn't published (step 1.5) |
| Google: signed out after a week | The same: *Testing* ends every sign-in after 7 days |
| Dropbox: "Invalid redirect_uri" in the browser | The three addresses don't match exactly (step 2.3) |
| Dropbox: "Glade's Dropbox app lacks a permission" | Tick the four permissions and **Submit** (step 2.2), then disconnect and connect again: an existing sign-in keeps its old permissions |
| Connecting to Dropbox fails before the browser opens | Something else uses all three ports |

How it works, and what it does about conflicts and deletions: [specs/folder-sync.md](./specs/folder-sync.md).
