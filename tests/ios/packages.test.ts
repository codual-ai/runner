import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { targetArgs } from "../../src/ios/build.js";
import { findApp, type IosApp } from "../../src/ios/find-app.js";
import { sharedPackagesFolder, withPackagesIn } from "../../src/ios/packages.js";
import { xcodeBuilder } from "../../src/ios/xcode-builder.js";
import type { OpenStep } from "../../src/open-steps.js";
import { fakeTools, SCHEME_REPLIES, tempFolder } from "../helpers/fake-tools.js";

/** An app folder, new unless given, whose project pins `pins`. */
async function appPinning(pins: string, folder?: string): Promise<string> {
  const app = folder ?? (await tempFolder());
  const swiftpm = path.join(app, "Habits.xcodeproj", "project.xcworkspace", "xcshareddata", "swiftpm");
  await mkdir(swiftpm, { recursive: true });
  await writeFile(path.join(swiftpm, "Package.resolved"), pins);
  return app;
}

/** A checkout that takes a moment, and how many of it ran at once at most. */
function countingCheckOuts() {
  let running = 0;
  let most = 0;
  const checkOut = async () => {
    running += 1;
    most = Math.max(most, running);
    await delay(50);
    running -= 1;
  };
  return { checkOut, mostAtOnce: () => most };
}

/** The arguments `builder` builds `app` with; the build settings read after it fail to name an app here. */
async function buildArgsOf(builder: ReturnType<typeof xcodeBuilder>, app: IosApp): Promise<string[]> {
  const calls = await fakeTools(SCHEME_REPLIES);
  await expect(builder.build(app)).rejects.toThrow();
  const args = (await calls()).find((call) => call[1] === "build");
  expect(args).toBeDefined();
  return args ?? [];
}

const container = (folder: string) => ({
  kind: "project" as const,
  path: path.join(folder, "Habits.xcodeproj"),
});

describe("a shared packages folder", () => {
  it("is one folder for apps pinning the same versions, another for other versions, and none for no pins", async () => {
    const packages = await tempFolder();
    const [first, second, other] = await Promise.all([appPinning("v1"), appPinning("v1"), appPinning("v2")]);
    const folderOf = (folder: string) => sharedPackagesFolder(packages, container(folder));
    expect(await folderOf(first)).toBe(await folderOf(second));
    expect(await folderOf(first)).not.toBe(await folderOf(other));
    expect(path.dirname((await folderOf(first)) ?? "")).toBe(packages);
    expect(await folderOf(await tempFolder())).toBeUndefined();
    expect(await folderOf(await appPinning(""))).toBeUndefined();
  });

  it("is passed to listing, checking and building, which may only use the pinned versions", async () => {
    const folder = await appPinning("v1");
    const calls = await fakeTools(SCHEME_REPLIES);
    const app = await findApp(folder, undefined, {}, process.env, await tempFolder());
    const shared = [
      "-clonedSourcePackagesDirPath",
      app.packagesDir,
      "-onlyUsePackageVersionsFromResolvedFile",
    ];
    for (const args of [...(await calls()), targetArgs(app, "/builds/Habits")])
      expect(args.slice(-3)).toEqual(shared);
  });

  it("isn't used when the packages don't match the pins, which then stay in the build folder", async () => {
    const folder = await appPinning("v1");
    const calls = await fakeTools([
      {
        call: [
          "xcodebuild",
          "-list",
          "-json",
          "-project",
          path.join(folder, "Habits.xcodeproj"),
          "-clonedSourcePackagesDirPath",
        ],
        exitCode: 74,
      },
      ...SCHEME_REPLIES,
    ]);
    const app = await findApp(folder, undefined, {}, process.env, await tempFolder());
    expect(app.packagesDir).toBeUndefined();
    expect((await calls()).filter((call) => call[1] === "-list")).toHaveLength(2);
  });

  it("isn't built with when the pins changed after the app was found", async () => {
    const folder = await appPinning("v1");
    await fakeTools(SCHEME_REPLIES);
    const builder = xcodeBuilder({ cacheDir: await tempFolder(), secretVariables: [] });
    const app = await builder.find(folder);
    await appPinning("v2", folder);
    expect(await buildArgsOf(builder, app)).not.toContain("-clonedSourcePackagesDirPath");
  });

  it("isn't built with when it's gone after the app was found", async () => {
    const folder = await appPinning("v1");
    await fakeTools(SCHEME_REPLIES);
    const builder = xcodeBuilder({ cacheDir: await tempFolder(), secretVariables: [] });
    const app = await builder.find(folder);
    await rm(app.packagesDir ?? "", { recursive: true });
    expect(await buildArgsOf(builder, app)).not.toContain("-clonedSourcePackagesDirPath");
  });

  it("is filled by one checkout at a time until filled, then by any number at once", async () => {
    const folder = path.join(await tempFolder(), "v1");
    const { checkOut, mostAtOnce } = countingCheckOuts();
    await Promise.all([withPackagesIn(folder, checkOut), withPackagesIn(folder, checkOut)]);
    expect(mostAtOnce()).toBe(1);
    await Promise.all([withPackagesIn(folder, checkOut), withPackagesIn(folder, checkOut)]);
    expect(mostAtOnce()).toBe(2);
  });

  it("isn't taken as filled after a checkout that failed", async () => {
    const folder = path.join(await tempFolder(), "v1");
    await expect(withPackagesIn(folder, () => Promise.reject(new Error("offline")))).rejects.toThrow(
      "offline",
    );
    const { checkOut, mostAtOnce } = countingCheckOuts();
    await Promise.all([withPackagesIn(folder, checkOut), withPackagesIn(folder, checkOut)]);
    expect(mostAtOnce()).toBe(1);
  });

  it("reports checking out only while it isn't filled, once for checkouts that waited their turn", async () => {
    const folder = path.join(await tempFolder(), "v1");
    const { checkOut } = countingCheckOuts();
    let reports = 0;
    const onCheckingOut = () => {
      reports += 1;
    };
    await Promise.all([
      withPackagesIn(folder, checkOut, undefined, onCheckingOut),
      withPackagesIn(folder, checkOut, undefined, onCheckingOut),
    ]);
    expect(reports).toBe(1);
    await withPackagesIn(folder, checkOut, undefined, onCheckingOut);
    expect(reports).toBe(1);
  });

  it("is reported as getting packages when finding an app checks them out, and not when they're there", async () => {
    const folder = await appPinning("v1");
    await fakeTools(SCHEME_REPLIES);
    const packagesRoot = await tempFolder();
    const steps: OpenStep[] = [];
    const onStep = (step: OpenStep) => steps.push(step);
    await findApp(folder, undefined, { onStep }, process.env, packagesRoot);
    await findApp(folder, undefined, { onStep }, process.env, packagesRoot);
    expect(steps).toEqual(["packages"]);
  });
});
