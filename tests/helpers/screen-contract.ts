import { expect } from "vitest";
import { allElements, type ScreenElement } from "../../src/screen.js";

/** What every platform's screen reader must report: the password fields, and only they, carry `isPassword`. */
export function expectPasswordFieldsFlagged(
  screen: readonly ScreenElement[],
  passwordLabels: readonly string[],
) {
  const flagged = allElements(screen).filter((element) => element.isPassword === true);
  expect(flagged.map((element) => element.label)).toEqual(passwordLabels);
}
