import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorHarness } from "./EditorHarness";
import tables from "./fixtures/tables.md?raw";

const meta = {
  title: "Editor/Tables",
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Interactive: Story = {
  name: "Hover and active controls",
  render: () => <EditorHarness content={tables} />,
};

export const ReadOnly: Story = {
  name: "Read only",
  render: () => <EditorHarness content={tables} editable={false} showBlockHandles={false} />,
};
