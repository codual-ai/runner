import { mkdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRunner, type Runner } from "../src/create-runner.js";
import { lockSimulator } from "../src/lock.js";
import { ownerFor } from "../src/owner.js";
import { devicesReply, type FakeReply, fakeTools, TEST_SIMULATOR, tempFolder } from "./helpers/fake-tools.js";

// The UI-test helper needs Xcode and a simulator; here it stands still.
vi.mock("../src/ios/xcuitest-driver.js", () => ({
  prepareXcuitestDriver: async () => ({ start: async () => ({ stop: async () => undefined }) }),
}));

// The lock lives under the home folder, whatever the cache; a temporary home keeps tests off the real one.
beforeEach(async () => {
  vi.stubEnv("HOME", await tempFolder());
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const SETTINGS = {
  buildSettings: {
    WRAPPER_EXTENSION: "app",
    SUPPORTED_PLATFORMS: "iphoneos iphonesimulator",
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

describe("openApp", () => {
  it("refuses a folder with no app before claiming or creating the simulator", async () => {
    const { cache, runner } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    await expect(runner.openApp(await tempFolder())).rejects.toThrow(/no app in this folder/);
    expect(await calls()).toEqual([]);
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

  it("keeps the secret variables from the app's scheme check and build, and passes on every other one", async () => {
    vi.stubEnv("DUMMY_SECRET", "secret-value");
    vi.stubEnv("DUMMY_PLAIN", "plain-value");
    const { folder, cache } = await setUp();
    const calls = await fakeTools(APP_REPLIES);
    const runner = createRunner({ name: "Test", cacheDir: cache, secretVariables: ["DUMMY_SECRET"] });
    await (await runner.openApp(folder)).close();
    const variables = (await calls())
      .filter(([tool, action]) => tool === "xcodebuild" && action !== "-list")
      .map((call) => call.filter((part) => part.startsWith("DUMMY_")));
    // The scheme's check, the build, and its settings.
    expect(variables).toEqual(Array(3).fill(["DUMMY_PLAIN=plain-value"]));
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
});
