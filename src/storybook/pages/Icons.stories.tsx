import type { Meta, StoryObj } from "@storybook/react-vite";
import { IconsPage } from "@/storybook/pages/IconsPage";

const meta = {
  title: "Pages/Icons",
  component: IconsPage,
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta<typeof IconsPage>;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllIcons: Story = {
  name: "All icons",
};
