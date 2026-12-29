import { expect, it } from "vitest";
import { useStore } from "@/store";
import { createNoteSearch } from "./noteLinking";

it("suggests PDFs to link to only while they are shown", async () => {
  const file = (path: string) => ({ id: path, name: path, path, is_dir: false, children: [], modified: null, created_at: null, tags: [] });
  const initial = useStore.getState();
  useStore.setState({ target: { kind: "folder", path: "/n" }, entries: [file("plan.md"), file("plan.pdf")] as never });
  const found = async () => (await createNoteSearch().items("plan")).map((item) => item.id);
  expect(await found()).toEqual(["plan.md", "plan.pdf"]);
  useStore.setState({ showPdfs: false });
  expect(await found()).toEqual(["plan.md"]);
  useStore.setState(initial, true);
});
