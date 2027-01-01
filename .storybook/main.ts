import type { StorybookConfig } from "@storybook/react-vite";

const config: StorybookConfig = {
  stories: ["../src/**/*.stories.@(js|jsx|mjs|ts|tsx)"],
  addons: ["@storybook/addon-a11y", "@storybook/addon-themes"],
  framework: {
    name: "@storybook/react-vite",
    options: {},
  },
  viteFinal(config) {
    // Storybook builds its own iframe entry; the desktop app's single-page input
    // would replace it.
    if (config.build?.rollupOptions) {
      delete config.build.rollupOptions.input;
    }
    return config;
  },
};

export default config;
