import { mkdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { lockSimulator } from "../src/lock.js";
import { openApp } from "../src/running-app.js";
import { SIMULATOR_NAME } from "../src/simulator.js";
import { type FakeReply, fakeTools, tempFolder } from "./helpers/fake-tools.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

const MINE = { udid: "MINE", name: SIMULATOR_NAME, state: "Booted", isAvailable: true };
const SETTINGS = {
  buildSettings: {
    WRAPPER_EXTENSION: "app",
    TARGET_BUILD_DIR: "/products",
    FULL_PRODUCT_NAME: "Habits.app",
    PRODUCT_BUNDLE_IDENTIFIER: "ai.habits",
  },
};

const APP_REPLIES: FakeReply[] = [
  { call: ["xcrun", "simctl", "list", "devices"], stdout: JSON.stringify({ devices: { iOS: [MINE] } }) },
  { call: ["xcodebuild", "-list"], stdout: JSON.stringify({ project: { schemes: ["Habits"] } }) },
  { call: ["xcodebuild", "-showBuildSettings"], stdout: JSON.stringify([SETTINGS]) },
];

/** An app folder, with Constellation's cache in a temporary folder; returns the cache. */
async function setUp(): Promise<{ folder: string; cache: string }> {
  const cache = await tempFolder();
  vi.stubEnv("CONSTELLATION_CACHE_DIR", cache);
  const folder = await tempFolder();
  await mkdir(path.join(folder, "Habits.xcodeproj"));
  return { folder, cache };
}

const shutdowns = (calls: string[][]) => calls.filter((call) => call[2] === "shutdown").length;

describe("openApp", () => {
  it("shuts down and frees the simulator when installing fails, and says why, even if shutting down fails", async () => {
    const { folder, cache } = await setUp();
    const calls = await fakeTools([
      ...APP_REPLIES,
      { call: ["xcrun", "simctl", "install"], stderr: "Invalid bundle: Habits.app\n", exitCode: 1 },
      { call: ["xcrun", "simctl", "shutdown"], stderr: "Unable to shutdown\n", exitCode: 1 },
    ]);
    await expect(openApp(folder)).rejects.toThrow("xcrun simctl install failed:\nInvalid bundle: Habits.app");
    expect(shutdowns(await calls())).toBe(1);
    await (await lockSimulator(cache))();
  });

  it("holds the simulator until closed, and closes once however often it's asked", async () => {
    const { folder, cache } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    const running = await openApp(folder);
    await expect(lockSimulator(cache)).rejects.toThrow(/Another Constellation run/);
    await Promise.all([running.close(), running.close()]);
    expect(shutdowns(await calls())).toBe(1);
    await (await lockSimulator(cache))();
  });
});
