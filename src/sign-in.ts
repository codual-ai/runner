import { allElements, type ScreenElement } from "./screen.js";

/** Why text may not be typed: it could land in a password field. */
export type TypingRefusal = "password-field" | "field-hop";

export interface TypingOptions {
  /**
   * The field the text goes into: one of this screen's own elements, or typing is refused. Beside a password field,
   * only a plain text field named here may be typed into, and then without any return or tab.
   */
  into?: ScreenElement;
}

const PASSWORD_ROLE = "secureTextField";
const PLAIN_FIELD_ROLES: ReadonlySet<string> = new Set(["textField", "textView", "searchField"]);
/** Return or tab moves focus to the next field, which may be a password field. */
const FIELD_HOP = /[\n\r\t]/;
const TEXT_AFTER_FIELD_HOP = /[\n\r\t][\s\S]/;

/** A secure text field, known by its element type alone, whatever its label says. */
export const isPasswordField = (element: Pick<ScreenElement, "role">) => element.role === PASSWORD_ROLE;

/** Whether the screen has a password field anywhere, so it asks to sign in. */
export const hasPasswordField = (screen: readonly ScreenElement[]) =>
  allElements(screen).some(isPasswordField);

/** Why `text` may not be typed on `screen`; undefined when it may. Read the screen just before typing. */
export function checkTyping(
  text: string,
  screen: readonly ScreenElement[],
  { into }: TypingOptions = {},
): TypingRefusal | undefined {
  if (TEXT_AFTER_FIELD_HOP.test(text)) return "field-hop";
  const elements = allElements(screen);
  if (into === undefined) return elements.some(isPasswordField) ? "password-field" : undefined;
  // A field from an earlier screen proves nothing about where the text goes now.
  if (!elements.includes(into) || isPasswordField(into)) return "password-field";
  if (!elements.some(isPasswordField)) return undefined;
  if (!PLAIN_FIELD_ROLES.has(into.role)) return "password-field";
  return FIELD_HOP.test(text) ? "field-hop" : undefined;
}
