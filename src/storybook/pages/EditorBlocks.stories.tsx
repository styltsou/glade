import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorBlocksPage } from "@/storybook/pages/EditorBlocksPage";

const meta = {
  title: "Pages/Editor blocks",
  component: EditorBlocksPage,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof EditorBlocksPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllBlocks: Story = {
  name: "All blocks",
};
