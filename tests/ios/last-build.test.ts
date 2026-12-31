import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { build } from "../../src/ios/build.js";
import type { IosApp } from "../../src/ios/find-app.js";
import type { OpenStep } from "../../src/open-steps.js";
import { type FakeReply, fakeTools, tempFolder } from "../helpers/fake-tools.js";

/** An app folder, a runner cache, and a built app where the build settings say it is. */
async function setUp() {
  const folder = await tempFolder();
  const products = await tempFolder();
  const appPath = path.join(products, "Habits.app");
  await mkdir(appPath);
  await writeFile(path.join(appPath, "Habits"), "code");
  const app: IosApp = {
    folder,
    container: { kind: "project", path: path.join(folder, "Habits.xcodeproj") },
    scheme: "Habits",
  };
  const owner = { cacheDir: await tempFolder(), secretVariables: [] };
  const settings: FakeReply = {
    call: ["xcodebuild", "-showBuildSettings"],
    stdout: JSON.stringify([
      {
        buildSettings: {
          WRAPPER_EXTENSION: "app",
          TARGET_BUILD_DIR: products,
          FULL_PRODUCT_NAME: "Habits.app",
          PRODUCT_BUNDLE_IDENTIFIER: "ai.habits",
        },
      },
    ]),
  };
  return { app, owner, appPath, settings };
}

/** How long a build takes in the test: long enough to tell two at once from one after the other. */
const BUILD_MS = 600;

const builds = (calls: string[][]) => calls.filter((call) => call[1] === "build").length;

describe("building code that was built before", () => {
  it("uses the last build's app again for the same code, without building or reading settings", async () => {
    const { app, owner, appPath, settings } = await setUp();
    const calls = await fakeTools([settings]);
    const first = await build(app, owner, undefined, { sourceStamp: "code-1" });
    const second = await build(app, owner, undefined, { sourceStamp: "code-1" });
    expect(second).toEqual(first);
    expect(second.appPath).toBe(appPath);
    expect((await calls()).length).toBe(2);
  });

  it("builds again for other code, another scheme, or without a stamp", async () => {
    const { app, owner, settings } = await setUp();
    const calls = await fakeTools([settings]);
    await build(app, owner, undefined, { sourceStamp: "code-1" });
    await build(app, owner, undefined, { sourceStamp: "code-2" });
    await build({ ...app, scheme: "Habits Beta" }, owner, undefined, { sourceStamp: "code-2" });
    await build(app, owner);
    await build(app, owner);
    expect(builds(await calls())).toBe(5);
  });

  it("builds again when the app changed since, such as another build of other code in the same folder", async () => {
    const { app, owner, appPath, settings } = await setUp();
    const calls = await fakeTools([settings]);
    await build(app, owner, undefined, { sourceStamp: "code-1" });
    await writeFile(path.join(appPath, "Habits"), "other code");
    await build(app, owner, undefined, { sourceStamp: "code-1" });
    expect(builds(await calls())).toBe(2);
  });

  it("builds one at a time in a folder, so one build's record never describes another's app", async () => {
    const { app, owner, settings } = await setUp();
    await fakeTools([{ call: ["xcodebuild", "build"], hangMs: BUILD_MS }, settings]);
    const started = Date.now();
    await Promise.all([
      build(app, owner, undefined, { sourceStamp: "code-1" }),
      build(app, owner, undefined, { sourceStamp: "code-2" }),
    ]);
    expect(Date.now() - started).toBeGreaterThanOrEqual(2 * BUILD_MS);
  });

  it("never reuses a build that failed, even of the code built before it", async () => {
    const { app, owner, settings } = await setUp();
    await fakeTools([settings]);
    await build(app, owner, undefined, { sourceStamp: "code-1" });
    await fakeTools([
      { call: ["xcodebuild", "build"], exitCode: 65, stderr: "error: build failed" },
      settings,
    ]);
    await expect(build(app, owner, undefined, { sourceStamp: "code-2" })).rejects.toThrow(/build failed/);
    const calls = await fakeTools([settings]);
    await build(app, owner, undefined, { sourceStamp: "code-1" });
    expect(builds(await calls())).toBe(1);
  });

  it("reports compiling for each build it starts, and not for a build it reuses", async () => {
    const { app, owner, settings } = await setUp();
    await fakeTools([settings]);
    const steps: OpenStep[] = [];
    const onStep = (step: OpenStep) => steps.push(step);
    await build(app, owner, undefined, { sourceStamp: "code-1", onStep });
    await build(app, owner, undefined, { sourceStamp: "code-1", onStep });
    expect(steps).toEqual(["compile"]);
    await build(app, owner, undefined, { sourceStamp: "code-2", onStep });
    expect(steps).toEqual(["compile", "compile"]);
  });
});
