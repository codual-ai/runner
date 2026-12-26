import { chmod, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRunner, findApp as packageFindApp } from "../../src/create-runner.js";
import { builtApp, derivedDataFor, targetArgs } from "../../src/ios/build.js";
import { findApp } from "../../src/ios/find-app.js";
import { pickScheme } from "../../src/ios/pick-scheme.js";
import { runTool } from "../../src/run-tool.js";
import { fakeTools, tempFolder } from "../helpers/fake-tools.js";

const CACHE = "/caches/codual-test";

async function appFolder(...containers: string[]): Promise<string> {
  const folder = await tempFolder();
  await Promise.all(containers.map((name) => mkdir(path.join(folder, name), { recursive: true })));
  return folder;
}

const listReply = (key: "project" | "workspace", schemes: string[]) => ({
  call: ["xcodebuild", "-list"],
  stdout: JSON.stringify({ [key]: { name: "Habits", schemes } }),
});

type Settings = { WRAPPER_EXTENSION: string; SUPPORTED_PLATFORMS: string; TARGETED_DEVICE_FAMILY?: string };
const PHONE_APP: Settings = { WRAPPER_EXTENSION: "app", SUPPORTED_PLATFORMS: "iphoneos iphonesimulator" };
const DESKTOP_APP: Settings = { WRAPPER_EXTENSION: "app", SUPPORTED_PLATFORMS: "macosx" };
const WATCH_APP: Settings = { WRAPPER_EXTENSION: "app", SUPPORTED_PLATFORMS: "watchos watchsimulator" };
const FRAMEWORK: Settings = {
  WRAPPER_EXTENSION: "framework",
  SUPPORTED_PLATFORMS: "iphoneos iphonesimulator",
};
const PHONE_EXTENSION: Settings = {
  WRAPPER_EXTENSION: "appex",
  SUPPORTED_PLATFORMS: "iphoneos iphonesimulator",
};

/** The build settings of the targets a scheme builds, in order; any scheme's when none is named. */
const settingsReply = (scheme: string | undefined, ...targets: Settings[]) => ({
  call: ["xcodebuild", "-showBuildSettings", "-json", ...(scheme === undefined ? [] : ["-scheme", scheme])],
  stdout: JSON.stringify(targets.map((buildSettings) => ({ buildSettings }))),
});
const anyPhoneApp = settingsReply(undefined, PHONE_APP);

describe("findApp", () => {
  it("prefers the workspace and picks the scheme named like it", async () => {
    const folder = await appFolder("Habits.xcodeproj", "Habits.xcworkspace");
    const calls = await fakeTools([anyPhoneApp, listReply("workspace", ["Pods-Habits", "Habits"])]);
    expect(await findApp(folder)).toEqual({
      folder,
      container: { kind: "workspace", path: path.join(folder, "Habits.xcworkspace") },
      scheme: "Habits",
    });
    const workspace = path.join(folder, "Habits.xcworkspace");
    expect(await calls()).toEqual([
      ["xcodebuild", "-list", "-json", "-workspace", workspace],
      [
        "xcodebuild",
        "-showBuildSettings",
        "-json",
        "-scheme",
        "Habits",
        "-workspace",
        workspace,
        "-configuration",
        "Debug",
      ],
    ]);
  });

  it("picks the phone app's scheme in a project with a desktop app and a phone app", async () => {
    const folder = await appFolder("Habits.xcodeproj");
    const calls = await fakeTools([
      listReply("project", ["Habits", "Habits Share Extension", "Habits-Phone", "HabitsKit"]),
      settingsReply("Habits", DESKTOP_APP),
      settingsReply("Habits Share Extension", PHONE_EXTENSION, PHONE_APP),
      settingsReply("Habits-Phone", PHONE_APP),
      settingsReply("HabitsKit", FRAMEWORK),
    ]);
    expect((await findApp(folder)).scheme).toBe("Habits-Phone");
    const checked = (await calls()).filter((call) => call[1] === "-showBuildSettings").map((call) => call[4]);
    expect(checked).toEqual(["Habits", "Habits Share Extension", "Habits-Phone", "HabitsKit"]);
  });

  it("passes over a scheme that builds two apps, or an app only for tablets", async () => {
    const tabletApp = { ...PHONE_APP, TARGETED_DEVICE_FAMILY: "2" };
    for (const usual of [[PHONE_APP, PHONE_APP], [tabletApp]]) {
      const folder = await appFolder("Habits.xcodeproj");
      await fakeTools([
        listReply("project", ["Habits", "Habits-Phone"]),
        settingsReply("Habits", ...usual),
        settingsReply("Habits-Phone", { ...PHONE_APP, TARGETED_DEVICE_FAMILY: "1,2" }),
      ]);
      expect((await findApp(folder)).scheme).toBe("Habits-Phone");
    }
  });

  it("counts a scheme that builds its frameworks before its app", async () => {
    const folder = await appFolder("Habits.xcodeproj");
    await fakeTools([
      listReply("project", ["Habits", "HabitsKit"]),
      settingsReply("Habits", FRAMEWORK, PHONE_APP),
    ]);
    expect((await findApp(folder)).scheme).toBe("Habits");
  });

  it("passes over a watch app's scheme", async () => {
    const folder = await appFolder("Habits.xcodeproj");
    await fakeTools([
      listReply("project", ["Habits Watch App", "Habits Phone"]),
      settingsReply("Habits Watch App", WATCH_APP),
      settingsReply("Habits Phone", PHONE_APP),
    ]);
    expect((await findApp(folder)).scheme).toBe("Habits Phone");
  });

  it("says so when no scheme builds an app for the phone simulator", async () => {
    const folder = await appFolder("Habits.xcodeproj");
    await fakeTools([listReply("project", ["Habits"]), settingsReply("Habits", DESKTOP_APP)]);
    await expect(findApp(folder)).rejects.toThrow(
      "Found no scheme that builds an app for the iOS Simulator; checked Habits.",
    );
  });

  it("finds the app in the folder's ios folder, as cross-platform apps keep it, and keeps the folder as the app's", async () => {
    const folder = await appFolder(
      path.join("ios", "Habits.xcodeproj"),
      path.join("ios", "Habits.xcworkspace"),
    );
    await fakeTools([anyPhoneApp, listReply("workspace", ["Habits"])]);
    expect(await findApp(folder)).toEqual({
      folder,
      container: { kind: "workspace", path: path.join(folder, "ios", "Habits.xcworkspace") },
      scheme: "Habits",
    });
  });

  it("looks in the project folder it's given instead, however deep inside the app's folder", async () => {
    for (const projectFolder of ["iosApp", path.join("ios", "App"), "..ios"]) {
      const folder = await appFolder(path.join(projectFolder, "App.xcodeproj"));
      await fakeTools([anyPhoneApp, listReply("project", ["App"])]);
      expect(await findApp(folder, undefined, { projectFolder })).toEqual({
        folder,
        container: { kind: "project", path: path.join(folder, projectFolder, "App.xcodeproj") },
        scheme: "App",
      });
    }
    const elsewhere = await appFolder(path.join("ios", "App.xcodeproj"));
    await expect(findApp(elsewhere, undefined, { projectFolder: "iosApp" })).rejects.toThrow(
      /no app in this folder or its iosApp folder/,
    );
  });

  it("passes the project folder on from the runner and the package's findApp", async () => {
    const folder = await appFolder(path.join("iosApp", "App.xcodeproj"));
    await fakeTools([anyPhoneApp, listReply("project", ["App"])]);
    const options = { projectFolder: "iosApp" };
    const runner = createRunner({ name: "Test" });
    for (const found of [
      await runner.findApp(folder, undefined, options),
      await packageFindApp(folder, undefined, options),
    ])
      expect(found.container.path).toBe(path.join(folder, "iosApp", "App.xcodeproj"));
  });

  it("refuses a project folder outside the app's folder, before looking", async () => {
    const folder = await appFolder();
    for (const projectFolder of ["..", path.join("..", "other"), "/tmp", ".", ""])
      await expect(findApp(folder, undefined, { projectFolder })).rejects.toThrow(
        "The project folder has to be a folder inside the app's folder",
      );
  });

  it("says why it couldn't look in the ios folder, rather than that there's no app", async () => {
    const lockedIos = await appFolder("ios");
    await chmod(path.join(lockedIos, "ios"), 0o000);
    try {
      await expect(findApp(lockedIos)).rejects.toThrow(/EACCES/);
    } finally {
      await chmod(path.join(lockedIos, "ios"), 0o755);
    }
  });

  it("prefers a project in the folder itself to one in its ios folder", async () => {
    const folder = await appFolder("Habits.xcodeproj", "ios", path.join("ios", "Other.xcodeproj"));
    await fakeTools([anyPhoneApp, listReply("project", ["Habits"])]);
    expect((await findApp(folder)).container.path).toBe(path.join(folder, "Habits.xcodeproj"));
  });

  it("says plainly when there's no folder at the path, such as a mistyped one", async () => {
    const missing = path.join(await tempFolder(), "MyAap");
    await expect(findApp(missing)).rejects.toThrow(
      `There's no folder at ${missing}. Check the path to your app.`,
    );
    const file = path.join(await tempFolder(), "MyApp");
    await writeFile(file, "");
    await expect(findApp(file)).rejects.toThrow(`There's no folder at ${file}.`);
  });

  it("refuses a folder with no Xcode project, or two", async () => {
    await expect(findApp(await appFolder())).rejects.toThrow(/no app in this folder or its ios folder/);
    await expect(findApp(await appFolder("ios"))).rejects.toThrow(/no app in this folder or its ios folder/);
    const iosFile = await tempFolder();
    await writeFile(path.join(iosFile, "ios"), "");
    await expect(findApp(iosFile)).rejects.toThrow(/no app in this folder or its ios folder/);
    const twoInIos = await appFolder(path.join("ios", "One.xcodeproj"), path.join("ios", "Two.xcodeproj"));
    await expect(findApp(twoInIos)).rejects.toThrow(/Found One.xcodeproj, Two.xcodeproj/);
    const twoProjects = await appFolder("One.xcodeproj", "Two.xcodeproj");
    await expect(findApp(twoProjects)).rejects.toThrow(/Found One.xcodeproj, Two.xcodeproj/);
  });
});

describe("pickScheme", () => {
  /** A check that answers yes for `phoneSchemes` and records each scheme it's asked about. */
  const fakeCheck = (...phoneSchemes: string[]) => {
    const checked: string[] = [];
    const check = async (scheme: string) => {
      checked.push(scheme);
      return phoneSchemes.includes(scheme);
    };
    return { check, checked };
  };

  it("takes the only scheme, whatever its name, when it builds a phone app", async () => {
    expect(await pickScheme(["App"], "Habits", fakeCheck("App").check)).toBe("App");
    await expect(pickScheme(["App"], "Habits", fakeCheck().check)).rejects.toThrow(/checked App\./);
  });

  it("checks only the scheme named like the project when it builds a phone app", async () => {
    const { check, checked } = fakeCheck("Habits", "Habits Widget");
    expect(await pickScheme(["Pods-Habits", "Habits Widget", "Habits"], "Habits", check)).toBe("Habits");
    expect(checked).toEqual(["Habits"]);
  });

  it("goes on to the schemes named after the project when the one named like it builds a desktop app", async () => {
    const { check, checked } = fakeCheck("Habits-Phone");
    const schemes = ["HabitsKit", "Habits", "Habits Watch App", "Habits-Phone", "Habits-Phone Tests", "Pods"];
    expect(await pickScheme(schemes, "Habits", check)).toBe("Habits-Phone");
    expect(checked).toEqual([
      "Habits",
      "HabitsKit",
      "Habits Watch App",
      "Habits-Phone",
      "Habits-Phone Tests",
    ]);
  });

  it("refuses to guess between two phone apps' schemes named after the project, in either order", async () => {
    for (const schemes of [
      ["Habits", "Habits-Staging", "Habits-Production"],
      ["Habits-Production", "Habits-Staging", "Habits"],
    ])
      await expect(
        pickScheme(schemes, "Habits", fakeCheck("Habits-Staging", "Habits-Production").check),
      ).rejects.toThrow(
        /Couldn't tell which scheme builds the phone app: Habits-(Staging|Production), Habits-(Staging|Production)\./,
      );
  });

  it("refuses to guess between schemes that aren't named like the project", async () => {
    const { check, checked } = fakeCheck("Staging", "Production");
    await expect(pickScheme(["Staging", "Production"], "Habits", check)).rejects.toThrow(
      /Staging, Production/,
    );
    await expect(pickScheme([], "Habits", check)).rejects.toThrow(/no scheme/);
    expect(checked).toEqual([]);
  });

  it("names the schemes it checked when none builds a phone app", async () => {
    await expect(
      pickScheme(["Habits", "Habits Share Extension", "Kit"], "Habits", fakeCheck().check),
    ).rejects.toThrow(
      "Found no scheme that builds an app for the iOS Simulator; checked Habits, Habits Share Extension.",
    );
  });
});

describe("build", () => {
  it("builds for the simulator into the app's own folder in the runner's cache", async () => {
    const folder = await appFolder("Habits.xcodeproj");
    await fakeTools([anyPhoneApp, listReply("project", ["Habits"])]);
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
      appId: "ai.habits",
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

  it("says Xcode's tools are needed, and how to get them, when the tool isn't installed", async () => {
    const emptyPath = { PATH: await tempFolder() };
    await expect(runTool("xcrun", ["simctl", "list"], 10_000, undefined, emptyPath)).rejects.toThrow(
      new Error(
        "xcrun wasn't found. Xcode's command-line tools are needed: install Xcode, then run xcode-select --install.",
      ),
    );
  });

  it.each([
    "xcode-select: note: No developer tools were found, requesting install.\n",
    "xcode-select: error: No developer tools were found and no install could be requested.\n",
    "xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun\n",
  ])("says the same when the Mac's stand-in tool fails with %j", async (stderr) => {
    await fakeTools([{ call: ["xcrun", "simctl"], stderr, exitCode: 1 }]);
    await expect(runTool("xcrun", ["simctl", "list"], 10_000)).rejects.toThrow(
      new Error(
        "xcrun wasn't found. Xcode's command-line tools are needed: install Xcode, then run xcode-select --install.",
      ),
    );
  });

  it.each([
    "xcode-select: error: tool 'xcrun' requires Xcode, but active developer directory '/Library/Developer/CommandLineTools' is a command line tools instance\n",
    'xcrun: error: unable to find utility "simctl", not a developer tool or in PATH\n',
  ])(
    "says to install and select the full Xcode when only the command-line tools are in use: %j",
    async (stderr) => {
      await fakeTools([{ call: ["xcrun", "simctl"], stderr, exitCode: 72 }]);
      await expect(runTool("xcrun", ["simctl", "list"], 10_000)).rejects.toThrow(
        new Error(
          "xcrun needs the full Xcode, not only its command-line tools. Install Xcode, then run sudo xcode-select -s /Applications/Xcode.app.",
        ),
      );
    },
  );

  it("keeps the tool's own words when a build can't find some other utility", async () => {
    const stderr = 'xcrun: error: unable to find utility "nosuchtool", not a developer tool or in PATH\n';
    await fakeTools([{ call: ["xcodebuild", "build"], stderr, exitCode: 65 }]);
    await expect(runTool("xcodebuild", ["build"], 10_000)).rejects.toThrow(
      /xcodebuild build failed:[\s\S]*nosuchtool/,
    );
  });

  it("says when a tool timed out", async () => {
    await fakeTools([{ call: ["xcrun", "simctl"], hangMs: 5_000 }]);
    await expect(runTool("xcrun", ["simctl", "bootstatus"], 200)).rejects.toThrow(
      "xcrun simctl bootstatus timed out after 0.2 s.",
    );
  });
});
