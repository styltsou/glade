import type { Meta, StoryObj } from "@storybook/react-vite";
import { pressThrough, whileOpen, withAppParts } from "@/storybook/desktop";
import { AiScreen, startScreen } from "./AiScreen";

/** Settings → AI, one screen a story, in the order they are met. */
const meta = {
  title: "AI settings/Screens",
  component: AiScreen,
  decorators: [withAppParts, whileOpen(startScreen)],
  parameters: { layout: "fullscreen", controls: { disable: true } },
  play: ({ args }) => pressThrough(args.press),
} satisfies Meta<typeof AiScreen>;

export default meta;
type Story = StoryObj<typeof meta>;
/** What to know about it, shown on the page with all of them. */
const say = (text: string) => ({ say: text });

const NONE = { codex: "missing", claude: "missing", opencode: "missing", antigravity: "missing" } as const;

// ---- Finding and installing them
export const Looking: Story = {
  name: "The first look",
  args: { first: true, look: "waits" },
  parameters: say("Only before any agent was ever found, and only when it takes longer than 0.2 seconds. Later the last known ones show at once."),
};
export const NothingInstalled: Story = {
  name: "Nothing installed yet",
  args: { agents: NONE },
  parameters: say("Antigravity is the only one you install yourself, so it has a link."),
};
export const Downloading: Story = {
  name: "An install",
  args: { agents: NONE, install: "downloading", press: ["Install"] },
  parameters: say("It goes on when Settings is closed."),
};
export const Installing: Story = {
  name: "The end of an install",
  args: { agents: NONE, install: "installing", press: ["Install"] },
};
export const InstallFailed: Story = {
  name: "An install that failed",
  args: { agents: NONE, install: "fails", press: ["Install"] },
};
export const NoAdapter: Story = {
  name: "Claude Code is there, its connector isn't",
  args: { agents: { claude: "noAdapter" } },
  parameters: say("You have the agent itself. Install adds the small part that connects it to Glade."),
};
export const NoDownload: Story = {
  name: "No download for this computer",
  args: { agents: { claude: "noDownload" } },
  parameters: say("Rare. There is nothing to press, as Glade can't help here."),
};

// ---- Signing in
export const SignedOut: Story = { name: "Not signed in", args: { agents: { codex: "signedOut" } } };
export const HowToSignIn: Story = {
  name: "More than one way to sign in",
  args: { agents: { codex: "signedOut" }, methods: ["browser", "terminal", "api-key"], press: ["Sign in"] },
  parameters: say("With only one way, it starts right away."),
};
export const InBrowser: Story = {
  name: "Signing in in the browser",
  args: { agents: { codex: "signedOut" }, signIn: "waits", press: ["Sign in"] },
};
export const InTerminal: Story = {
  name: "Signing in in a terminal",
  args: { agents: { codex: "signedOut" }, methods: ["terminal"], signIn: "waits", press: ["Sign in"] },
  parameters: say("Glade can't see when a terminal is done. Coming back to the window or pressing Done looks again."),
};
export const WithApiKey: Story = {
  name: "You choose the API key",
  args: { agents: { codex: "signedOut" }, methods: ["browser", "api-key"], press: ["Sign in", "API key"] },
};
export const SignInFailed: Story = {
  name: "Signing in failed",
  args: { agents: { codex: "signedOut" }, signIn: "fails", press: ["Sign in"] },
};

// ---- Connected
export const Connected: Story = {
  name: "Everything connected",
  args: {},
  parameters: say("No buttons: models are picked in the chat. Antigravity keeps Sign in, as it can't tell whether it is signed in."),
};
export const OtherAccounts: Story = {
  name: "Without an email",
  args: { agents: { codex: "apiKey", claude: "byGlade", opencode: "noEmail" } },
  parameters: say("Codex with an API key, which is no one's account. Claude Code installed by Glade."),
};
export const LookFailed: Story = {
  name: "Looking again failed",
  args: { look: "fails" },
  parameters: say("The last known agents stay."),
};
export const FirstLookFailed: Story = { name: "The first look failed", args: { first: true, look: "fails" } };

// ---- The saved chats
export const Chats: Story = { name: "The whole page", args: { whole: true } };
export const ClearChats: Story = { name: "You press Clear all", args: { whole: true, press: ["Clear all"] } };
export const Cleared: Story = { name: "All chats deleted", args: { whole: true, press: ["Clear all", "Delete all chats"] } };
