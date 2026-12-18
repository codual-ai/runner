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

/** Roles a person taps to do something, rather than read. */
const TAPPABLE_ROLES: ReadonlySet<string> = new Set([
  "button",
  "cell",
  "link",
  "searchField",
  "secureTextField",
  "segmentedControl",
  "switch",
  "textField",
  "textView",
  "toggle",
]);

/**
 * The one element whose id, label or name is `target`. A match inside another, such as a button's own text, counts
 * as that one. Of several, it takes the only one a person can tap, such as a button beside a heading of the same
 * name; text inside a cell or button, or a group holding one, counts as tappable. Refuses none, or several it can't
 * choose between.
 */
export function findElement(elements: readonly ScreenElement[], target: string): ScreenElement {
  const isMatch = (element: ScreenElement) =>
    element.id === target || element.label === target || elementName(element) === target;
  const matchesIn = (list: readonly ScreenElement[], isInsideTappable: boolean): Match[] =>
    list.flatMap((element) => {
      const isTappable = isInsideTappable || TAPPABLE_ROLES.has(element.role);
      if (!isMatch(element)) return matchesIn(element.children, isTappable);
      const holdsTappable = allElements(element.children).some((child) => TAPPABLE_ROLES.has(child.role));
      return [{ element, isTappable: isTappable || holdsTappable }];
    });
  const matches = matchesIn(elements, false);
  if (matches.length === 0) throw new Error(`Nothing on screen has the id or label "${target}".`);
  const candidates = matches.length === 1 ? matches : matches.filter((match) => match.isTappable);
  const [only, ...others] = candidates;
  if (only === undefined || others.length > 0)
    throw new Error(`${matches.length} elements have the id or label "${target}"; tap by position.`);
  return only.element;
}

/** An element matching a name, and whether a person can tap it, something around it or something in it. */
interface Match {
  element: ScreenElement;
  isTappable: boolean;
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
