import { cp, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { install } from "../../src/ios/simctl.js";
import { fakeTools, tempFolder } from "../helpers/fake-tools.js";

async function builtApp(text = "code"): Promise<string> {
  const app = path.join(await tempFolder(), "Habits.app");
  await mkdir(app);
  await writeFile(path.join(app, "Habits"), text);
  return app;
}

/** `simctl get_app_container` answering with `folder`, or failing as for an app that isn't installed. */
const containerReply = (folder: string | undefined) => ({
  call: ["xcrun", "simctl", "get_app_container", "MINE", "ai.habits", "app"],
  ...(folder === undefined ? { exitCode: 2, stderr: "No such app" } : { stdout: `${folder}\n` }),
});

const installs = (calls: string[][]) => calls.filter((call) => call[2] === "install");

describe("installing on the runner's simulator", () => {
  it("skips the install when the simulator already has the very same app", async () => {
    const appPath = await builtApp();
    const installed = path.join(await tempFolder(), "Habits.app");
    await cp(appPath, installed, { recursive: true });
    const calls = await fakeTools([containerReply(installed)]);
    await install("MINE", { appPath, appId: "ai.habits" });
    expect(installs(await calls())).toEqual([]);
  });

  it("installs an app that changed since, or isn't installed", async () => {
    const appPath = await builtApp();
    const older = await builtApp("old!");
    for (const folder of [older, undefined]) {
      const calls = await fakeTools([containerReply(folder)]);
      await install("MINE", { appPath, appId: "ai.habits" });
      expect(installs(await calls())).toEqual([["xcrun", "simctl", "install", "MINE", appPath]]);
    }
  });

  it("installs without looking when it isn't told the app's id", async () => {
    const appPath = await builtApp();
    const calls = await fakeTools([]);
    await install("MINE", { appPath });
    expect(await calls()).toEqual([["xcrun", "simctl", "install", "MINE", appPath]]);
  });

  it("says when an install starts, and never for one it skips", async () => {
    const appPath = await builtApp();
    const installed = path.join(await tempFolder(), "Habits.app");
    await cp(appPath, installed, { recursive: true });
    let starts = 0;
    const onInstalling = () => {
      starts += 1;
    };
    await fakeTools([containerReply(installed)]);
    await install("MINE", { appPath, appId: "ai.habits" }, undefined, onInstalling);
    expect(starts).toBe(0);
    await fakeTools([containerReply(undefined)]);
    await install("MINE", { appPath, appId: "ai.habits" }, undefined, onInstalling);
    expect(starts).toBe(1);
  });
});
