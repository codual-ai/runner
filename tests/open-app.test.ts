import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { lockSimulator } from "../src/lock.js";
import { openDevice } from "../src/open-device.js";
import { openApp } from "../src/running-app.js";
import { fakeInput } from "./helpers/fake-input.js";
import { fakePlatform } from "./helpers/fake-platform.js";
import { testOwner } from "./helpers/fake-tools.js";

const freeLock = async (owner: Awaited<ReturnType<typeof testOwner>>) =>
  (await lockSimulator(owner.lockFile, owner.name))();

describe("opening an app on any platform", () => {
  it("builds and prepares the driver, then boots, installs, launches and starts it", async () => {
    const owner = await testOwner();
    const { platform, calls } = fakePlatform();
    await (await openApp([owner], platform, "/habits")).close();
    expect(calls.slice(0, 2).sort()).toEqual(["build", "prepareDriver"]);
    expect(calls.slice(2)).toEqual(["boot", "install", "launch", "stop", "shutDown"]);
  });

  it("looks for the app in the project folder it's given", async () => {
    const owner = await testOwner();
    const { platform } = fakePlatform();
    const looked: unknown[] = [];
    const finding: typeof platform = {
      ...platform,
      builder: (builderOwner) => ({
        ...platform.builder(builderOwner),
        find: async (folder, _signal, options) => {
          looked.push(options);
          return { folder };
        },
      }),
    };
    await (await openApp([owner], finding, "/habits", { projectFolder: "iosApp" })).close();
    expect(looked).toEqual([{ projectFolder: "iosApp" }]);
  });

  it("passes the code's stamp to building the app", async () => {
    const owner = await testOwner();
    const { platform } = fakePlatform();
    const given: unknown[] = [];
    const recording: typeof platform = {
      ...platform,
      builder: (builderOwner) => ({
        find: async (folder, _signal, options) => {
          given.push(options);
          return { folder };
        },
        build: async (app, signal, options) => {
          given.push(options);
          return platform.builder(builderOwner).build(app, signal, options);
        },
      }),
    };
    const options = { projectFolder: "iosApp", sourceStamp: "code-1" };
    await (await openApp([owner], recording, "/habits", options)).close();
    expect(given).toEqual([{ projectFolder: "iosApp" }, { sourceStamp: "code-1" }]);
  });

  it("takes no launch picture when asked not to", async () => {
    const owner = await testOwner();
    const { platform } = fakePlatform();
    let captures = 0;
    const counting: typeof platform = {
      ...platform,
      ownDevice: async (...args) => ({
        ...(await platform.ownDevice(...args)),
        captureScreen: async () => {
          captures += 1;
          return new Uint8Array([1]);
        },
      }),
    };
    const running = await openApp([owner], counting, "/habits", { captureLaunchScreen: false });
    await running.close();
    expect(running.launchScreenshot).toBeUndefined();
    expect(captures).toBe(0);
    const withPicture = await openApp([owner], counting, "/habits");
    await withPicture.close();
    expect(captures).toBe(1);
  });

  it("says which device the app runs on", async () => {
    const owner = await testOwner();
    const { platform } = fakePlatform();
    const running = await openApp([owner], platform, "/habits");
    await running.close();
    expect(running.deviceId).toBe("FAKE");
  });

  it("holds the device until closed, and closes once however often it's asked", async () => {
    const owner = await testOwner();
    const { platform, calls } = fakePlatform();
    const running = await openApp([owner], platform, "/habits");
    await expect(lockSimulator(owner.lockFile, owner.name)).rejects.toThrow(/Another Test run/);
    await Promise.all([running.close(), running.close()]);
    expect(calls.filter((call) => call === "shutDown")).toHaveLength(1);
    await freeLock(owner);
  });

  it("shuts down and frees the device when installing fails, and says why, even if shutting down fails", async () => {
    const owner = await testOwner();
    const { platform, calls } = fakePlatform({
      install: () => Promise.reject(new Error("Invalid bundle")),
      shutDown: () => Promise.reject(new Error("Unable to shut down")),
    });
    await expect(openApp([owner], platform, "/habits")).rejects.toThrow("Invalid bundle");
    expect(calls).not.toContain("launch");
    expect(calls.filter((call) => call === "shutDown")).toHaveLength(1);
    await freeLock(owner);
  });

  it("still shuts down and frees the device when stopping the driver fails", async () => {
    const owner = await testOwner();
    const { platform, calls } = fakePlatform({ stop: () => Promise.reject(new Error("The helper hung.")) });
    const running = await openApp([owner], platform, "/habits");
    await expect(running.close()).rejects.toThrow("The helper hung.");
    expect(calls).toContain("shutDown");
    await freeLock(owner);
  });

  it("lets the driver's build finish before freeing the device when the app's build fails", async () => {
    const owner = await testOwner();
    let isDriverBuilt = false;
    const { platform } = fakePlatform({
      build: () => Promise.reject(new Error("error: no Swift")),
      prepareDriver: async () => {
        await delay(200);
        isDriverBuilt = true;
      },
    });
    await expect(openApp([owner], platform, "/habits")).rejects.toThrow("error: no Swift");
    expect(isDriverBuilt).toBe(true);
    await freeLock(owner);
  });

  it("makes the launch options with the given function once the app is installed", async () => {
    const owner = await testOwner();
    const { platform, calls, launches } = fakePlatform();
    let doneBefore: string[] = [];
    const fresh = { environment: { FRESH: "1" } };
    const launch = async () => {
      doneBefore = [...calls];
      return fresh;
    };
    await (await openApp([owner], platform, "/habits", { launch })).close();
    expect(doneBefore).toContain("install");
    expect(doneBefore).not.toContain("launch");
    expect(launches).toEqual([fresh]);
  });

  it("restarts the app with fresh launch options, without building or installing again", async () => {
    const owner = await testOwner();
    const { platform, calls, launches } = fakePlatform();
    let count = 0;
    const launch = async () => ({ environment: { LAUNCH: String(++count) } });
    const running = await openApp([owner], platform, "/habits", { launch });
    const before = calls.length;
    await running.restart();
    expect(calls.slice(before)).toEqual(["launch"]);
    expect(launches).toEqual([{ environment: { LAUNCH: "1" } }, { environment: { LAUNCH: "2" } }]);
    await running.close();
  });

  it("waits until the screen stops changing", async () => {
    const owner = await testOwner();
    const { platform } = fakePlatform();
    let frames = [0];
    const shown: number[] = [];
    /** The next frame, keeping the last one on screen once the others are shown. */
    const nextFrame = () => (frames.length > 1 ? frames.shift() : frames[0]) ?? 0;
    const changing: typeof platform = {
      ...platform,
      ownDevice: async (...args) => ({
        ...(await platform.ownDevice(...args)),
        captureScreen: async () => {
          const frame = nextFrame();
          shown.push(frame);
          return new Uint8Array([frame]);
        },
      }),
    };
    const running = await openApp([owner], changing, "/habits");
    frames = [1, 2, 3, 3];
    const before = shown.length;
    await running.waitUntilSettled();
    expect(shown.slice(before)).toEqual([1, 2, 3, 3]);
    await running.close();
  });

  it("refuses to restart or wait once closed, since the device may belong to another run", async () => {
    const owner = await testOwner();
    const { platform, calls } = fakePlatform();
    const running = await openApp([owner], platform, "/habits");
    await running.close();
    const before = calls.length;
    await expect(running.restart()).rejects.toThrow("The app is closed.");
    await expect(running.waitUntilSettled()).rejects.toThrow("The app is closed.");
    expect(calls.slice(before)).toEqual([]);
  });

  it("doesn't launch when closed while making the launch options", async () => {
    const owner = await testOwner();
    const { platform, calls } = fakePlatform();
    let closeNow = async (): Promise<void> => undefined;
    let isOpened = false;
    const launch = async () => {
      if (isOpened) await closeNow();
      return {};
    };
    const running = await openApp([owner], platform, "/habits", { launch });
    isOpened = true;
    closeNow = running.close;
    const before = calls.length;
    await expect(running.restart()).rejects.toThrow("The app is closed.");
    expect(calls.slice(before)).not.toContain("launch");
  });

  it("starts the input the first time a gesture needs it, once, and stops it on close", async () => {
    const owner = await testOwner();
    const { platform, calls } = fakePlatform();
    const running = await openApp([owner], platform, "/habits");
    expect(calls).not.toContain("startInput");
    await running.doubleTap({ x: 200, y: 400 });
    await running.pressHome();
    expect(calls.filter((call) => call === "startInput")).toEqual(["startInput"]);
    expect(calls).toContain("touch down 0.5 0.5");
    await running.close();
    expect(calls).toContain("stopInput");
    await expect(running.pressHome()).rejects.toThrow("The app is closed.");
  });

  it("tries the input again after it failed to start", async () => {
    const owner = await testOwner();
    let hasFailed = false;
    const { platform, calls } = fakePlatform({
      startInput: async () => {
        if (hasFailed) return;
        hasFailed = true;
        throw new Error("No Swift compiler");
      },
    });
    const running = await openApp([owner], platform, "/habits");
    await expect(running.pressHome()).rejects.toThrow("No Swift compiler");
    await running.pressHome();
    expect(calls).toContain("home");
    await running.close();
  });

  it("starts the input again once it has ended", async () => {
    const owner = await testOwner();
    const { platform } = fakePlatform();
    const sent: string[] = [];
    const started: { isRunning: boolean }[] = [];
    const ending: typeof platform = {
      ...platform,
      startInput: async () => {
        const state = { isRunning: true };
        started.push(state);
        return { ...fakeInput(sent), isRunning: () => state.isRunning };
      },
    };
    const running = await openApp([owner], ending, "/habits");
    await running.pressHome();
    started[0]!.isRunning = false;
    await running.pressHome();
    expect(started.length).toBe(2);
    expect(sent).toEqual(["home", "home"]);
    await running.close();
  });

  it("cancels an input still starting when closed, rather than waiting for it", async () => {
    const owner = await testOwner();
    const { platform } = fakePlatform();
    const slow: typeof platform = {
      ...platform,
      startInput: (_owner, _device, signal) =>
        new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))),
    };
    const running = await openApp([owner], slow, "/habits");
    const pressing = expect(running.pressHome()).rejects.toThrow();
    await running.close();
    await pressing;
  });

  it("frees the device when it can't be got", async () => {
    const owner = await testOwner();
    const { platform } = fakePlatform();
    const broken = { ...platform, ownDevice: () => Promise.reject(new Error("No device")) };
    await expect(openDevice([owner], broken)).rejects.toThrow("No device");
    await freeLock(owner);
  });
});
