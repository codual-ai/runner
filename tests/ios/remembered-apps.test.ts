import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { xcodeBuilder } from "../../src/ios/xcode-builder.js";
import { fakeTools, SCHEME_REPLIES, tempFolder } from "../helpers/fake-tools.js";

async function appFolder(): Promise<string> {
  const folder = await tempFolder();
  await mkdir(path.join(folder, "Habits.xcodeproj"));
  await writeFile(path.join(folder, "Habits.xcodeproj", "project.pbxproj"), "targets");
  return folder;
}

/** The build settings xcodebuild gives after building the app. */
const BUILT_SETTINGS = {
  buildSettings: {
    WRAPPER_EXTENSION: "app",
    TARGET_BUILD_DIR: "/products",
    FULL_PRODUCT_NAME: "Habits.app",
    PRODUCT_BUNDLE_IDENTIFIER: "ai.habits",
  },
};

const lists = (calls: string[][]) => calls.filter((call) => call[1] === "-list").length;

describe("finding an app found before", () => {
  it("remembers it while its projects are unchanged, even after a change to the user's own Xcode state", async () => {
    const folder = await appFolder();
    const userState = path.join(folder, "Habits.xcodeproj", "xcuserdata", "UserInterfaceState.xcuserstate");
    await mkdir(path.dirname(userState));
    await writeFile(userState, "open file");
    const calls = await fakeTools(SCHEME_REPLIES);
    const builder = xcodeBuilder({ cacheDir: await tempFolder(), secretVariables: [] });
    const first = await builder.find(folder);
    await writeFile(userState, "another open file");
    expect(await builder.find(folder)).toEqual(first);
    expect(lists(await calls())).toBe(1);
  });

  it("stops when asked, even for an app found before", async () => {
    const folder = await appFolder();
    await fakeTools(SCHEME_REPLIES);
    const builder = xcodeBuilder({ cacheDir: await tempFolder(), secretVariables: [] });
    await builder.find(folder);
    await expect(builder.find(folder, AbortSignal.abort())).rejects.toThrow();
  });

  it("looks again once a project file changes, or a workspace appears", async () => {
    const folder = await appFolder();
    const calls = await fakeTools(SCHEME_REPLIES);
    const builder = xcodeBuilder({ cacheDir: await tempFolder(), secretVariables: [] });
    await builder.find(folder);
    await writeFile(path.join(folder, "Habits.xcodeproj", "project.pbxproj"), "more targets");
    await builder.find(folder);
    await mkdir(path.join(folder, "Habits.xcworkspace"));
    expect((await builder.find(folder)).container.kind).toBe("workspace");
    expect(lists(await calls())).toBe(3);
  });

  it("looks again after a build fails, and for another project folder", async () => {
    const folder = await appFolder();
    const builder = xcodeBuilder({ cacheDir: await tempFolder(), secretVariables: [] });
    const calls = await fakeTools([...SCHEME_REPLIES, { call: ["xcodebuild", "build"], exitCode: 65 }]);
    const app = await builder.find(folder);
    await expect(builder.build(app)).rejects.toThrow();
    await builder.find(folder);
    await builder.find(folder, undefined, { projectFolder: "ios" });
    await builder.find(folder, undefined, { projectFolder: "iosApp" });
    expect(lists(await calls())).toBe(3);
  });

  it("looks again once a project its workspace names changes", async () => {
    const folder = await appFolder();
    await mkdir(path.join(folder, "Habits.xcworkspace"));
    await mkdir(path.join(folder, "Kit"));
    await writeFile(
      path.join(folder, "Habits.xcworkspace", "contents.xcworkspacedata"),
      '<FileRef location = "group:Kit/Kit.xcodeproj"></FileRef>',
    );
    await mkdir(path.join(folder, "Kit", "Kit.xcodeproj"));
    const calls = await fakeTools(SCHEME_REPLIES);
    const builder = xcodeBuilder({ cacheDir: await tempFolder(), secretVariables: [] });
    await builder.find(folder);
    await builder.find(folder);
    await writeFile(path.join(folder, "Kit", "Kit.xcodeproj", "project.pbxproj"), "a new scheme's target");
    await builder.find(folder);
    expect(lists(await calls())).toBe(2);
  });

  it("looks again once its shared packages are gone", async () => {
    const folder = await appFolder();
    const swiftpm = path.join(folder, "Habits.xcodeproj", "project.xcworkspace", "xcshareddata", "swiftpm");
    await mkdir(swiftpm, { recursive: true });
    await writeFile(path.join(swiftpm, "Package.resolved"), "v1");
    await fakeTools(SCHEME_REPLIES);
    const builder = xcodeBuilder({ cacheDir: await tempFolder(), secretVariables: [] });
    const app = await builder.find(folder);
    await rm(app.packagesDir ?? "", { recursive: true });
    await fakeTools([
      { call: ["xcodebuild", "-showBuildSettings"], stdout: JSON.stringify([BUILT_SETTINGS]) },
    ]);
    await builder.build(app);
    const calls = await fakeTools(SCHEME_REPLIES);
    expect((await builder.find(folder)).packagesDir).toBe(app.packagesDir);
    expect(lists(await calls())).toBe(1);
  });
});
