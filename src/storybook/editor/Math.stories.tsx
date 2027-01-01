import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorHarness } from "./EditorHarness";
import math from "./fixtures/math.md?raw";

const meta = {
  title: "Editor/Math",
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const InlineAndBlock: Story = {
  name: "Inline and block",
  render: () => <EditorHarness content={math} />,
};
