import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { HighlightedText } from "./HighlightedText";

it("draws a line between a board's cards and still marks the match", () => {
  const html = renderToStaticMarkup(<HighlightedText text={"To do \u001f Ship it \u001f Rest"} query="ship" />);
  expect(html.match(/data-slot="inline-separator"/g)).toHaveLength(2);
  expect(html).toContain(">Ship</span> it");
  expect(html).not.toMatch(/[\u001f·]/);
});
