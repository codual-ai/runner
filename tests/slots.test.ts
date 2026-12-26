import { mkdir, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runnerOn } from "../src/runner.js";
import { fakePlatform } from "./helpers/fake-platform.js";
import { tempFolder } from "./helpers/fake-tools.js";

// Locks live under the home folder; a temporary home keeps tests off the real one.
beforeEach(async () => {
  vi.stubEnv("HOME", await tempFolder());
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const slotRunner = async (slots?: number) => {
  const { platform, calls } = fakePlatform();
  const cacheDir = await tempFolder();
  return { runner: runnerOn(platform, { name: "Test", cacheDir, slots }), calls, cacheDir };
};

describe("a runner with several slots", () => {
  it("opens each app on the first free slot, and reuses a freed one", async () => {
    const { runner } = await slotRunner(2);
    const first = await runner.openApp("/habits");
    const second = await runner.openApp("/habits-copy");
    expect([first.slot, first.deviceName]).toEqual([1, "Codual Test iPhone"]);
    expect([second.slot, second.deviceName]).toEqual([2, "Codual Test iPhone · 2"]);
    await expect(runner.openDevice()).rejects.toThrow("All 2 Test devices are in use.");
    await first.close();
    const next = await runner.openDevice();
    expect([next.slot, next.deviceName]).toEqual([1, "Codual Test iPhone"]);
    await Promise.all([next.release(), second.close()]);
  });

  it("keeps one slot, and the busy message it always had, when none is chosen", async () => {
    const { runner } = await slotRunner();
    expect(runner.deviceName).toBe("Codual Test iPhone");
    const device = await runner.openDevice();
    expect(device.slot).toBe(1);
    await expect(runner.openApp("/habits")).rejects.toThrow("Another Test run is using the simulator.");
    await device.release();
  });

  it("refuses to remove a held device, and removes it and its folder once freed", async () => {
    const { runner, calls, cacheDir } = await slotRunner(2);
    const [first, second] = [await runner.openDevice(), await runner.openDevice()];
    await mkdir(path.join(cacheDir, "slots", "2", "helper"), { recursive: true });
    await expect(runner.removeDevice(2)).rejects.toThrow("Another Test run is using the simulator.");
    expect(calls).not.toContain("removeDevice");
    await second.release();
    await runner.removeDevice(2);
    expect(calls).toContain("removeDevice");
    expect(await readdir(path.join(cacheDir, "slots"))).toEqual([]);
    await first.release();
  });

  it("keeps the shared cache when removing the first slot's device", async () => {
    const { runner, calls, cacheDir } = await slotRunner(2);
    await writeFile(path.join(cacheDir, "kept"), "");
    await runner.removeDevice(1);
    expect(calls).toContain("removeDevice");
    expect(await readdir(cacheDir)).toContain("kept");
  });
});
