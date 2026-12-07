import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runnerOn } from "../src/runner.js";
import { fakePlatform } from "./helpers/fake-platform.js";
import { tempFolder } from "./helpers/fake-tools.js";

// The lock lives under the home folder; a temporary home keeps tests off the real one.
beforeEach(async () => {
  vi.stubEnv("HOME", await tempFolder());
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the old names", () => {
  it("reach the same device, driver and ids as the new ones", async () => {
    const runner = runnerOn(fakePlatform().platform, { name: "Test" });
    expect(runner.simulatorName).toBe(runner.deviceName);
    expect(await runner.findApp("/habits")).toEqual({ folder: "/habits" });
    const simulator = await runner.openSimulator();
    expect(simulator.udid).toBe(simulator.id);
    expect(simulator.startHelper).toBe(simulator.startDriver);
    const builtBefore04 = { appPath: "/products/Habits.app", bundleId: "ai.habits" };
    await simulator.install(builtBefore04);
    await simulator.release();
    const running = await runner.openApp("/habits");
    expect(running.bundleId).toBe(running.appId);
    await running.close();
  });
});
