import type { Meta, StoryObj } from "@storybook/react-vite";
import { Overview } from "@/storybook/Overview";
import * as screens from "./AiScreens.stories";

const { Looking, NothingInstalled, Downloading, Installing, InstallFailed, NoAdapter, NoDownload } = screens;
const { SignedOut, HowToSignIn, InBrowser, InTerminal, WithApiKey, SignInFailed } = screens;
const { Connected, OtherAccounts, LookFailed, FirstLookFailed, Chats, ClearChats, Cleared } = screens;

const meta = {
  title: "AI settings/All screens",
  parameters: { layout: "fullscreen", controls: { disable: true } },
} satisfies Meta;

export default meta;

export const AllScreens: StoryObj = {
  name: "All screens",
  render: (_, { globals }) => (
    <Overview of={screens.default.title} globals={globals} parts={[
      {
        name: "1. Find and install agents",
        say: "Starts at the top left, in the order you would meet them.",
        screens: { Looking, NothingInstalled, Downloading, Installing, InstallFailed, NoAdapter, NoDownload },
      },
      { name: "2. Sign in", screens: { SignedOut, HowToSignIn, InBrowser, InTerminal, WithApiKey, SignInFailed } },
      { name: "3. Connected", screens: { Connected, OtherAccounts, LookFailed, FirstLookFailed } },
      { name: "4. Saved chats", screens: { Chats, ClearChats, Cleared } },
    ]} />
  ),
};
