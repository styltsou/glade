import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { SingleFileNotice } from "./SingleFileNotice";

it("explains access and Undo in single-file windows only", () => {
  expect(renderToStaticMarkup(<SingleFileNotice visible={false} />)).toBe("");
  const notice = renderToStaticMarkup(<SingleFileNotice visible />);
  expect(notice).toContain("may access other files according to its permissions");
  expect(notice).toContain("Turn-wide Undo is unavailable");
  expect(notice).toContain("open a folder");
});
