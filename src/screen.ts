/** One element on screen, as the user's agent reads it. Frames are in points: x, y, width, height. */
export interface ScreenElement {
  role: string;
  label?: string;
  id?: string;
  value?: string;
  /** A field whose text is hidden, such as a password; every platform's reader sets it. */
  isPassword?: true;
  frame: readonly [number, number, number, number];
  children: readonly ScreenElement[];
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
 * How a user would name the element: its label, else its id. A control whose label joins its texts ("Join a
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
