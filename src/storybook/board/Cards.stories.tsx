import type { Meta, StoryObj } from "@storybook/react-vite";
import { giveDesktop, whileOpen, withAppParts } from "@/storybook/desktop";
import { CardStates, WholeBoard } from "./CardStates";
import { addPicture, addressOf, servePictures } from "./pictures";

function start() {
  const stopServing = servePictures();
  const takeAway = giveDesktop({
    convertFileSrc: addressOf,
    invoke: (command, args) => {
      if (command === "save_pasted_image") return addPicture(args);
      if (command === "plugin:dialog|open") return ["/home/me/Notes/files/dunes.png"];
    },
  }, {});
  return () => { stopServing(); takeAway(); };
}

/** Cards on their board beside the window they open, in every state. Both share one card, so a change in one shows in the other. */
const meta = {
  title: "Board/Cards",
  component: CardStates,
  decorators: [withAppParts, whileOpen(start)],
  parameters: { layout: "fullscreen", controls: { disable: true } },
} satisfies Meta<typeof CardStates>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Covers: Story = { name: "Covers", args: { group: "covers" } };
export const Shapes: Story = { name: "Shapes and sizes", args: { group: "shapes" } };
export const Missing: Story = { name: "Missing pictures", args: { group: "missing" } };
export const Text: Story = { name: "Text and checklists", args: { group: "text" } };
export const Doing: Story = { name: "While you work on it", args: { group: "doing" } };
export const Whole: Story = { name: "A whole board", args: { group: "covers" }, render: () => <WholeBoard /> };
