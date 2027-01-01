import type { Meta, StoryObj } from "@storybook/react-vite";
import { whileOpen, withAppParts } from "@/storybook/desktop";
import { pressThrough, startScreen, SyncScreen } from "./SyncScreen";

/** Settings → Sync, one screen a story, in the order they are met. The open folder is called Notes. */
const meta = {
  title: "Sync/Screens",
  component: SyncScreen,
  decorators: [withAppParts, whileOpen(startScreen)],
  parameters: { layout: "fullscreen", controls: { disable: true } },
  play: ({ args, canvasElement }) => pressThrough(canvasElement, args.press),
} satisfies Meta<typeof SyncScreen>;

export default meta;
type Story = StoryObj<typeof meta>;
/** What to know about it, shown on the page with all of them. */
const say = (text: string) => ({ say: text });

// ---- The folder that is open
export const NothingConnected: Story = {
  name: "Nothing connected yet",
  args: { whole: true, disconnected: true },
  parameters: say("There is no switch to turn on. The keys are remembered, so it only takes Connect."),
};
export const Off: Story = {
  name: "Connected, sync off",
  args: { whole: true, others: true },
  parameters: say("Just the switch. Nothing else shows."),
};
export const TurnedOn: Story = {
  name: "You turn it on",
  args: { others: true, press: ["Sync this folder"] },
  parameters: say("Now the setup opens. Nothing syncs until you pick a folder. Cancel turns the switch off again."),
};
export const SameName: Story = {
  name: "Dropbox has one with the same name",
  args: { others: true, sameName: true, press: ["Sync this folder"] },
  parameters: say("That one comes first. It is still you who picks."),
};
export const Merge: Story = {
  name: "Both folders have different files",
  args: { others: true, mixed: true, press: ["Sync this folder", "Recipes"] },
  parameters: say("Asked after you pick, before anything happens."),
};
export const Syncing: Story = { name: "The first sync", args: { folder: "syncing" } };
export const Synced: Story = { name: "Up to date, same name", args: { folder: "synced" } };
export const Renamed: Story = {
  name: "Up to date, different name",
  args: { folder: "renamed" },
  parameters: say("Notes here, Recipes in Dropbox. Only then it says which folder it is."),
};
export const Failed: Story = {
  name: "Something went wrong",
  args: { folder: "error" },
  parameters: say("Try again is an icon with a tooltip. Hover it."),
};

// ---- Another folder, from the cloud
export const Others: Story = {
  name: "The open folder syncs",
  args: { folder: "synced", others: true },
  parameters: say("The rest of what is in Dropbox is listed below it."),
};
export const NoFolderOpen: Story = { name: "No folder is open", args: { home: true, others: true } };
export const Download: Story = {
  name: "You press Download on Recipes",
  args: { home: true, others: true, press: ["Download Recipes"] },
  parameters: say("The same list, with Recipes opened up to ask where it goes."),
};
export const IntoEmpty: Story = {
  name: "The folder you picked is empty",
  args: { home: true, others: true, press: ["Download Recipes", "A folder you already have"] },
  parameters: say("No more questions."),
};
export const IntoFull: Story = {
  name: "The folder you picked has files",
  args: { home: true, others: true, mixed: true, press: ["Download Recipes", "A folder you already have"] },
};
export const Refused: Story = {
  name: "The folder you picked can't be used",
  args: { home: true, others: true, refused: true, press: ["Download Recipes", "A folder you already have"] },
};
