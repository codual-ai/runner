import { mkdir } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lockSimulator } from "../src/lock.js";
import { ownerFor } from "../src/owner.js";
import { createRunner, type Runner } from "../src/runner.js";
import { devicesReply, type FakeReply, fakeTools, TEST_SIMULATOR, tempFolder } from "./helpers/fake-tools.js";

// The UI-test helper needs Xcode and a simulator; here it stands still and records whether it was stopped.
const stopHelper = vi.fn(async () => undefined);
const buildHelper = vi.fn(async () => "Helper.xctestrun");
vi.mock("../src/ios/xcuitest-driver.js", () => ({
  prepareXcuitestDriver: async () => {
    await buildHelper();
    return { start: async () => ({ stop: stopHelper }) };
  },
}));

// The lock lives under the home folder, whatever the cache; a temporary home keeps tests off the real one.
beforeEach(async () => {
  vi.stubEnv("HOME", await tempFolder());
});

afterEach(() => {
  vi.unstubAllEnvs();
  stopHelper.mockReset();
});

const SETTINGS = {
  buildSettings: {
    WRAPPER_EXTENSION: "app",
    TARGET_BUILD_DIR: "/products",
    FULL_PRODUCT_NAME: "Habits.app",
    PRODUCT_BUNDLE_IDENTIFIER: "ai.habits",
  },
};

const APP_REPLIES: FakeReply[] = [
  devicesReply(TEST_SIMULATOR),
  { call: ["xcodebuild", "-list"], stdout: JSON.stringify({ project: { schemes: ["Habits"] } }) },
  { call: ["xcodebuild", "-showBuildSettings"], stdout: JSON.stringify([SETTINGS]) },
];

/** An app folder, and a runner whose cache is a temporary folder. */
async function setUp(): Promise<{ folder: string; cache: string; runner: Runner }> {
  const cache = await tempFolder();
  const folder = await tempFolder();
  await mkdir(path.join(folder, "Habits.xcodeproj"));
  return { folder, cache, runner: createRunner({ name: "Test", cacheDir: cache }) };
}

const shutdowns = (calls: string[][]) => calls.filter((call) => call[2] === "shutdown").length;

describe("openApp", () => {
  it("shuts down and frees the simulator when installing fails, and says why, even if shutting down fails", async () => {
    const { folder, cache, runner } = await setUp();
    const calls = await fakeTools([
      ...APP_REPLIES,
      { call: ["xcrun", "simctl", "install"], stderr: "Invalid bundle: Habits.app\n", exitCode: 1 },
      { call: ["xcrun", "simctl", "shutdown"], stderr: "Unable to shutdown\n", exitCode: 1 },
    ]);
    await expect(runner.openApp(folder)).rejects.toThrow(
      "xcrun simctl install failed:\nInvalid bundle: Habits.app",
    );
    expect(shutdowns(await calls())).toBe(1);
    await (await lockSimulator(ownerFor("Test", cache).lockFile, "Test"))();
  });

  it("refuses a folder with no app before claiming or creating the simulator", async () => {
    const { cache, runner } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    await expect(runner.openApp(await tempFolder())).rejects.toThrow(/no app in this folder/);
    expect(await calls()).toEqual([]);
    await (await lockSimulator(ownerFor("Test", cache).lockFile, "Test"))();
  });

  it("holds the simulator until closed, and closes once however often it's asked", async () => {
    const { folder, cache, runner } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    const running = await runner.openApp(folder);
    await expect(lockSimulator(ownerFor("Test", cache).lockFile, "Test")).rejects.toThrow(/Another Test run/);
    await Promise.all([running.close(), running.close()]);
    expect(shutdowns(await calls())).toBe(1);
    await (await lockSimulator(ownerFor("Test", cache).lockFile, "Test"))();
  });

  it("still shuts down and frees the simulator when stopping the helper fails", async () => {
    const { folder, cache, runner } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    stopHelper.mockRejectedValueOnce(new Error("The helper hung."));
    const running = await runner.openApp(folder);
    await expect(running.close()).rejects.toThrow("The helper hung.");
    expect(stopHelper).toHaveBeenCalledOnce();
    expect(shutdowns(await calls())).toBe(1);
    await (await lockSimulator(ownerFor("Test", cache).lockFile, "Test"))();
  });

  it("lets the helper's build finish before freeing the simulator when the app's build fails", async () => {
    const { folder, cache, runner } = await setUp();
    await fakeTools([
      ...APP_REPLIES,
      { call: ["xcodebuild", "build"], stderr: "error: no Swift\n", exitCode: 65 },
    ]);
    let isHelperBuilt = false;
    buildHelper.mockImplementationOnce(async () => {
      await delay(200);
      isHelperBuilt = true;
      return "Helper.xctestrun";
    });
    await expect(runner.openApp(folder)).rejects.toThrow("error: no Swift");
    expect(isHelperBuilt).toBe(true);
    await (await lockSimulator(ownerFor("Test", cache).lockFile, "Test"))();
  });

  it("holds one lock per simulator, whatever the cache folder or the name's case", async () => {
    const { folder, runner } = await setUp();
    await fakeTools(APP_REPLIES);
    const running = await runner.openApp(folder);
    const other = createRunner({ name: "TEST", cacheDir: await tempFolder() });
    await expect(other.openSimulator()).rejects.toThrow(/Another TEST run/);
    await running.close();
  });

  it("keeps the secret variables from the app's build, and passes on every other one", async () => {
    vi.stubEnv("DUMMY_SECRET", "secret-value");
    vi.stubEnv("DUMMY_PLAIN", "plain-value");
    const { folder, cache } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    const runner = createRunner({ name: "Test", cacheDir: cache, secretVariables: ["DUMMY_SECRET"] });
    await (await runner.openApp(folder)).close();
    const variables = (await calls())
      .filter(([tool, action]) => tool === "xcodebuild" && action !== "-list")
      .map((call) => call.filter((part) => part.startsWith("DUMMY_")));
    expect(variables).toEqual([["DUMMY_PLAIN=plain-value"], ["DUMMY_PLAIN=plain-value"]]);
  });

  it("installs over the app already there, then launches it with the given arguments and environment", async () => {
    const { folder, runner } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    const launch = { arguments: ["-skipSignIn", "YES"], environment: { TEST_MODE: "1" } };
    const running = await runner.openApp(folder, { launch });
    await running.close();
    const simctl = (await calls()).filter((call) => call[1] === "simctl").map((call) => call.slice(2));
    expect(simctl.map(([command]) => command)).not.toContain("uninstall");
    const installAt = simctl.findIndex(([command]) => command === "install");
    expect(simctl.slice(installAt + 1).find(([command]) => command === "launch")).toEqual([
      "launch",
      "--terminate-running-process",
      TEST_SIMULATOR.udid,
      "ai.habits",
      "-skipSignIn",
      "YES",
      "SIMCTL_CHILD_TEST_MODE=1",
    ]);
  });

  it("makes the launch options with the given function as the app is launched, once it is installed", async () => {
    const { folder, runner } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    const simctl = async () => (await calls()).filter((call) => call[1] === "simctl").map((call) => call[2]);
    let doneBefore: (string | undefined)[] = [];
    const launch = async () => {
      doneBefore = await simctl();
      return { environment: { FRESH: "1" } };
    };
    await (await runner.openApp(folder, { launch })).close();
    expect(doneBefore).toContain("install");
    expect(doneBefore).not.toContain("launch");
    const launched = (await calls()).find((call) => call[2] === "launch");
    expect(launched).toContain("SIMCTL_CHILD_FRESH=1");
  });
});
