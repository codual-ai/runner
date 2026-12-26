import type { BuiltApp } from "../../src/app-builder.js";
import type { Device, LaunchOptions } from "../../src/device.js";
import type { Platform } from "../../src/platform.js";
import type { ScreenDriver } from "../../src/screen-driver.js";
import { fakeInput } from "./fake-input.js";

export interface FakeApp {
  folder: string;
}

/** Steps a test makes fail or wait; each call is recorded before its step runs. */
export type FakeSteps = Partial<
  Record<"build" | "prepareDriver" | "install" | "shutDown" | "stop" | "startInput", () => Promise<void>>
>;

const BUILT: BuiltApp = { appPath: "/products/Habits.app", appId: "ai.habits", bundleId: "ai.habits" };

/** A platform held in memory: it builds, launches and drives nothing, and records each call in order. */
export function fakePlatform(steps: FakeSteps = {}) {
  const calls: string[] = [];
  const launches: (LaunchOptions | undefined)[] = [];
  const step = async (name: string, run = steps[name as keyof FakeSteps]) => {
    calls.push(name);
    await run?.();
  };
  const driver: ScreenDriver = {
    describeScreen: async () => [],
    tap: () => step("tap"),
    swipe: () => step("swipe"),
    typeText: () => step("typeText"),
    stop: () => step("stop"),
  };
  const device: Device = {
    id: "FAKE",
    boot: () => step("boot"),
    show: () => step("show"),
    install: () => step("install"),
    launch: (_appId, options) => {
      launches.push(options);
      return step("launch");
    },
    launchWithOutput: () => {
      throw new Error("The fake device doesn't launch with output.");
    },
    sendToBackground: () => step("sendToBackground"),
    terminate: () => step("terminate"),
    captureScreen: async () => new Uint8Array(),
    shutDown: () => step("shutDown"),
  };
  const input = fakeInput(calls, () => step("stopInput"));
  const platform: Platform<FakeApp> = {
    builder: () => ({
      find: async (folder) => ({ folder }),
      build: async () => {
        await step("build");
        return BUILT;
      },
    }),
    // Slot 1's device is "FAKE"; each later slot has its own, such as "FAKE-2".
    ownDevice: async (owner) => (owner.slot === 1 ? device : { ...device, id: `FAKE-${owner.slot}` }),
    removeDevice: () => step("removeDevice"),
    prepareDriver: async () => {
      await step("prepareDriver");
      return { start: async () => driver };
    },
    startInput: async () => {
      await step("startInput");
      return input;
    },
  };
  return { platform, calls, launches };
}
