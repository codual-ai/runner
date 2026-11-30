import { mkdir } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { builtApp, derivedDataFor, targetArgs } from "../src/build.js";
import { findApp, pickScheme } from "../src/find-app.js";
import { runTool } from "../src/run-tool.js";
import { fakeTools, tempFolder } from "./helpers/fake-tools.js";

const CACHE = "/caches/codual-test";

async function appFolder(...containers: string[]): Promise<string> {
  const folder = await tempFolder();
  await Promise.all(containers.map((name) => mkdir(path.join(folder, name))));
  return folder;
}

const listReply = (key: "project" | "workspace", schemes: string[]) => ({
  call: ["xcodebuild", "-list"],
  stdout: JSON.stringify({ [key]: { name: "Habits", schemes } }),
});

describe("findApp", () => {
  it("prefers the workspace and picks the scheme named like it", async () => {
    const folder = await appFolder("Habits.xcodeproj", "Habits.xcworkspace");
    const calls = await fakeTools([listReply("workspace", ["Pods-Habits", "Habits"])]);
    expect(await findApp(folder)).toEqual({
      folder,
      container: { kind: "workspace", path: path.join(folder, "Habits.xcworkspace") },
      scheme: "Habits",
    });
    expect(await calls()).toEqual([
      ["xcodebuild", "-list", "-json", "-workspace", path.join(folder, "Habits.xcworkspace")],
    ]);
  });

  it("refuses a folder with no Xcode project, or two", async () => {
    await expect(findApp(await appFolder())).rejects.toThrow(/No .xcodeproj or .xcworkspace/);
    const twoProjects = await appFolder("One.xcodeproj", "Two.xcodeproj");
    await expect(findApp(twoProjects)).rejects.toThrow(/Found One.xcodeproj, Two.xcodeproj/);
  });
});

describe("pickScheme", () => {
  it("takes the only scheme, whatever its name", () => {
    expect(pickScheme(["App"], "Habits")).toBe("App");
  });

  it("refuses to guess between schemes that aren't named like the project", () => {
    expect(() => pickScheme(["Staging", "Production"], "Habits")).toThrow(/Staging, Production/);
    expect(() => pickScheme([], "Habits")).toThrow(/no scheme/);
  });
});

describe("build", () => {
  it("builds for the simulator into the app's own folder in the runner's cache", async () => {
    const folder = await appFolder("Habits.xcodeproj");
    await fakeTools([listReply("project", ["Habits"])]);
    const derivedData = derivedDataFor(CACHE, folder);
    const project = path.join(folder, "Habits.xcodeproj");
    expect(targetArgs(await findApp(folder), derivedData).join(" ")).toBe(
      `-project ${project} -scheme Habits -configuration Debug -destination generic/platform=iOS Simulator -derivedDataPath ${derivedData}`,
    );
    expect(path.dirname(derivedData)).toBe(path.join(CACHE, "builds"));
  });

  it("reuses one build folder per app folder, even for two apps with the same name", () => {
    expect(derivedDataFor(CACHE, "/work/a/Habits")).toBe(derivedDataFor(CACHE, "/work/a/Habits/"));
    expect(derivedDataFor(CACHE, "/work/a/Habits")).not.toBe(derivedDataFor(CACHE, "/work/b/Habits"));
  });
});

describe("builtApp", () => {
  const settings = (FULL_PRODUCT_NAME: string, WRAPPER_EXTENSION: string) => ({
    buildSettings: {
      FULL_PRODUCT_NAME,
      WRAPPER_EXTENSION,
      TARGET_BUILD_DIR: "/products",
      PRODUCT_BUNDLE_IDENTIFIER: "ai.habits",
    },
  });

  it("takes the app the scheme builds, not its frameworks", () => {
    expect(builtApp([settings("Kit.framework", "framework"), settings("Habits.app", "app")])).toEqual({
      appPath: path.join("/products", "Habits.app"),
      bundleId: "ai.habits",
    });
  });

  it("refuses a scheme that builds two apps", () => {
    expect(() => builtApp([settings("Habits.app", "app"), settings("Admin.app", "app")])).toThrow(
      /Habits.app, Admin.app/,
    );
  });
});

describe("runTool", () => {
  it("names the tool and keeps its error lines when it fails", async () => {
    await fakeTools([
      {
        call: ["xcodebuild", "build"],
        stdout: "Compiling Habits\nHabits.swift:3:5: error: cannot find 'Row' in scope\n",
        stderr: "** BUILD FAILED **\n",
        exitCode: 65,
      },
    ]);
    await expect(runTool("xcodebuild", ["build", "-quiet"], 10_000)).rejects.toThrow(
      "xcodebuild build -quiet failed:\nHabits.swift:3:5: error: cannot find 'Row' in scope",
    );
  });

  it("says when a tool timed out", async () => {
    await fakeTools([{ call: ["xcrun", "simctl"], hangMs: 5_000 }]);
    await expect(runTool("xcrun", ["simctl", "bootstatus"], 200)).rejects.toThrow(
      "xcrun simctl bootstatus timed out after 0.2 s.",
    );
  });
});
