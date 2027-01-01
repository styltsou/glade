import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorHarness } from "./EditorHarness";
import taskLists from "./fixtures/task-lists.md?raw";

const meta = {
  title: "Editor/Task lists",
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const MixedTasks: Story = {
  name: "Mixed tasks",
  render: () => <EditorHarness content={taskLists} />,
};
