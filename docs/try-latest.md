# Try the latest Glade without a release

You can run the current source locally without a GitHub release or version tag. AI is enabled in development builds. AI has partial live coverage on Linux; Windows AI behavior and the latest picker changes still need desktop verification.

## Windows: first-time setup

Install these once:

- [Git for Windows](https://git-scm.com/download/win).
- [Bun](https://bun.sh/docs/installation).
- [Rust](https://rustup.rs), accepting the default Windows MSVC toolchain.
- [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/), including **Desktop development with C++**.
- Microsoft Edge WebView2 Runtime, if it is missing. See [Tauri's Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows).

Close and reopen PowerShell after installation. Then run:

```powershell
git clone https://github.com/styltsou/glade.git
cd glade
git switch main
bun install --frozen-lockfile
$env:CARGO_BUILD_JOBS = "3"
bun run tauri dev
```

The first build can take a while. Keep PowerShell open while using Glade; Ctrl+C stops the development process. Later launches need only `cd glade` and `bun run tauri dev`.

## Linux: first-time setup

Install Git, [Bun](https://bun.sh/docs/installation), [Rust](https://rustup.rs) and the [Tauri packages for your distribution](https://v2.tauri.app/start/prerequisites/#linux). Then:

```bash
git clone https://github.com/styltsou/glade.git
cd glade
git switch main
bun install --frozen-lockfile
CARGO_BUILD_JOBS=3 bun run tauri dev
```

On a machine with limited RAM and a systemd user session, run the last command under a memory cap instead:

```bash
systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- env CARGO_BUILD_JOBS=3 bun run tauri dev
```

## Try the AI

1. Open a disposable folder with a few Markdown notes and links.
2. Open **Settings → AI**. Set up an agent and sign in using its offered flow. Model access and usage limits belong to that agent/account.
3. Open chat with **Ctrl+Shift+J**, choose a model and effort, and ask a question about your notes. Try an edit and its Undo afterwards.

Agent permissions control which changes need approval. In a folder window Glade provides turn-wide Undo for notes in that folder; outside changes and single-file windows have no turn-wide checkpoint.

## Get the next changes

Stop the development process with Ctrl+C, then run in the existing checkout:

```bash
git switch main
git pull --ff-only
bun install --frozen-lockfile
bun run tauri dev
```

These commands also work in PowerShell. If Git reports local changes or a diverged branch, keep them and ask the person helping you before resetting anything. Development builds do not auto-update from GitHub Releases: repeat these commands when you want a newer source version. `git rev-parse --short HEAD` shows the revision you are testing.

Only pushed commits are available through `git pull`. For changes still on the developer's machine, they can share a source ZIP made from the desired commit instead. Unzip it, open a terminal in the folder, install the same prerequisites, then run `bun install --frozen-lockfile` and `bun run tauri dev`. A ZIP has no Git history; replace it with a new copy to update.

## Optional: make a Windows installer with AI

From the source folder in PowerShell:

```powershell
$env:VITE_GLADE_AI = "1"
$env:CARGO_BUILD_JOBS = "3"
bun run tauri build --bundles nsis
Remove-Item Env:VITE_GLADE_AI
Get-ChildItem src-tauri\target\release\bundle\nsis\*.exe
```

Run the generated installer. This installs the normal Glade application and can replace an existing installation. A self-built installer uses the normal release updater; a later published release may replace it with a build where AI is disabled. Use the development route above when you want to stay on source builds.

For an AI-enabled Linux local installation, use `VITE_GLADE_AI=1 CARGO_BUILD_JOBS=3 bun run install:local`. It installs under `~/.local`; rerun after updating the source. See the [source-build instructions](../README.md#build-from-source) for details.
