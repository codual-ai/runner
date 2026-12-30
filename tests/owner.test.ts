import { homedir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { ownerFor, slotsFor } from "../src/owner.js";

const runnerCaches = () => path.join(homedir(), "Library", "Caches", "codual-runner");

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

  it("keeps every name and file the first slot had before there were slots", () => {
    expect(ownerFor("Desktop", undefined)).toEqual({
      name: "Desktop",
      simulatorName: "Codual Desktop iPhone",
      model: "iPhone 16",
      cacheDir: path.join(homedir(), "Library", "Caches", "codual-desktop"),
      secretVariables: [],
      lockFile: path.join(runnerCaches(), "locks", "desktop.lock"),
      simulatorRecord: path.join(runnerCaches(), "simulators", "desktop.json"),
      slot: 1,
      slotDir: path.join(homedir(), "Library", "Caches", "codual-desktop"),
      quietWaitMs: 2_000,
    });
    const pro = ownerFor("Desktop", "/cache", [], "iPhone 17 Pro");
    expect(pro.simulatorName).toBe("Codual Desktop iPhone 17 Pro");
    expect(pro.lockFile).toBe(path.join(runnerCaches(), "locks", "desktop.lock"));
    expect(pro.simulatorRecord).toBe(path.join(runnerCaches(), "simulators", "desktop-iphone-17-pro.json"));
    expect(pro.slotDir).toBe("/cache");
    expect(slotsFor("Desktop", "/cache", [], "iPhone 17 Pro")).toEqual([pro]);
  });

  it("gives each later slot its own device, lock, record and folder, sharing the tool's builds", () => {
    const owner = ownerFor("Desktop", "/cache", [], "iPhone 17 Pro", 2);
    expect(owner.simulatorName).toBe("Codual Desktop iPhone 17 Pro · 2");
    expect(owner.lockFile).toBe(path.join(runnerCaches(), "locks", "desktop.slot-2.lock"));
    expect(owner.simulatorRecord).toBe(
      path.join(runnerCaches(), "simulators", "desktop-iphone-17-pro.slot-2.json"),
    );
    expect(owner.cacheDir).toBe("/cache");
    expect(owner.slotDir).toBe(path.join("/cache", "slots", "desktop.slot-2"));
    expect(ownerFor("Desktop", "/cache", [], "iPhone 16", 3).simulatorName).toBe("Codual Desktop iPhone · 3");
  });

  it("lists the slots in the order they are taken", () => {
    const slots = slotsFor("Desktop", "/cache", [], undefined, 3);
    expect(slots.map((owner) => owner.slot)).toEqual([1, 2, 3]);
    expect(slots.map((owner) => owner.simulatorName)).toEqual([
      "Codual Desktop iPhone",
      "Codual Desktop iPhone · 2",
      "Codual Desktop iPhone · 3",
    ]);
  });

  it("never gives a later slot the record of a model named like it, nor another tool's folder", () => {
    const slot2 = ownerFor("Test", "/cache", [], "iPhone 17 Pro", 2);
    const lookalike = ownerFor("Test", "/cache", [], "iPhone 17 Pro slot 2");
    expect(slot2.simulatorRecord).not.toBe(lookalike.simulatorRecord);
    expect(slot2.slotDir).not.toBe(ownerFor("Other", "/cache", [], undefined, 2).slotDir);
  });

  it("takes only a whole number of milliseconds from 500 to 60000 as the quiet wait", () => {
    expect(ownerFor("Desktop", "/cache", [], undefined, 1, 500).quietWaitMs).toBe(500);
    expect(ownerFor("Desktop", "/cache", [], undefined, 1, 60_000).quietWaitMs).toBe(60_000);
    expect(() => ownerFor("Desktop", "/cache", [], undefined, 1, 499)).toThrow(
      "A runner's quiet wait is a whole number of milliseconds from 500 to 60000, not 499.",
    );
    expect(() => ownerFor("Desktop", "/cache", [], undefined, 1, 500.5)).toThrow();
    expect(() => ownerFor("Desktop", "/cache", [], undefined, 1, 60_001)).toThrow();
    expect(() => ownerFor("Desktop", "/cache", [], undefined, 1, Number.NaN)).toThrow();
  });

  it("takes only whole slot numbers from 1 to 16", () => {
    expect(() => ownerFor("Desktop", "/cache", [], undefined, 0)).toThrow(
      "A runner's slot is a whole number from 1 to 16, not 0.",
    );
    expect(() => ownerFor("Desktop", "/cache", [], undefined, 1.5)).toThrow();
    expect(() => slotsFor("Desktop", "/cache", [], undefined, 17)).toThrow(
      "A runner's number of slots is a whole number from 1 to 16, not 17.",
    );
  });
});
