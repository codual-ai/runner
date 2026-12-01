import { afterEach, describe, expect, it, vi } from "vitest";
import { helperEnvironment } from "../src/environment.js";

const BASICS = ["HOME", "USER", "LOGNAME", "PATH", "TMPDIR"];
const LOCALE = ["LANG", "LC_ALL", "LC_CTYPE"];
const ALLOWED = [...BASICS, ...LOCALE, "DEVELOPER_DIR"];

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the UI-test helper's environment", () => {
  it("is the basics, the locale, the Xcode chosen and its own settings, and nothing else", () => {
    for (const name of [...ALLOWED, "UNLISTED_SECRET"]) vi.stubEnv(name, `${name} value`);
    const allowed = Object.fromEntries(ALLOWED.map((name) => [name, `${name} value`]));
    expect(helperEnvironment({ SETTING: "1" })).toEqual({ ...allowed, SETTING: "1" });
  });
});
