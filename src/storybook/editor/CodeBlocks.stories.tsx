import type { Meta, StoryObj } from "@storybook/react-vite";
import { EditorHarness } from "./EditorHarness";
import codeLanguages from "./fixtures/code-languages.md?raw";
import codeBare from "./fixtures/code-bare.md?raw";
import codeDiagrams from "./fixtures/code-diagrams.md?raw";

const meta = {
  title: "Editor/Code blocks",
  parameters: {
    layout: "fullscreen",
  },
} satisfies Meta;

export default meta;
type Story = StoryObj<typeof meta>;

export const Languages: Story = {
  render: () => <EditorHarness content={codeLanguages} />,
};

export const BareFence: Story = {
  name: "Bare fence",
  render: () => <EditorHarness content={codeBare} />,
};

export const TextDiagrams: Story = {
  name: "Text diagrams",
  render: () => <EditorHarness content={codeDiagrams} />,
};

export const ReadOnly: Story = {
  name: "Read only",
  render: () => <EditorHarness content={codeLanguages} editable={false} showBlockHandles={false} />,
};
