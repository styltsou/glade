import { codeFolding } from "@codemirror/language";
import { highlightSpecialChars } from "@codemirror/view";

/** What CodeMirror gives a native tooltip, drawn without one: `ContentTip` shows `data-title`. */
export const withoutNativeTips = [
  codeFolding({
    placeholderDOM(_view, onclick) {
      const element = document.createElement("span");
      element.textContent = "…";
      element.className = "cm-foldPlaceholder";
      element.setAttribute("aria-label", "folded code");
      element.onclick = onclick;
      return element;
    },
  }),
  highlightSpecialChars({
    render(_code, description, placeholder) {
      const element = document.createElement("span");
      element.textContent = placeholder;
      element.className = "cm-specialChar";
      element.setAttribute("aria-label", description ?? "");
      element.dataset.title = description ?? "";
      return element;
    },
  }),
];
