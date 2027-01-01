import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorHarness } from "./EditorHarness";
import links from "./fixtures/links.md?raw";
import wikiLinks from "./fixtures/wiki-links.md?raw";
import images from "./fixtures/images.md?raw";

const meta = {
  title: "Editor/Links and images",
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Links: Story = {
  render: () => <EditorHarness content={links} />,
};

export const WikiLinks: Story = {
  name: "Wiki links",
  render: () => <EditorHarness content={wikiLinks} />,
};

export const Images: Story = {
  render: () => <EditorHarness content={images} />,
};
