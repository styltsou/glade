# Glade contributor notes

## UX rules

- Read `docs/ux-rules.md` before adding a way to create or open something, and follow it. When a rule changes, update it in the same task.

## AI feature work

- Read `docs/specs/ai-native-agent-tools.md` first. It is the direction for AI work (the Zed route): what to keep from the current design, what is being retired, and the order of work.
- Read `docs/ai-progress.md` before changing AI assistance. It is the current implementation and handoff record; its "Zed route" items track progress on the plan.
- After meaningful AI changes, update its implementation checklist, verification results, remaining work and dated change log in the same task.
- Keep implemented code, automated checks and live provider/desktop checks distinct. Do not mark proposed features as implemented or unrun checks as passed.
- Keep the implemented section of `docs/specs/ai-assistance-acp.md` consistent with the progress record. Clearly label future designs as planned.
- Do not add new `<glade-*>` action blocks or extend the Landlock sandbox; both are being retired by the plan above.
