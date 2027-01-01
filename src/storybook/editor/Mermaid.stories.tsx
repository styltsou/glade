import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorHarness } from "./EditorHarness";
import mermaid from "./fixtures/mermaid.md?raw";

const meta = {
  title: "Editor/Mermaid",
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Diagrams: Story = {
  render: () => <EditorHarness content={mermaid} />,
};
