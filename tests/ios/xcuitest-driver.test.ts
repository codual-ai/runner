import { execFile } from "node:child_process";
import { readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it, vi } from "vitest";
import { iosPlatform } from "../../src/ios/platform.js";
import { buildHelper, startHelper } from "../../src/ios/xcuitest-driver.js";
import { ownerFor } from "../../src/owner.js";
import type { ScreenDriver } from "../../src/screen-driver.js";
import { fakeTools, tempFolder } from "../helpers/fake-tools.js";
import { sleepForAnHour } from "../helpers/sleep.js";

const helperOptions = (cacheDir: string) => ({
  cacheDir,
  testPlan: "plan",
  udid: "MINE",
  bundleId: "ai.habits",
  quietWaitMs: 2_000,
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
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

  it("is built in each slot's own folder, so a build never clears a helper another slot runs", async () => {
    const owner = ownerFor("Test", await tempFolder(), [], undefined, 2);
    const calls = await fakeTools([]);
    await expect(iosPlatform.prepareDriver(owner)).rejects.toThrow(); // The fake xcodebuild builds nothing.
    const [build] = await calls();
    expect(build).toContain(path.join(owner.slotDir, "helper"));
  });

  it("is built and run with the few variables it needs and its own settings", async () => {
    vi.stubEnv("DUMMY_SECRET", "secret-value");
    vi.stubEnv("TEST_RUNNER_DUMMY", "secret-value");
    const cacheDir = await tempFolder();
    const calls = await fakeTools([]);
    await expect(buildHelper(cacheDir)).rejects.toThrow();
    const helper = await startHelper({ ...helperOptions(cacheDir), quietWaitMs: 5_000 });
    await expect(helper.describeScreen()).rejects.toThrow("The UI-test helper stopped");
    await helper.stop();
    const variables = (await calls()).map((call) => call.filter((part) => /^[A-Z_]+=/.test(part)));
    expect(variables).toEqual([
      [],
      [
        expect.stringContaining(`TEST_RUNNER_CODUAL_RUNNER_HELPER_DIR=${cacheDir}`),
        "TEST_RUNNER_CODUAL_RUNNER_BUNDLE_ID=ai.habits",
        `TEST_RUNNER_CODUAL_RUNNER_PARENT_PID=${process.pid}`,
        "TEST_RUNNER_CODUAL_RUNNER_QUIET_WAIT_MS=5000",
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
    const helper = await startHelper({ ...helperOptions(cacheDir), busyWaitMs: 10 });
    await expect(helper.describeScreen()).rejects.toThrow("failed preflight checks");
    await helper.stop();
    const starts = (await calls()).filter((call) => call.includes("test-without-building"));
    expect(starts).toHaveLength(4);
  });

  it("lets the first action take longer by both waits for the app to go quiet", async () => {
    await withHungHelper(5_000, async (helper) => {
      await expect(timedOut(() => helper.tap(1, 1))).resolves.toContain("didn't answer within 190 s");
    });
  });

  it("lets each later action, but not a read, take longer by both waits for the app to go quiet", async () => {
    await withHungHelper(5_000, async (helper, folder) => {
      const first = helper.tap(1, 1);
      await vi.waitFor(async () => expect(await readdir(folder)).toContain("request.json"), 5_000);
      await writeFile(path.join(folder, "response.tmp"), JSON.stringify({ id: 1 }));
      await rename(path.join(folder, "response.tmp"), path.join(folder, "response.json"));
      await first;
      await expect(timedOut(() => helper.tap(1, 1))).resolves.toContain("didn't answer within 70 s");
      await expect(timedOut(() => helper.describeScreen())).resolves.toContain("didn't answer within 60 s");
    });
  });

  it("is killed when its folder is gone, as it can't be asked to stop", async () => {
    const cacheDir = await tempFolder();
    const calls = await fakeTools([{ call: ["xcodebuild"], hangMs: 60_000 }]);
    const helper = await startHelper(helperOptions(cacheDir));
    await vi.waitFor(async () => expect(await calls()).toHaveLength(1), 5_000);
    for (const session of await readdir(cacheDir))
      await rm(path.join(cacheDir, session), { recursive: true, force: true });
    await helper.stop();
    // pgrep exits with 1 when no process has the folder in its command.
    const search = () => promisify(execFile)("pgrep", ["-f", cacheDir]);
    await vi.waitFor(() => expect(search()).rejects.toMatchObject({ code: 1 }), 5_000);
  });

  it("keeps waiting for an answer after the computer sleeps", async () => {
    await withHungHelper(2_000, async (helper, folder) => {
      const answer = helper.describeScreen();
      answer.catch(() => undefined);
      await vi.waitFor(async () => expect(await readdir(folder)).toContain("request.json"), 5_000);
      // Long enough for the wait to have started before the computer sleeps, and for its timer to tick after.
      await new Promise((resolve) => setTimeout(resolve, 100));
      sleepForAnHour();
      await new Promise((resolve) => setTimeout(resolve, 600));
      // Written whole and moved into place, as the helper does.
      await writeFile(path.join(folder, "response.tmp"), JSON.stringify({ id: 1, error: "It woke up." }));
      await rename(path.join(folder, "response.tmp"), path.join(folder, "response.json"));
      await expect(answer).rejects.toThrow("couldn't describe: It woke up.");
    });
  });
});

/** A helper whose xcodebuild never answers, waiting `quietWaitMs`, removed once `use` is done. */
async function withHungHelper(
  quietWaitMs: number,
  use: (helper: ScreenDriver, folder: string) => Promise<void>,
): Promise<void> {
  const cacheDir = await tempFolder();
  await fakeTools([{ call: ["xcodebuild"], hangMs: 60_000 }]);
  const helper = await startHelper({ ...helperOptions(cacheDir), quietWaitMs });
  const [session] = await readdir(cacheDir);
  const folder = path.join(cacheDir, session!);
  try {
    await use(helper, folder);
  } finally {
    // Without its folder the hung stand-in is killed rather than waited on.
    await rm(folder, { recursive: true, force: true });
    await helper.stop();
  }
}

/**
 * Why `send`'s request failed once the clock is moved past any time limit. Only the limit's clock is faked; the wait
 * still reads the folder on real timers.
 */
async function timedOut(send: () => Promise<unknown>): Promise<string> {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "performance"] });
  try {
    const failure = send().then(
      () => "answered",
      (error: Error) => error.message,
    );
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    vi.advanceTimersByTime(10 * 60_000);
    return await failure;
  } finally {
    vi.useRealTimers();
  }
}
