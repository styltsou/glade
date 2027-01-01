# Get keys for folder sync

Glade syncs folders through a person's own Google Drive or Dropbox. It signs in with **keys**: an app
that the person registers once with the service, for free. This guide gets those keys and enters them.

It is written so that an AI agent with a browser can follow it. A person can follow it just as well:
skip the first section.

## For the agent

**Your job:** end up with the values below, entered in Glade, for each service the person wants.

| Service | Values | Look like |
| --- | --- | --- |
| Google Drive | Client ID | `123456789-abc….apps.googleusercontent.com` |
| | Client secret | often starts with `GOCSPX-` |
| Dropbox | App key | about 15 lowercase letters and digits |

**Ask first**, all at once:

1. Google Drive or Dropbox? Glade uses one at a time, and can switch later. If unsure: Drive only sees files Glade put there, while Dropbox also
   picks up files added from a phone or the website.
2. Which Google or Dropbox account should own the app?
3. Do they already sync with Glade on another computer? Then **don't register anything**: the same keys
   have to be used on every computer. Get them from there or from where they were saved, and go to
   [Enter the keys](#enter-the-keys).

**The person does these.** Stop, say what is needed, and go on when they are done:

- 🧑 Signing in, passwords, codes, captchas, and making an account.
- 🧑 Accepting terms. Show which ones, and get a clear yes before ticking or pressing agree.
- 🧑 Allowing access when Glade connects.

**Rules:**

- Use a browser where the person is signed in, or can sign in themselves. Google often refuses sign-ins in
  automated browsers. If it does, ask for another browser and don't try to get around it.
- Don't write the client secret in chat, logs, screenshots, commits or any file other than those named here.
- Consoles change. When a button isn't where this guide says, go by the step's **Goal** and **Done when**.
- Do only what is listed. Never enter payment details or start a trial: none of this needs billing. If a page
  insists on it, stop and tell the person.
- Before making a project or an app, look whether one named for Glade exists already, and use that.
- Check **Done when** before going on. If a step can't be completed, say which one and what the page shows.

## Google Drive

About ten minutes. Every page must show the same project in the picker at the top.

### G1. Make a project

- **Goal:** a Google Cloud project for Glade.
- **Open:** <https://console.cloud.google.com/projectcreate>
- **Do:** Project name `Glade` → **Create**. Leave organization and location as they are. A first visit asks to
  accept Google Cloud's terms (🧑).
- **Done when:** the project picker shows `Glade`. Note the project ID (like `glade-123456`), and add
  `?project=<project ID>` to the addresses below to stay in it.

### G2. Turn on the Drive API

- **Goal:** the Google Drive API is enabled in the project.
- **Open:** <https://console.cloud.google.com/apis/library/drive.googleapis.com>
- **Do:** **Enable**.
- **Done when:** the page says the API is enabled, or shows **Manage** in place of **Enable**.

### G3. Describe the app

- **Goal:** the sign-in screen is configured, for external users.
- **Open:** <https://console.cloud.google.com/auth/branding>
- **Do:** **Get started**, then:

  | Field | Value |
  | --- | --- |
  | App name | `Glade` |
  | User support email | the person's own, from the list |
  | Audience | **External** |
  | Contact information | the person's email |

  Agree to the user data policy (🧑) → **Create**. Add no logo: it can bring in a review.
- **Done when:** the Branding page shows the app name and no longer offers **Get started**.

### G4. Allow the one permission

- **Goal:** the scope `https://www.googleapis.com/auth/drive.file`, and no other.
- **Open:** <https://console.cloud.google.com/auth/scopes>
- **Do:** **Add or remove scopes** → filter for `drive.file` and tick it, or paste the scope under **Manually add
  scopes** → **Update** → **Save**.
- **Done when:** it is listed under **non-sensitive** scopes. If something is under sensitive or restricted, the
  wrong one was picked: remove it.

### G5. Publish it

- **Goal:** the publishing status is **In production**. In *Testing*, every sign-in ends after 7 days.
- **Open:** <https://console.cloud.google.com/auth/audience>
- **Do:** tell the person that this lets any Google account sign in to the app, but gives nobody access to
  their files. Then **Publish app** → **Confirm**.
- **Done when:** the status says **In production**. No verification is needed for this scope: don't submit one.

### G6. Get the keys

- **Goal:** a client ID and a client secret of type **Desktop app**.
- **Open:** <https://console.cloud.google.com/auth/clients>
- **Do:** **Create client** → Application type **Desktop app**, name `Glade` → **Create**.
- **Done when:** the client ID and secret are shown. **Don't close this before both are entered or saved**: the
  secret may not be shown again. If it is lost, open the client and add a new secret.
- **Check:** the type is Desktop app. A *Web application* client doesn't work with Glade.

Go to [Enter the keys](#enter-the-keys).

## Dropbox

About five minutes.

### D1. Make the app

- **Goal:** a Dropbox app that can reach only its own folder.
- **Open:** <https://www.dropbox.com/developers/apps/create>
- **Do:**

  | Field | Value |
  | --- | --- |
  | API | **Scoped access** |
  | Type of access | **App folder**. Not *Full Dropbox*: it can't be changed later |
  | Name | `Glade <something of theirs>`, such as `Glade Ada` |

  Names are unique across all of Dropbox, so plain `Glade` is likely taken. The synced files go to
  `Apps/<name>`, so ask the person if they mind the name. Accept the terms (🧑) → **Create app**.
- **Done when:** the app's Settings tab opens and shows **App folder** as its permission type.

### D2. Allow the permissions

- **Goal:** exactly these four. Do this before connecting: a sign-in keeps the permissions it was made with.
- **Do:** **Permissions** tab → tick → **Submit**.
  - `account_info.read` (ticked from the start)
  - `files.metadata.read`
  - `files.content.read`
  - `files.content.write`
- **Done when:** the four are still ticked after reloading the page.

### D3. Add the redirect addresses

- **Goal:** Dropbox can send the person back to Glade. Glade uses the first address whose port is free.
- **Do:** **Settings** tab → **OAuth 2** → **Redirect URIs** → add each one, exactly as written, with no slash
  at the end:

  ```
  http://127.0.0.1:47821/dropbox
  http://127.0.0.1:47822/dropbox
  http://127.0.0.1:47823/dropbox
  ```

  Leave **Allow public clients (Implicit Grant & PKCE)** on **Allow**.
- **Done when:** all three are listed.

### D4. Get the key

- **Goal:** the **App key**, at the top of the Settings tab.
- Glade doesn't use the app secret: leave it hidden. Don't generate an access token, and don't apply for
  production.

## Enter the keys

1. In Glade: **Settings → Sync → Add keys** beside the service.
2. Fill in the values and press **Save and connect**. An agent that can't operate Glade asks the person to
   paste them, straight from the open browser tab.
3. 🧑 The browser opens: sign in and allow access. Google may say it hasn't verified the app. It is the
   person's own: **Advanced → Go to Glade**.
4. **Done when:** Settings → Sync shows the person's name and email under the service.

Then open a folder, turn on **Sync this folder** and pick which folder there it syncs with, or a new one. (With
none there yet, it just starts.) **Done when** it says *Synced*, and the files are in
`My Drive/Glade/<folder>` or `Dropbox/Apps/<app name>/<folder>`.

**Keep the keys** in the person's password manager. On another computer, enter the *same* ones, connect, and
use **Get a folder from …** there, or turn on **Sync this folder** for an open one and pick the folder. With keys from another app Glade can't see the folders already synced.

Glade keeps the client secret in the system keyring. The client ID and app key are not secret.

## If something goes wrong

| What you see | Cause | Do |
| --- | --- | --- |
| Google: "Access blocked", or only test users can sign in | Not published | G5 |
| Google: signed out after a week | The same | G5, then connect again |
| Google: `Error 401: invalid_client` in the browser | Wrong client ID, or the client was deleted | Copy it again from G6 |
| Glade: "doesn't accept the keys" | Wrong client secret | **Change keys**; if the secret is lost, make a new one in G6 |
| `accessNotConfigured` when syncing | The Drive API is off in this project | G2, then wait a few minutes |
| Dropbox: "Invalid redirect_uri" in the browser | An address differs | D3 |
| Dropbox: "lacks a permission" | Permissions were added after connecting | D2, then disconnect and connect again |
| Dropbox can't connect, and no browser opens | Something else uses all three ports | Close it |
| The browser shows an error and Glade keeps waiting | It isn't told about errors on the service's own page | **Cancel** in Glade, fix, connect again |
| "The synced folder is no longer in your cloud storage" after changing keys | Keys of another app | Enter the first ones again |

## Building Glade with keys

Not needed to use sync. It is for a build that connects without asking for keys. Keys entered in Settings come first.

- Put them in `src-tauri/keys/sync.env` (git-ignored), then build or restart `bun run tauri dev`:

  ```
  GLADE_GOOGLE_CLIENT_ID=….apps.googleusercontent.com
  GLADE_GOOGLE_CLIENT_SECRET=…
  GLADE_DROPBOX_APP_KEY=…
  ```

- For releases, add repository secrets with the same names on GitHub (Settings → Secrets and variables →
  Actions); `release.yml` passes them on. Without them, releases ask people for their own.
- They end up readable inside the app, as with every desktop app. They give nobody access to a user's files.
- Whoever registered them is then responsible for them: Dropbox reviews an app before many people can
  connect to it, and a suspended app stops sync for everyone. People who synced with their own keys keep using those.
- If the Dropbox app isn't called `Glade`, change `PLACES` in `src/components/sync/SyncSettings.tsx`.

## For contributors: check it with real accounts

This has only been run against stand-ins for the services. With a few throwaway notes, for each service:

- [ ] Wrong keys, then the right ones. **Cancel** while waiting, and denying access, both return to Connect.
- [ ] **Sync this folder**: the files are there, and the sidebar shows it synced.
- [ ] Edit a note: the new version is there a few seconds later.
- [ ] Quit and reopen Glade: still connected, and it syncs by itself.
- [ ] Dropbox: a file added from the website or a phone arrives within two minutes.
- [ ] Dropbox: change just the case of a name, `note.md` → `Note.md`. Nothing is deleted.
- [ ] Attach a file larger than 8 MB: it arrives whole.
- [ ] Another computer, same keys: get the folder from the list. Edits travel both ways.
- [ ] Change the same note on both sides while one is offline: the later change wins, and the other is in
      `~/.config/glade/sync/replaced/` or in the service's version history.
- [ ] **Pause syncing**, change a note, resume: the change goes up. Delete the folder at the service: the sync stops with an
      error, nothing is deleted here, and **Set up again** starts over.
- [ ] Delete a folder of more than 10 notes: Glade lists them and asks before anything goes.
- [ ] Delete a note: it goes to the trash on the other side.
- [ ] **Pause syncing** during a large upload, restart Glade, then **Resume**: it stays paused until then, and goes on
      from where it was.
- [ ] Turn off the network: the sidebar says offline, and it recovers when it is back.
- [ ] Connect the other service: it asks first, cancelling the sign-in keeps the old one, and the open folder then
      syncs with the new one. Another synced folder does once opened.
- [ ] **Disconnect**: files stay on both sides, and the account's entry is gone from the system keyring.

How it works, and what it does about conflicts and deletions: [specs/folder-sync.md](./specs/folder-sync.md).
