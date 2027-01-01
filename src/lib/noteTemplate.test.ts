import { expect, it } from "vitest";
import { fillTemplate } from "./noteTemplate";

const at = { day: { year: 2027, month: 1, day: 3 }, title: "2027-01-03", now: new Date(2027, 0, 5, 18, 4) };
const fill = (text: string) => fillTemplate(text, at);

it("fills in the day of the note, not today, and the time now", () => {
  expect(fill("{{title}} {{date}} {{time}}")).toBe("2027-01-03 2027-01-03 18:04");
  expect(fill("{{date:dddd, D MMMM YYYY}} {{time:h:mm a}}")).toBe("Sunday, 3 January 2027 6:04 pm");
  expect(fill("{{ Date }}{{date:}}")).toBe("2027-01-032027-01-03");
});

it("leaves everything else byte for byte", () => {
  const text = "---\r\ntags: [day]\r\ndate: {{date}}\r\n---\r\n\r\n{{other}} {{date:gggg}} {{title:x}} {{ }} $& {date}\t\r\n";
  expect(fill(text)).toBe(text.replace("{{date}}", "2027-01-03"));
});

it("puts in a title as it is written", () => {
  expect(fillTemplate("{{title}}", { ...at, title: "$& $1 {{date}}" })).toBe("$& $1 {{date}}");
});
