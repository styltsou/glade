import path from "node:path";
import type { StorybookConfig } from "@storybook/react-vite";

const tauriMock = path.resolve(process.cwd(), ".storybook/mocks/tauri.ts");

const tauriModules = [
  "@tauri-apps/api/core",
  "@tauri-apps/api/event",
  "@tauri-apps/api/path",
  "@tauri-apps/api/webview",
  "@tauri-apps/api/window",
  "@tauri-apps/plugin-clipboard-manager",
  "@tauri-apps/plugin-dialog",
  "@tauri-apps/plugin-opener",
  "@tauri-apps/plugin-process",
  "@tauri-apps/plugin-updater",
];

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

    // Storybook leaves out what vite.config.ts ignores, and builds have more files than can be watched.
    config.server = { ...config.server, watch: { ignored: ["**/src-tauri/**", "**/.claude/**"] } };

    // The browser has no Tauri runtime. Point every Tauri module at one small
    // mock so editor stories can load the real components without throwing.
    const existing = config.resolve?.alias;
    const existingAliases = Array.isArray(existing)
      ? existing
      : existing && typeof existing === "object"
        ? Object.entries(existing).map(([find, replacement]) => ({ find, replacement: String(replacement) }))
        : [];
    const tauriAliases = tauriModules.map((id) => ({ find: id, replacement: tauriMock }));
    config.resolve = {
      ...config.resolve,
      alias: [...tauriAliases, ...existingAliases],
    };
    return config;
  },
};

export default config;
