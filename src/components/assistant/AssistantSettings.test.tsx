import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AssistantSettings } from "./AssistantSettings";

const state = vi.hoisted(() => ({ alwaysAllowed: [] as string[] }));
vi.mock("@/store/assistant", () => ({ useAssistant: (select: (value: typeof state) => unknown) => select(state) }));
vi.mock("./AgentList", () => ({ AgentList: () => null }));

it("explains agent-controlled permissions even with saved legacy grants", () => {
  for (const grants of [[], ["delete"]]) {
    state.alwaysAllowed = grants;
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<AssistantSettings />);
    expect(host.textContent).toContain("Some modes allow commands, moves and deletions inside your notes folder without asking.");
    expect(host.textContent).not.toContain("asks before it renames");
    expect(host.textContent).not.toContain("asks before running commands");
    expect(host.textContent!.includes("Permissions for older chats")).toBe(grants.length > 0);
  }
});
