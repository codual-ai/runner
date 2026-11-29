import { z } from "zod";

/** One element on screen, as the user's agent reads it. Frames are in points: x, y, width, height. */
export interface ScreenElement {
  role: string;
  label?: string;
  id?: string;
  value?: string;
  frame: readonly [number, number, number, number];
  children: readonly ScreenElement[];
}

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

/** The screen without unnamed wrappers, scroll bars and zero-size elements, so it reads short. */
export function compactScreen(root: HelperElement): ScreenElement[] {
  const role = ROLES[root.type] ?? "element";
  const [x, y, width, height] = root.frame;
  if (HIDDEN.has(role) || width === 0 || height === 0) return [];
  const children = root.children.flatMap(compactScreen);
  const value = root.value ?? "";
  if (WRAPPERS.has(role) && root.label === "" && root.identifier === "" && value === "") return children;
  return [
    {
      role,
      ...(root.label === "" ? {} : { label: root.label }),
      ...(root.identifier === "" ? {} : { id: root.identifier }),
      ...(value === "" ? {} : { value }),
      frame: [Math.round(x), Math.round(y), Math.round(width), Math.round(height)],
      children,
    },
  ];
}

/** One line per element, indented by depth: `button "Skip" #skip at 322,65 61x35`. */
export function formatScreen(elements: readonly ScreenElement[], depth = 0): string {
  return elements
    .flatMap((element) => [describeElement(element, depth), formatScreen(element.children, depth + 1)])
    .filter((line) => line !== "")
    .join("\n");
}

function describeElement(element: ScreenElement, depth: number): string {
  const [x, y, width, height] = element.frame;
  const parts = [element.role, quoted(element.label), element.id && `#${element.id}`, quoted(element.value)];
  const name = parts.filter((part) => part !== undefined && part !== "").join(" ");
  return `${"  ".repeat(depth)}${name} at ${x},${y} ${width}x${height}`;
}

const quoted = (text: string | undefined) => (text === undefined ? undefined : JSON.stringify(text));

/** A point on screen, in points from the top left. */
export interface Point {
  x: number;
  y: number;
}

/**
 * The one element whose id, label or name is `target`; refuses none or several. A match inside another, such as a
 * button's own text, counts as that one.
 */
export function findElement(elements: readonly ScreenElement[], target: string): ScreenElement {
  const isMatch = (element: ScreenElement) =>
    element.id === target || element.label === target || elementName(element) === target;
  const outermost = (list: readonly ScreenElement[]): ScreenElement[] =>
    list.flatMap((element) => (isMatch(element) ? [element] : outermost(element.children)));
  const matches = outermost(elements);
  const [only, ...others] = matches;
  if (only === undefined) throw new Error(`Nothing on screen has the id or label "${target}".`);
  if (others.length > 0)
    throw new Error(`${matches.length} elements have the id or label "${target}"; tap by position.`);
  return only;
}

/**
 * How a person would name the element: its label, else its id. A control whose label joins its texts ("Join a
 * table, Already have a code?") is named by its first text alone.
 */
export function elementName(element: ScreenElement): string {
  const label = element.label ?? element.id ?? element.role;
  const firstText = allElements(element.children).find((child) => child.role === "text")?.label;
  return firstText !== undefined && label.startsWith(`${firstText}, `) ? firstText : label;
}

export function centerOf(element: ScreenElement): Point {
  const [x, y, width, height] = element.frame;
  return { x: x + width / 2, y: y + height / 2 };
}

/** Every element on screen, each before its children. */
export const allElements = (elements: readonly ScreenElement[]): ScreenElement[] =>
  elements.flatMap((element) => [element, ...allElements(element.children)]);
