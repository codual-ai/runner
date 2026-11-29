import { describe, expect, it } from "vitest";
import {
  centerOf,
  compactScreen,
  elementName,
  findElement,
  formatScreen,
  type ScreenElement,
} from "../src/screen.js";

type Node = Parameters<typeof compactScreen>[0];
const node = (type: number, label: string, frame: Node["frame"], children: Node[] = []): Node => ({
  type,
  label,
  identifier: "",
  frame,
  children,
});

const SKIP = { ...node(9, "Skip", [322.4, 65, 60.6, 35.3]), identifier: "skip" };
const SCREEN = node(
  2,
  "Habits",
  [0, 0, 393, 852],
  [
    node(1, "", [0, 0, 393, 852], [SKIP, node(48, "Today", [22, 126, 280, 40])]),
    node(47, "Vertical scroll bar, 1 page", [380, 0, 3, 852]),
    node(1, "0 pages", [0, 0, 0, 0]),
  ],
);

describe("the screen", () => {
  it("leaves out unnamed wrappers, scroll bars and zero-size elements, with frames in whole points", () => {
    expect(formatScreen(compactScreen(SCREEN))).toBe(
      [
        'application "Habits" at 0,0 393x852',
        '  button "Skip" #skip at 322,65 61x35',
        '  text "Today" at 22,126 280x40',
      ].join("\n"),
    );
  });

  it("finds the center of the one element with an id or label", () => {
    expect(centerOf(findElement(compactScreen(SCREEN), "skip"))).toEqual({ x: 352.5, y: 82.5 });
    expect(centerOf(findElement(compactScreen(SCREEN), "Today"))).toEqual({ x: 162, y: 146 });
  });

  it("refuses to tap an element that isn't there or isn't the only one", () => {
    const twice = node(2, "", [0, 0, 393, 852], [SKIP, SKIP]);
    expect(() => findElement(compactScreen(SCREEN), "Done")).toThrow(/Nothing on screen/);
    expect(() => findElement(compactScreen(twice), "Skip")).toThrow(/2 elements/);
  });

  it("finds an element by its name too, and takes a button rather than its own text", () => {
    const text = (label: string): ScreenElement => ({
      role: "text",
      label,
      frame: [0, 0, 1, 1],
      children: [],
    });
    const join: ScreenElement = {
      role: "button",
      label: "Join a table, Type a code.",
      id: "join",
      frame: [0, 0, 1, 1],
      children: [text("Join a table"), text("Type a code.")],
    };
    for (const target of ["join", "Join a table, Type a code.", "Join a table"]) {
      expect(findElement([join], target)).toBe(join);
    }
  });

  it("names a control whose label joins its texts by its first text", () => {
    const button = (label: string, first: string): ScreenElement => ({
      role: "button",
      label,
      frame: [0, 0, 1, 1],
      children: [{ role: "text", label: first, frame: [0, 0, 1, 1], children: [] }],
    });
    expect(elementName(button("Join a table, Type a code.", "Join a table"))).toBe("Join a table");
    expect(elementName(button("Save, then exit", "Save it"))).toBe("Save, then exit");
  });
});
