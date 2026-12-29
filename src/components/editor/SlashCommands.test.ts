import { describe, expect, it, vi } from "vitest";
import type { Editor } from "@tiptap/react";
import type { SuggestionProps } from "@tiptap/suggestion";

const { suggestions } = vi.hoisted(() => ({ suggestions: [] as Array<{ render: () => any }> }));
vi.mock("@tiptap/suggestion", () => ({
  Suggestion: (options: { render: () => any }) => {
    suggestions.push(options);
    return {};
  },
}));

import { getSlashCommands, SlashCommands, registerSlashCommandCallbacks, unregisterSlashCommandCallbacks } from "./SlashCommands";

describe("slash commands in multiple editors", () => {
  it("routes each editor's events to its own callbacks even after another editor closes", () => {
    const first = {} as Editor;
    const second = {} as Editor;
    const firstStart = vi.fn();
    const secondStart = vi.fn();
    const firstExit = vi.fn();
    const secondExit = vi.fn();
    registerSlashCommandCallbacks(first, firstStart, vi.fn(), firstExit);
    registerSlashCommandCallbacks(second, secondStart, vi.fn(), secondExit);
    const createPlugins = SlashCommands.config.addProseMirrorPlugins!;
    createPlugins.call({ editor: first, options: { omit: [] } } as any);
    createPlugins.call({ editor: second, options: { omit: [] } } as any);
    const [firstMenu, secondMenu] = suggestions.slice(-2).map((suggestion) => suggestion.render());
    const props = { clientRect: () => ({}) } as unknown as SuggestionProps;
    firstMenu.onStart(props);
    secondMenu.onStart(props);
    expect(firstStart).toHaveBeenCalledOnce();
    expect(secondStart).toHaveBeenCalledOnce();
    unregisterSlashCommandCallbacks(first);
    firstMenu.onExit();
    secondMenu.onExit();
    secondMenu.onStart(props);
    expect(firstExit).not.toHaveBeenCalled();
    expect(secondExit).toHaveBeenCalledOnce();
    expect(secondStart).toHaveBeenCalledTimes(2);
    unregisterSlashCommandCallbacks(second);
  });
});

describe("the board command", () => {
  it("is offered only in an empty note", () => {
    const ids = (empty: boolean, query = "") => getSlashCommands(query, empty).map((item) => item.id);
    expect(ids(true)).toContain("kanban");
    expect(ids(true, "board")).toContain("kanban");
    expect(ids(false)).not.toContain("kanban");
    expect(ids(false, "kanban")).toEqual([]);
  });
});
