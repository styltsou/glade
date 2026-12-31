# Keys for folder sync

Put a file named `sync.env` here (git-ignored) and Glade is built with it:

```
GLADE_GOOGLE_CLIENT_ID=….apps.googleusercontent.com
GLADE_GOOGLE_CLIENT_SECRET=…
GLADE_DROPBOX_APP_KEY=…
```

The same names set in the environment win over the file, which is how release builds get them.
This is optional: without a service's keys, Glade asks people for their own in Settings → Sync. How to get them: `docs/folder-sync-setup.md`.
