import type { Meta, StoryObj } from "@storybook/react-vite";
import { Overview } from "@/storybook/Overview";
import * as screens from "./SyncScreens.stories";

const { NothingConnected, Off, TurnedOn, SameName, Merge, Syncing, Synced, Renamed, Failed } = screens;
const { Others, NoFolderOpen, Download, IntoEmpty, IntoFull, Refused } = screens;

const meta = {
  title: "Sync/All screens",
  parameters: { layout: "fullscreen", controls: { disable: true } },
} satisfies Meta;

export default meta;

export const AllScreens: StoryObj = {
  name: "All screens",
  render: (_, { globals }) => (
    <Overview of={screens.default.title} globals={globals} parts={[
      {
        name: "1. Sync the folder you have open",
        say: "Starts at the top left, in the order you would meet them. The open folder is called Notes.",
        screens: { NothingConnected, Off, TurnedOn, SameName, Merge, Syncing, Synced, Renamed, Failed },
      },
      {
        name: "2. Get another folder from the cloud",
        say: "Shows when the open folder already syncs, or when no folder is open.",
        screens: { Others, NoFolderOpen, Download, IntoEmpty, IntoFull, Refused },
      },
    ]} />
  ),
};
