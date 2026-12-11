import { z } from "zod";
import type { ScreenElement } from "../screen.js";

/** An element as the UI-test helper sends it: the framework's element type number and raw attributes. */
export const helperElementSchema = z.object({
  type: z.number(),
  label: z.string(),
  identifier: z.string(),
  value: z.string().optional(),
  frame: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  get children() {
    return z.array(helperElementSchema);
  },
});
export type HelperElement = z.infer<typeof helperElementSchema>;

// The UI-test framework's element types; any other type reads as "element".
// biome-ignore format: a lookup table reads best packed.
const ROLES: Readonly<Record<number, string>> = {
  1: "other", 2: "application", 3: "group", 4: "window", 7: "alert", 9: "button", 19: "keyboard",
  21: "navigationBar", 22: "tabBar", 26: "table", 32: "collection", 33: "slider", 37: "segmentedControl",
  38: "picker", 40: "switch", 41: "toggle", 42: "link", 43: "image", 45: "searchField", 46: "scrollView",
  47: "scrollBar", 48: "text", 49: "textField", 50: "secureTextField", 52: "textView", 75: "cell",
};
const WRAPPERS: ReadonlySet<string> = new Set(["other", "group", "window", "application"]);
const HIDDEN: ReadonlySet<string> = new Set(["scrollBar"]);
const PASSWORD_ROLE = "secureTextField";
const UIKIT_SCROLL_BAR_LABEL = /^(?:Vertical|Horizontal) scroll bar, \d+ pages?$/;

/** The screen without unnamed wrappers, scroll bars and zero-size elements, so it reads short. */
export function compactScreen(root: HelperElement): ScreenElement[] {
  const role = ROLES[root.type] ?? "element";
  const [x, y, width, height] = root.frame;
  if (HIDDEN.has(role) || width === 0 || height === 0) return [];
  if (role === "other" && UIKIT_SCROLL_BAR_LABEL.test(root.label)) return [];
  const children = root.children.flatMap(compactScreen);
  const value = root.value ?? "";
  if (WRAPPERS.has(role) && root.label === "" && root.identifier === "" && value === "") return children;
  return [
    {
      role,
      ...(root.label === "" ? {} : { label: root.label }),
      ...(root.identifier === "" ? {} : { id: root.identifier }),
      ...(value === "" ? {} : { value }),
      ...(role === PASSWORD_ROLE ? { isPassword: true } : {}),
      frame: [Math.round(x), Math.round(y), Math.round(width), Math.round(height)],
      children,
    },
  ];
}
