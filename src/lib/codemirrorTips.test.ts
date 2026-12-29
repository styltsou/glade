import { EditorView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { codeFolding, foldEffect } from "@codemirror/language";
import { expect, it } from "vitest";
import { withoutNativeTips } from "./codemirrorTips";

it("draws folded code and invisible characters without native tooltips", () => {
  const view = new EditorView({ state: EditorState.create({ doc: "a\u0000b\nfolded\nend", extensions: [codeFolding(), withoutNativeTips] }) });
  view.dispatch({ effects: foldEffect.of({ from: 3, to: 10 }) });
  expect(view.dom.querySelector(".cm-foldPlaceholder")).not.toBeNull();
  expect(view.dom.querySelector<HTMLElement>(".cm-specialChar")!.dataset.title).toBe("Control character null");
  expect(view.dom.querySelector("[title]")).toBeNull();
  view.destroy();
});
