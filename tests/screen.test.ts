import { describe, expect, it } from "vitest";
import { elementName, findElement, type ScreenElement } from "../src/screen.js";

describe("the screen", () => {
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

  it("takes the only tappable one of several matches, and refuses when that leaves none or several", () => {
    const element = (role: string): ScreenElement => ({
      role,
      label: "Search",
      frame: [0, 0, 1, 1],
      children: [],
    });
    const button = element("button");
    expect(findElement([element("text"), button], "Search")).toBe(button);
    expect(() => findElement([element("text"), element("text")], "Search")).toThrow(/2 elements/);
    expect(() => findElement([button, element("cell")], "Search")).toThrow(/2 elements/);
    const cell: ScreenElement = { role: "cell", frame: [0, 0, 1, 1], children: [element("text")] };
    expect(() => findElement([cell, button], "Search")).toThrow(/2 elements/);
    const group: ScreenElement = { role: "group", label: "Search", frame: [0, 0, 1, 1], children: [button] };
    expect(() => findElement([group, element("button")], "Search")).toThrow(/2 elements/);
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
