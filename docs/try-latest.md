# Install the latest Glade from source

Use an installed local build to try current Glade without publishing a release. Build once, then launch **Glade** from your app menu; no development server or terminal needs to stay open. Rebuild when you want newer changes.

AI is included by setting `VITE_GLADE_AI=1` **each time you build**. AI has partial live coverage on Linux; Windows AI behavior and the latest picker changes still need desktop verification.

## Linux: build and install

Install Git, [Bun](https://bun.sh/docs/installation), [Rust](https://rustup.rs) and the [Tauri packages for your distribution](https://v2.tauri.app/start/prerequisites/#linux) once. Then:

```bash
git clone https://github.com/styltsou/glade.git
cd glade
git switch main
bun install --frozen-lockfile
VITE_GLADE_AI=1 CARGO_BUILD_JOBS=3 bun run install:local
```

This compiles an optimized build and installs the binary, app-menu entry and icons for your user under `~/.local`, without sudo. Open **Glade** from your app menu, or run `~/.local/bin/glade`. You can close the build terminal. It replaces a previous local Glade installation and uses your existing Glade settings and chats.

On a machine with limited RAM and a systemd user session, replace the last command with:

```bash
systemd-run --user --scope -q -p MemoryMax=3G -p MemorySwapMax=0 -- env VITE_GLADE_AI=1 CARGO_BUILD_JOBS=3 bun run install:local
```

### Update your local installation

Close Glade, open a terminal in the same source checkout, then run:

```bash
git switch main
git pull --ff-only
bun install --frozen-lockfile
VITE_GLADE_AI=1 CARGO_BUILD_JOBS=3 bun run install:local
```

Launch Glade normally again. This local binary does not install updates from GitHub Releases; repeat these steps when you want newer changes. Use the memory-capped command above for rebuilding if needed.

## Windows: build an installer

Install these once:

- [Git for Windows](https://git-scm.com/download/win).
- [Bun](https://bun.sh/docs/installation).
- [Rust](https://rustup.rs), accepting the default Windows MSVC toolchain.
- [Microsoft C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/), including **Desktop development with C++**.
- Microsoft Edge WebView2 Runtime, if it is missing. See [Tauri's Windows prerequisites](https://v2.tauri.app/start/prerequisites/#windows).

Close and reopen PowerShell after installation. Then:

```powershell
git clone https://github.com/styltsou/glade.git
cd glade
git switch main
bun install --frozen-lockfile
$env:VITE_GLADE_AI = "1"
$env:CARGO_BUILD_JOBS = "3"
bun run tauri build --bundles nsis
Remove-Item Env:VITE_GLADE_AI
Get-ChildItem src-tauri\target\release\bundle\nsis\*.exe
```

Run the generated installer, then launch **Glade** from the Start menu. The build terminal can be closed. The installer can replace an existing Glade installation; an unsigned installer may prompt Windows SmartScreen.

### Update your Windows installation

Close Glade. In the existing checkout, run `git pull --ff-only` and `bun install --frozen-lockfile`, then repeat the build commands starting with `$env:VITE_GLADE_AI = "1"`. Run the new installer.

A self-built Windows installer uses the normal release updater; a later published release may replace it with a build where AI is disabled. Rebuilding locally enables AI again. The Linux local-install route above uses a plain binary and does not self-update this way.

## Set up AI

Open **Settings → AI**. Set up an agent and sign in using its offered flow. Model access and usage limits belong to that agent/account. Open chat with **Ctrl+Shift+J**, choose a model and effort, and try a question, edit and Undo in a disposable notes folder.

Agent permissions control which changes need approval. In a folder window Glade provides turn-wide Undo for notes in that folder; outside changes and single-file windows have no turn-wide checkpoint.

## Which source version are you running?

`git rev-parse --short HEAD` shows the source revision you built. A local rebuild does not need a new version number or tag. If Git reports local changes or a diverged branch, keep them and ask the person helping you before resetting anything.

Only pushed commits are available through `git pull`. For changes still on the developer's machine, they can share a source ZIP made from the desired commit instead. Unzip it, install the same prerequisites, then follow the install/build steps from `bun install --frozen-lockfile` onwards. A ZIP has no Git history; replace it with a new copy to update.

## Optional: development mode

For working on Glade's code, `bun run tauri dev` starts a development build with AI enabled automatically. Keep its terminal open. This is separate from the installed local build above.
