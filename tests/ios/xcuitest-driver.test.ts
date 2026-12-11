import { readdir } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildHelper, startHelper } from "../../src/ios/xcuitest-driver.js";
import { fakeTools, tempFolder } from "../helpers/fake-tools.js";

afterEach(() => {
  vi.unstubAllEnvs();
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

  it("starts again on a busy simulator, three more times at most, then says why it stopped", async () => {
    const cacheDir = await tempFolder();
    const busy =
      'The request was denied by service delegate (SBMainWorkspace) for reason: Busy ("Application failed preflight checks").';
    const calls = await fakeTools([
      { call: ["xcodebuild", "test-without-building"], stderr: busy, exitCode: 65 },
    ]);
    const helper = await startHelper({
      cacheDir,
      testPlan: "plan",
      udid: "MINE",
      bundleId: "ai.habits",
      busyWaitMs: 10,
    });
    await expect(helper.describeScreen()).rejects.toThrow("failed preflight checks");
    await helper.stop();
    const starts = (await calls()).filter((call) => call.includes("test-without-building"));
    expect(starts).toHaveLength(4);
  });
});
