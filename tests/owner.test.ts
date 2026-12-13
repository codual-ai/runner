import { describe, expect, it } from "vitest";
import { ownerFor } from "../src/owner.js";

describe("ownerFor", () => {
  it("keeps the simulator an iPhone 16 runner always had", () => {
    const owner = ownerFor("Desktop", "/cache");
    expect(owner.simulatorName).toBe("Codual Desktop iPhone");
    expect(owner.lockFile).toMatch(/locks\/desktop\.lock$/);
  });

  it("gives each other model its own simulator, sharing the tool's lock and build cache", () => {
    const iPhone16 = ownerFor("Desktop", undefined);
    const owner = ownerFor("Desktop", undefined, [], "iPhone 17 Pro Max");
    expect(owner.simulatorName).toBe("Codual Desktop iPhone 17 Pro Max");
    expect(owner.simulatorRecord).toMatch(/simulators\/desktop-iphone-17-pro-max\.json$/);
    expect(owner.lockFile).toBe(iPhone16.lockFile);
    expect(owner.cacheDir).toBe(iPhone16.cacheDir);
  });

  it("takes only an iPhone model", () => {
    expect(() => ownerFor("Desktop", "/cache", [], "Pixel 9")).toThrow(
      'A runner\'s model is an iPhone, such as "iPhone 17 Pro", not "Pixel 9".',
    );
    expect(() => ownerFor("Desktop", "/cache", [], "iPhone ../x")).toThrow();
    expect(() => ownerFor("Desktop", "/cache", [], "iPhone")).toThrow();
    expect(ownerFor("Desktop", "/cache", [], "iPhone SE (3rd generation)").simulatorRecord).toMatch(
      /desktop-iphone-se-3rd-generation\.json$/,
    );
  });
});
