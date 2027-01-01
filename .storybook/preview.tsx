import "../src/index.css";
import type { Decorator, Preview } from "@storybook/react-vite";
import { withThemeByDataAttribute } from "@storybook/addon-themes";
import { KindIconPaints } from "@/components/KindIcon";
import { effectiveMode, themes, type ThemeId, type ThemeMode } from "@/themes";

const themeByLabel = new Map(themes.map((theme) => [theme.label, theme.id]));
const themeOptions = Object.fromEntries(themes.map((theme) => [theme.label, theme.id]));

/**
 * Glade's tokens read `data-theme` and `data-mode` from the root element. The
 * theme addon sets `data-theme` from the toolbar; this decorator sets the mode
 * and paints the rich icons with the selected theme.
 */
const withThemeMode: Decorator = (Story, context) => {
  const label = typeof context.globals.theme === "string" ? context.globals.theme : themes[0].label;
  const theme: ThemeId = themeByLabel.get(label) ?? "glade";
  const mode: ThemeMode = context.globals.mode === "light" ? "light" : "dark";

  if (typeof document !== "undefined") {
    const root = document.documentElement;
    root.setAttribute("data-theme", theme);
    root.setAttribute("data-mode", effectiveMode(theme, mode));
    root.dataset.look = "rich";
  }

  return (
    <>
      <KindIconPaints />
      <Story />
    </>
  );
};

const preview: Preview = {
  decorators: [
    withThemeMode,
    withThemeByDataAttribute({
      themes: themeOptions,
      defaultTheme: themes[0].label,
      attributeName: "data-theme",
    }),
  ],
  globalTypes: {
    mode: {
      name: "Mode",
      description: "Light or dark appearance for every story",
      toolbar: {
        title: "Mode",
        icon: "mirror",
        items: [
          { value: "light", title: "Light", icon: "sun" },
          { value: "dark", title: "Dark", icon: "moon" },
        ],
        dynamicTitle: true,
      },
    },
  },
  initialGlobals: {
    mode: "dark",
  },
  parameters: {
    backgrounds: { disabled: true },
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    options: {
      storySort: {
        order: ["Pages", ["Themes", "Icons", "Editor blocks"], "Design System", ["Buttons"], "Editor"],
      },
    },
  },
};

export default preview;
