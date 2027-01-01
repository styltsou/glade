import type { Meta, StoryObj } from "@storybook/react-vite";
import { whileOpen, withAppParts } from "@/storybook/desktop";
import { Overview } from "./Overview";
import { pressThrough, startScreen } from "./SyncScreen";
import { SyncSidebar } from "./SyncSidebar";

/** The sync's button at the foot of the sidebar, with its menu open, in every state. */
const meta = {
  title: "Sync/Sidebar",
  component: SyncSidebar,
  args: { press: ["Dropbox"] },
  decorators: [withAppParts, whileOpen(startScreen)],
  parameters: { layout: "fullscreen", controls: { disable: true } },
  play: ({ args, canvasElement }) => pressThrough(canvasElement, args.press),
} satisfies Meta<typeof SyncSidebar>;

export default meta;
type Story = StoryObj<typeof meta>;
/** What to know about it, shown on the page with all of them. */
const say = (text: string) => ({ say: text });

export const AllStates: Story = {
  name: "All states",
  args: { press: [] },
  render: (_, { globals }) => (
    <Overview of={meta.title} globals={globals} width="sidebar" parts={[
      { name: "It looks after itself", say: "Click beside a menu to see only the button, and hover that for its tooltip.", screens: { Synced, LeftOut, Starting, Syncing, Paused, Offline } },
      { name: "It needs you", screens: { Failed, Deletions, NameTaken, SignedOut, Stuck } },
    ]} />
  ),
};
export const Changing: Story = {
  name: "From one state to the next",
  args: { folder: "synced", switches: true },
};

export const Synced: Story = { name: "Synced", args: { folder: "synced" }, parameters: say("The button's tooltip says when.") };
export const LeftOut: Story = { name: "Synced, with files left out", args: { folder: "leftOut" } };
export const Starting: Story = { name: "Syncing, not known how much", args: { folder: "starting" } };
export const Syncing: Story = { name: "Syncing", args: { folder: "syncing" }, parameters: say("Hover the bar for the size.") };
export const Paused: Story = { name: "Paused", args: { folder: "paused" } };
export const Offline: Story = { name: "Offline", args: { folder: "offline" }, parameters: say("Syncs by itself once it is back online.") };
export const Failed: Story = { name: "Couldn't sync", args: { folder: "error" } };
export const Deletions: Story = { name: "It would delete many files", args: { folder: "deletions" }, parameters: say("Nothing is deleted until you choose.") };
export const NameTaken: Story = { name: "You switched service", args: { folder: "switched" }, parameters: say("Dropbox has a folder of this name, with other files.") };
export const SignedOut: Story = { name: "Signed out", args: { folder: "signedOut" } };
export const Stuck: Story = { name: "It can't go on as it was set up", args: { folder: "stuck" }, parameters: say("Its folder there is gone, or belongs to another account.") };
