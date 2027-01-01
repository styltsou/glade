import type { Meta, StoryObj } from "@storybook/react-vite";
import { ThemesPage } from "@/storybook/pages/ThemesPage";

const meta = {
  title: "Pages/Themes",
  parameters: {
    layout: "fullscreen",
  },
  render: (_args, context) => (
    <ThemesPage mode={context.globals.mode === "light" ? "light" : "dark"} />
  ),
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const AllThemes: Story = {
  name: "All themes",
};
