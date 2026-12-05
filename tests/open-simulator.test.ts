import { readdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildHelper, startHelper } from "../src/helper.js";
import { lockSimulator } from "../src/lock.js";
import { openSimulator } from "../src/open-simulator.js";
import { devicesReply, fakeTools, TEST_SIMULATOR, tempFolder, testOwner } from "./helpers/fake-tools.js";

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
    await expect(openSimulator(owner)).rejects.toThrow("CoreSimulator is broken");
    await (await lockSimulator(owner.lockFile, owner.name))();
  });

  it("releases once, so a second release can't free the next run's hold", async () => {
    const owner = await testOwner();
    await fakeTools([DEVICES]);
    const simulator = await openSimulator(owner);
    await simulator.release();
    const next = await openSimulator(owner);
    await simulator.release();
    await expect(openSimulator(owner)).rejects.toThrow("Another Test run is using the simulator.");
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
    const simulator = await openSimulator(owner);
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
    const simulator = await openSimulator(owner);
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
    const simulator = await openSimulator(owner);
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
    const simulator = await openSimulator(owner);
    await simulator.launch("ai.habits", () => {}).exited;
    await simulator.release();
    const launched = (await calls()).find((call) => call[2] === "launch");
    const inherited = Object.entries(process.env)
      .filter(([name]) => name.startsWith("SIMCTL_CHILD_"))
      .map(([name, value]) => `${name}=${value}`);
    expect(launched?.filter((part) => part.startsWith("SIMCTL_CHILD_"))).toEqual(inherited);
  });
});

describe("the UI-test helper", () => {
  it("builds a copy of the project shipped with the package, in the runner's cache", async () => {
    const cacheDir = await tempFolder();
    const calls = await fakeTools([]);
    await expect(buildHelper(cacheDir)).rejects.toThrow(); // The fake xcodebuild builds nothing.
    const project = path.join(cacheDir, "helper-project", "CodualRunnerHelper.xcodeproj");
    expect((await calls())[0]).toContain(project);
    expect(await readdir(project)).toContain("project.pbxproj");
  });

  it("is built and run with the few variables it needs and its own settings", async () => {
    vi.stubEnv("DUMMY_SECRET", "secret-value");
    vi.stubEnv("TEST_RUNNER_DUMMY", "secret-value");
    const cacheDir = await tempFolder();
    const calls = await fakeTools([]);
    await expect(buildHelper(cacheDir)).rejects.toThrow();
    const helper = await startHelper({ cacheDir, testPlan: "plan", udid: "MINE", bundleId: "ai.habits" });
    await expect(helper.describeScreen()).rejects.toThrow("The UI-test helper stopped");
    await helper.stop();
    const variables = (await calls()).map((call) => call.filter((part) => /^[A-Z_]+=/.test(part)));
    expect(variables).toEqual([
      [],
      [
        expect.stringContaining(`TEST_RUNNER_CODUAL_RUNNER_HELPER_DIR=${cacheDir}`),
        "TEST_RUNNER_CODUAL_RUNNER_BUNDLE_ID=ai.habits",
        `TEST_RUNNER_CODUAL_RUNNER_PARENT_PID=${process.pid}`,
      ],
    ]);
  });
});
