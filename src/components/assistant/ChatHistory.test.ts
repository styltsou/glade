import { expect, it } from "vitest";
import { groupChats } from "./ChatHistory";

it("groups chats by when they were last used", () => {
  const now = new Date(2026, 10, 28, 15, 0).getTime();
  const at = (days: number, hour = 12) => new Date(2026, 10, 28 - days, hour).getTime();
  const chat = (id: string, updated: number) => ({ id, scope: "notes", title: id, updated });
  const groups = groupChats([chat("this morning", at(0, 9)), chat("last night", at(1, 23)), chat("on monday", at(4)), chat("last month", at(40))], now);
  expect(groups.map((g) => [g.label, g.chats.map((c) => c.id)])).toEqual([
    ["Today", ["this morning"]],
    ["Yesterday", ["last night"]],
    ["Previous 7 days", ["on monday"]],
    ["Earlier", ["last month"]],
  ]);
});
