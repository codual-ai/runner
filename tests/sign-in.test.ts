import { describe, expect, it } from "vitest";
import type { ScreenElement } from "../src/screen.js";
import { checkTyping, hasPasswordField, isPasswordField } from "../src/sign-in.js";

const element = (role: string, label: string, children: ScreenElement[] = []): ScreenElement => ({
  role,
  label,
  frame: [0, 0, 100, 40],
  children,
});
const email = element("textField", "Email");
const password: ScreenElement = { ...element("secureTextField", "Code"), isPassword: true };
const signIn = [element("other", "", [email, password])];
const search = [element("other", "", [element("searchField", "Search")])];

describe("password fields", () => {
  it("are known by their flag or legacy role, whatever their label says", () => {
    expect(isPasswordField(password)).toBe(true);
    expect(isPasswordField(element("textField", "Password"))).toBe(false);
    expect(isPasswordField({ ...element("editText", "PIN"), isPassword: true })).toBe(true);
    expect(isPasswordField(element("secureTextField", "Code"))).toBe(true);
  });

  it("still refuse typing into a saved field that has only the legacy role", () => {
    const saved = element("secureTextField", "Code");
    expect(checkTyping("hunter2", [element("other", "", [email, saved])])).toBe("password-field");
  });

  it("are found anywhere on the screen", () => {
    expect(hasPasswordField(signIn)).toBe(true);
    expect(hasPasswordField(search)).toBe(false);
  });
});

describe("checkTyping", () => {
  it("allows any field-sized text on a screen without a password field", () => {
    expect(checkTyping("a@b.c", search)).toBeUndefined();
    expect(checkTyping("a@b.c\n", search)).toBeUndefined();
  });

  it("refuses text after a return or tab, which could reach the next field", () => {
    for (const text of ["a@b.c\nabc", "a@b.c\tabc", "a@b.c\r\n"]) {
      expect(checkTyping(text, search)).toBe("field-hop");
    }
  });

  it("refuses typing beside a password field unless it goes into a plain text field", () => {
    expect(checkTyping("a@b.c", signIn)).toBe("password-field");
    expect(checkTyping("a@b.c", signIn, { into: password })).toBe("password-field");
    expect(checkTyping("a@b.c", signIn, { into: element("button", "Next") })).toBe("password-field");
    expect(checkTyping("a@b.c", signIn, { into: email })).toBeUndefined();
  });

  it("refuses a field that isn't on the screen now, such as one from an earlier screen", () => {
    const passwordOnly = [element("other", "", [password])];
    expect(checkTyping("a@b.c", passwordOnly, { into: email })).toBe("password-field");
    expect(checkTyping("a@b.c", search, { into: email })).toBe("password-field");
    expect(checkTyping("a@b.c", signIn, { into: { ...email } })).toBe("password-field");
  });

  it("refuses even a final return or tab beside a password field", () => {
    expect(checkTyping("a@b.c\n", signIn, { into: email })).toBe("field-hop");
    expect(checkTyping("a@b.c\t", signIn, { into: email })).toBe("field-hop");
  });
});
