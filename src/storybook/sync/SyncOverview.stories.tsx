import type { Meta, StoryObj } from "@storybook/react-vite";
import { SyncOverview } from "./SyncOverview";

const meta = {
  title: "Sync/All screens",
  component: SyncOverview,
  parameters: { layout: "fullscreen", controls: { disable: true } },
  render: (_, { globals }) => <SyncOverview mode={globals.mode} theme={globals.theme} />,
} satisfies Meta<typeof SyncOverview>;

export default meta;

export const AllScreens: StoryObj<typeof meta> = { name: "All screens" };
