# Active-run Linux desktop checks — 2026-12-01

Partial native verification with real Codex, following the user's request to use Linux accessibility APIs. This is separate from the earlier mock browser preview and automated tests, and is not sign-off for every agent or platform.

## Method

- Rebuilt and launched the current source with `bun run tauri dev --no-watch`, a Vite server on port 1430, private Xvfb display `:98` and a separate D-Bus session.
- Glade used `GLADE_CONFIG_DIR=/tmp/glade-active-run-20261201/config` and twelve authored Markdown notes under `/tmp/glade-active-run-20261201/notes`. Driver input was guarded by the scratch root and display, and XTest required exactly one Glade window there.
- Used GI's AT-SPI API to inspect controls, activate buttons and links, and check accessibility states. XTest supplied text and Escape; the full composer text was checked before Send. Accessibility nodes that disappeared during rendering were skipped after an initial stale-node failure.
- Real Codex used the installed ACP 2.12.1 adapter, 6 Luna / Medium and Edit notes. No provider responses or native tool events were mocked.
- Screenshots and timestamped accessibility snapshots are under `/tmp/glade-active-run-20261201/evidence`.

## Observed results

| Check | Result |
| --- | --- |
| Real note reads and creations | Codex read all twelve notes, with one read tool call per path, then created Review.md and Next.md. Native chat displayed the named read steps while the answer was active; completed calls and the actual created files were also confirmed from the saved chat and disk. |
| Open picker during a run | A second request ran `sleep 30; cat Note01.md`, then created Probe.md. While the command was in progress, AT-SPI activated Select model and effort and the popup opened. Screenshot: `model-picker-running.png`. |
| Keep current model and effort | The popup explained that choices stay fixed. Model rows and Thinking effort lacked the enabled/sensitive accessibility states; 6 Luna remained selected and the trigger showed 6 Luna / Medium. Stop response remained enabled. The same turn completed normally and created Probe.md. No model or effort selection was made. |
| Visible progress after text | The screenshot shows the already-streamed commentary, the running command step, a separate active progress line and Stop. Once the turn completed, Send replaced Stop and the active status disappeared. |
| Note citations | Activating Probe.md in the answer opened the Probe tab and editor with marker-7. Screenshot: `note-citation-opened.png`. |
| Original notes preserved | All twelve original note bodies exactly matched their authored baseline after both turns. Only Review.md, Next.md and Probe.md were added. |
| External citation styling | The native answer exposed Reference as a link and showed the underline and external-link arrow. AT-SPI activation and focused Enter were exercised. |
| External browser window | **Not fully verified.** No new page was visible through the connected Chrome tool or the isolated accessibility bus. A separate system-opener diagnostic reported the default handler as helium.desktop and `xdg-open https://example.com/` returned success with “Opening in existing browser session.” Helium was not exposed to the available browser/accessibility inspection. This diagnostic is not proof of the rendered browser page or of the app click's handoff. |
| Live Creating label | **Not captured.** The real runs created notes and displayed their completed summaries, but an active creation label was too brief to capture in this pass. Its explicit addition-metadata behavior remains covered by automated event/rendering tests, not claimed as a native visual pass. |

## Bug found and fixed

The first native answer listed bare filenames such as Note01.md. Markdown linkification treated `.md` as a web top-level domain and made these external links. Disabled fuzzy domain/email matching while preserving explicit HTTP(S) URLs and Markdown citations. A new regression keeps bare `.md`, `.markdown` and `.mdx` names inert. After hot reload, the native screenshot showed those filenames as plain text and Reference retained its external-link styling.

Post-fix checks: 58 focused frontend tests passed across the markdown renderer, panel, picker, answer, activity descriptions and assistant store; TypeScript passed. The earlier full-suite/build results remain in the progress record and predate this small linkification correction. Other agents, Windows/macOS, browser-page verification and a captured live Creating state remain outstanding.

## Linux follow-up — browser, creation and single-file loading

- An isolated Tauri window and disposable Chrome profile were used with a private Xvfb display and D-Bus session. OpenCode Big Pickle returned a Markdown citation to `https://example.com/`. Activating the accessible link in Glade opened Chrome on the private display; Chrome's accessibility tree showed the example.com address, the `Example Domain` document and its rendered paragraph. The browser handler was configured only for the disposable test environment. This verifies the actual app-to-browser path, not every browser or URL.
- In a single-file window with the same disposable configuration reused after earlier folder testing, Codex 5.6 Luna / Low created `CodexCheck.md`. An AT-SPI event listener recorded `Creating CodexCheck.md` in the active answer before the completed response; the file contained the requested note. The saved chat confirmed the model and Low effort. Earlier in the follow-up, OpenCode created `ActivityA.md`, but its write event did not produce a captured Creating label; no provider-wide claim follows from the Codex result.
- The single-file editor showed its note before and after OpenCode read a sibling and, after Allow once, appended to it. In the same window, Codex 5.6 Luna / Low read and appended to that sibling and created a separate sibling file; the open editor stayed loaded and unchanged. This repeats the key interactions with a reused configuration and switches agents in one window, but does not explain or rule out the earlier intermittent Loading observation. All files were disposable test data.
