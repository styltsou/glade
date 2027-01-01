/**
 * Stands in for the desktop side, for pages that show the app's components in a browser. To be
 * called before any of the app is loaded. Not done with Tauri's own mocks: a library the app
 * doesn't use would have the dev server reload the app when such a page is first opened.
 */
export function standInForDesktop(answer: (command: string, args: any) => unknown, convertFileSrc = (path: string) => path) {
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      invoke: async (command: string, args: any) => command === "plugin:event|listen" ? 0 : answer(command, args),
      convertFileSrc,
      transformCallback: () => 0,
      unregisterCallback: () => {},
      metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  });
}
