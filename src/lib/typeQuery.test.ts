import { describe, expect, it } from "vitest";
import { parseTypeQuery } from "./typeQuery";
import { parseTagQuery } from "./tagQuery";

describe("parseTypeQuery", () => {
  it("leaves other text alone", () => {
    expect(parseTypeQuery("plan mytype:pdf ")).toEqual({ types: null, partial: null, rest: "plan mytype:pdf " });
  });

  it("reads whole types, in any case and in the plural", () => {
    expect(parseTypeQuery("type:pdf").types).toEqual(["pdf"]);
    expect(parseTypeQuery("Type:Boards plan")).toEqual({ types: ["board"], partial: null, rest: " plan" });
    expect(parseTypeQuery("type:note type:pdf x").types).toEqual(["note", "pdf"]);
  });

  it("narrows by a type that is still being typed", () => {
    expect(parseTypeQuery("type:")).toEqual({ types: null, partial: "", rest: "" });
    expect(parseTypeQuery("plan type:bo")).toEqual({ types: ["board"], partial: "bo", rest: "plan " });
    expect(parseTypeQuery("type:pdf type:bo").types).toEqual(["pdf"]);
  });

  it("matches nothing for a type that does not exist", () => {
    expect(parseTypeQuery("type:video x")).toEqual({ types: [], partial: null, rest: " x" });
  });

  it("works beside tags on either side", () => {
    expect(parseTagQuery(parseTypeQuery("tag:work type:pdf").rest)).toEqual({ tags: ["work"], partial: null, rest: "" });
    expect(parseTagQuery(parseTypeQuery("type:pdf tag:wo").rest)).toEqual({ tags: [], partial: "wo", rest: "" });
  });
});
