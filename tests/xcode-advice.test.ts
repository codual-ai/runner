import { describe, expect, it } from "vitest";
import { adviseOnXcode } from "../src/index.js";

describe("adviseOnXcode", () => {
  it("says what to install when Xcode's tools are missing, and what to select when only the command-line tools are", () => {
    expect(adviseOnXcode("xcrun", "xcrun: error: invalid active developer path")).toBe(
      "xcrun wasn't found. Xcode's command-line tools are needed: install Xcode, then run xcode-select --install.",
    );
    expect(adviseOnXcode("xcrun", 'xcrun: error: unable to find utility "simctl"')).toBe(
      "xcrun needs the full Xcode, not only its command-line tools. Install Xcode, then run sudo xcode-select -s /Applications/Xcode.app.",
    );
  });

  it("has nothing to say about any other failure", () => {
    expect(adviseOnXcode("xcrun", "error: build failed")).toBeUndefined();
  });
});
