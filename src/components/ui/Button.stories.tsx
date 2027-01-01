import type { Meta, StoryObj } from "@storybook/react-vite";
import { Download, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";

const VARIANTS = [
  "default",
  "secondary",
  "outline",
  "ghost",
  "destructive",
  "destructive-outline",
  "link",
] as const;

const SIZES = [
  "xs",
  "sm",
  "default",
  "lg",
  "icon-xs",
  "icon-sm",
  "icon",
  "icon-lg",
] as const;

const meta = {
  title: "Design System/Buttons",
  component: Button,
  parameters: {
    layout: "centered",
  },
  args: {
    children: "New note",
  },
  argTypes: {
    variant: {
      control: "select",
      options: VARIANTS,
    },
    size: {
      control: "select",
      options: SIZES,
    },
    disabled: {
      control: "boolean",
    },
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {};

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="w-32 shrink-0 font-mono text-[11px] text-muted-foreground">{label}</span>
      {children}
    </div>
  );
}

export const Variants: Story = {
  render: () => (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-background p-6 text-foreground">
      {VARIANTS.map((variant) => (
        <Row key={variant} label={variant}>
          <Button variant={variant}>Button</Button>
          <Button variant={variant} disabled>Disabled</Button>
        </Row>
      ))}
    </div>
  ),
};

export const Sizes: Story = {
  render: () => (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-background p-6 text-foreground">
      {SIZES.map((size) => (
        <Row key={size} label={size}>
          {size.startsWith("icon") ? (
            <Button size={size} aria-label={`Add (${size})`}>
              <Plus />
            </Button>
          ) : (
            <Button size={size}>Button</Button>
          )}
        </Row>
      ))}
    </div>
  ),
};

export const WithIcons: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-background p-6 text-foreground">
      <Button><Plus /> New note</Button>
      <Button variant="secondary"><Download /> Import</Button>
      <Button variant="outline"><Download /> Export</Button>
      <Button variant="destructive"><Trash2 /> Delete</Button>
      <Button variant="destructive-outline"><Trash2 /> Delete file</Button>
      <Button variant="ghost" size="icon" aria-label="Add"><Plus /></Button>
      <Button variant="outline" size="icon-sm" aria-label="Download"><Download /></Button>
    </div>
  ),
};

export const Disabled: Story = {
  args: {
    disabled: true,
  },
};
