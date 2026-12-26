import { afterEach, describe, expect, it, vi } from "vitest";
import { iosPlatform } from "../src/ios/platform.js";
import { lockSimulator } from "../src/lock.js";
import { openDevice } from "../src/open-device.js";
import { devicesReply, fakeTools, TEST_SIMULATOR, testOwner } from "./helpers/fake-tools.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

const DEVICES = devicesReply(TEST_SIMULATOR);

describe("the runner's simulator", () => {
  it("frees the simulator when it can't be found or made", async () => {
    const owner = await testOwner();
    await fakeTools([
      { call: ["xcrun", "simctl", "list"], stderr: "CoreSimulator is broken\n", exitCode: 1 },
    ]);
    await expect(openDevice([owner], iosPlatform)).rejects.toThrow("CoreSimulator is broken");
    await (await lockSimulator(owner.lockFile, owner.name))();
  });

  it("releases once, so a second release can't free the next run's hold", async () => {
    const owner = await testOwner();
    await fakeTools([DEVICES]);
    const simulator = await openDevice([owner], iosPlatform);
    await simulator.release();
    const next = await openDevice([owner], iosPlatform);
    await simulator.release();
    await expect(openDevice([owner], iosPlatform)).rejects.toThrow(
      "Another Test run is using the simulator.",
    );
    await next.release();
  });

  it("keeps the secret variables from the app's build", async () => {
    vi.stubEnv("DUMMY_SECRET", "secret-value");
    vi.stubEnv("DUMMY_PLAIN", "plain-value");
    const owner = { ...(await testOwner()), secretVariables: ["DUMMY_SECRET"] };
    const calls = await fakeTools([
      DEVICES,
      { call: ["xcodebuild", "build"], stderr: "error: no Swift\n", exitCode: 65 },
    ]);
    const simulator = await openDevice([owner], iosPlatform);
    const container = { kind: "project", path: "/habits/Habits.xcodeproj" } as const;
    await expect(simulator.build({ folder: "/habits", container, scheme: "Habits" })).rejects.toThrow(
      "no Swift",
    );
    await simulator.release();
    const [build] = (await calls()).filter(([tool]) => tool === "xcodebuild");
    expect(build).toContain("DUMMY_PLAIN=plain-value");
    expect(build).not.toContain("DUMMY_SECRET=secret-value");
  });

  it("passes on each line the launched app prints, and how it exited", async () => {
    const owner = await testOwner();
    const calls = await fakeTools([
      DEVICES,
      { call: ["xcrun", "simctl", "launch"], stdout: "ai.habits: 4242\nHello\nBye\n", exitCode: 3 },
    ]);
    const simulator = await openDevice([owner], iosPlatform);
    const lines: string[] = [];
    const launched = simulator.launch("ai.habits", (line) => lines.push(line));
    expect(await launched.exited).toEqual({ code: 3, stderr: "" });
    expect(lines).toEqual(["ai.habits: 4242", "Hello", "Bye"]);
    expect(await calls()).toContainEqual([
      "xcrun",
      "simctl",
      "launch",
      "--console-pty",
      "--terminate-running-process",
      "MINE",
      "ai.habits",
    ]);
    await simulator.release();
  });

  it("launches the app with the given arguments and environment, keeping this process's environment as it was", async () => {
    const owner = await testOwner();
    const calls = await fakeTools([DEVICES]);
    const simulator = await openDevice([owner], iosPlatform);
    const ownEnvironment = { ...process.env };
    const environment = { DYLD_INSERT_LIBRARIES: "/tmp/Library Folder/capture.dylib" };
    await simulator.launch("ai.habits", () => {}, { arguments: ["-demo"], environment }).exited;
    await simulator.release();
    const launched = (await calls()).find((call) => call[2] === "launch");
    expect(launched?.slice(-2)).toEqual([
      "-demo",
      "SIMCTL_CHILD_DYLD_INSERT_LIBRARIES=/tmp/Library Folder/capture.dylib",
    ]);
    expect(process.env).toEqual(ownEnvironment);
  });

  it("adds nothing to the app's environment when none is given", async () => {
    const owner = await testOwner();
    const calls = await fakeTools([DEVICES]);
    const simulator = await openDevice([owner], iosPlatform);
    await simulator.launch("ai.habits", () => {}).exited;
    await simulator.release();
    const launched = (await calls()).find((call) => call[2] === "launch");
    const inherited = Object.entries(process.env)
      .filter(([name]) => name.startsWith("SIMCTL_CHILD_"))
      .map(([name, value]) => `${name}=${value}`);
    expect(launched?.filter((part) => part.startsWith("SIMCTL_CHILD_"))).toEqual(inherited);
  });
});

describe("sending the app to the background", () => {
  it("opens Settings over it on the runner's own simulator", async () => {
    const owner = await testOwner();
    const calls = await fakeTools([DEVICES]);
    const simulator = await openDevice([owner], iosPlatform);
    await simulator.sendToBackground();
    await simulator.release();
    expect(await calls()).toContainEqual(["xcrun", "simctl", "launch", "MINE", "com.apple.Preferences"]);
  });

  it("says so in plain words when it can't", async () => {
    const owner = await testOwner();
    await fakeTools([
      DEVICES,
      { call: ["xcrun", "simctl", "launch"], stderr: "Unable to launch\n", exitCode: 4 },
    ]);
    const simulator = await openDevice([owner], iosPlatform);
    await expect(simulator.sendToBackground()).rejects.toThrow(
      /^Couldn't send the app to the background\. .*Unable to launch/s,
    );
    await simulator.release();
  });
});
