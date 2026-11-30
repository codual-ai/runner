import { readdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildHelper } from "../src/helper.js";
import { lockSimulator } from "../src/lock.js";
import { openSimulator } from "../src/open-simulator.js";
import type { Owner } from "../src/owner.js";
import { devicesReply, fakeTools, TEST_SIMULATOR, tempFolder } from "./helpers/fake-tools.js";

const DEVICES = devicesReply(TEST_SIMULATOR);

async function testOwner(): Promise<Owner> {
  const cacheDir = await tempFolder();
  return {
    name: "Test",
    simulatorName: TEST_SIMULATOR.name,
    cacheDir,
    lockFile: path.join(cacheDir, "run.lock"),
  };
}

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
});
