import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../src/platform.js";
import { runnerOn } from "../src/runner.js";
import { type FakeApp, fakePlatform } from "./helpers/fake-platform.js";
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
  it("opens apps at once each on its own device, and reuses a freed slot", async () => {
    const { runner } = await slotRunner(2);
    const [first, second] = await Promise.all([runner.openApp("/habits"), runner.openApp("/habits-copy")]);
    const opened = [first, second].map((app) => [app.slot, app.deviceName, app.deviceId]).sort();
    expect(opened).toEqual([
      [1, "Codual Test iPhone", "FAKE"],
      [2, "Codual Test iPhone · 2", "FAKE-2"],
    ]);
    await expect(runner.openDevice()).rejects.toThrow("All 2 Test devices are in use.");
    const slot1 = first.slot === 1 ? first : second;
    await slot1.close();
    const next = await runner.openDevice();
    expect([next.slot, next.deviceName, next.id]).toEqual([1, "Codual Test iPhone", "FAKE"]);
    await Promise.all([next.release(), first.close(), second.close()]);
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
    await mkdir(path.join(cacheDir, "slots", "test.slot-2", "helper"), { recursive: true });
    await expect(runner.removeDevice(2)).rejects.toThrow("Another Test run is using the simulator.");
    expect(calls).not.toContain("removeDevice");
    await second.release();
    await runner.removeDevice(2);
    expect(calls).toContain("removeDevice");
    expect(await readdir(path.join(cacheDir, "slots"))).toEqual([]);
    await first.release();
  });

  it("never removes the first slot's device, nor one it isn't told", async () => {
    const { runner, calls } = await slotRunner(2);
    await expect(runner.removeDevice(1)).rejects.toThrow(
      "Slot 1 is the runner's own device and can't be removed",
    );
    const untold = runner.removeDevice as (slot?: number) => Promise<void>;
    await expect(untold()).rejects.toThrow("Name the slot to remove, from 2, not undefined.");
    expect(calls).not.toContain("removeDevice");
  });

  it("removes nothing once stopped", async () => {
    const { runner, calls, cacheDir } = await slotRunner(2);
    await mkdir(path.join(cacheDir, "slots", "test.slot-2"), { recursive: true });
    await expect(runner.removeDevice(2, AbortSignal.abort())).rejects.toThrow();
    expect(calls).not.toContain("removeDevice");
    expect(await readdir(path.join(cacheDir, "slots"))).toEqual(["test.slot-2"]);
  });

  it("gives every slot's screen driver the runner's quiet wait, whether it opens an app or a device", async () => {
    const { platform } = fakePlatform();
    const quietWaits: number[] = [];
    const watched: Platform<FakeApp> = {
      ...platform,
      prepareDriver: (owner, signal) => {
        quietWaits.push(owner.quietWaitMs);
        return platform.prepareDriver(owner, signal);
      },
    };
    const runner = runnerOn(watched, {
      name: "Test",
      cacheDir: await tempFolder(),
      slots: 2,
      quietWaitMs: 500,
    });
    const app = await runner.openApp("/habits");
    const device = await runner.openDevice();
    await (await device.startDriver("ai.habits")).stop();
    await Promise.all([app.close(), device.release()]);
    expect(quietWaits).toEqual([500, 500]);
  });

  it("refuses a quiet wait outside 500 to 60000 ms when the runner is created", () => {
    const { platform } = fakePlatform();
    expect(() => runnerOn(platform, { name: "Test", quietWaitMs: 0 })).toThrow("from 500 to 60000, not 0.");
  });
});
