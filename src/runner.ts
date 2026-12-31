import type { FindOptions } from "./app-builder.js";
import { type OpenedDevice, openDevice, removeDevice, type Simulator } from "./open-device.js";
import { ownerFor, slotsFor } from "./owner.js";
import type { Platform } from "./platform.js";
import { type OpenOptions, openApp, type RunningApp } from "./running-app.js";

export interface RunnerOptions {
  /** The tool's name, in letters and digits; it names the simulator, the cache folder and the busy message. */
  name: string;
  /** Where builds live; by default ~/Library/Caches/codual-<name>. */
  cacheDir?: string | undefined;
  /** Variables of this process that app builds don't see, since Xcode saves a build's environment to disk. */
  secretVariables?: readonly string[];
  /** The iPhone model to run on, such as "iPhone 17 Pro"; by default an iPhone 16. Each model is its own device. */
  model?: string | undefined;
  /**
   * How many devices the runner may use at once, 1 by default. Each open takes the first free slot, creating its
   * device the first time; releasing or closing frees the slot and keeps the device for the next run.
   */
  slots?: number | undefined;
  /**
   * How long, in milliseconds, the screen driver waits for the app to go quiet before and after each tap, swipe or
   * typing: 2000 by default, from 500 to 60000. A screen that never goes quiet, such as one that keeps
   * loading or moving, costs twice this per action; raise it for an app that needs longer to finish moving.
   */
  quietWaitMs?: number | undefined;
}

/** Builds apps and runs them on one tool's own devices. */
export interface Runner<App> {
  /** The name of slot 1's device, such as "Codual <name> iPhone"; an open app or device names the one it got. */
  deviceName: string;
  /** @deprecated Use `deviceName`. */
  simulatorName: string;
  /** The app in `folder`, or in its project folder; fails with a plain message when there is none, or several. */
  findApp(folder: string, signal?: AbortSignal, options?: FindOptions): Promise<App>;
  /**
   * Claims the first free slot's device for this process, creating it the first time; fails while every slot is
   * held.
   */
  openDevice(signal?: AbortSignal): Promise<OpenedDevice<App>>;
  /** @deprecated Use `openDevice`. */
  openSimulator(signal?: AbortSignal): Promise<Simulator<App>>;
  /** Builds the app in `folder`, launches it on the first free slot's device and holds that device until closed. */
  openApp(folder: string, options?: OpenOptions): Promise<RunningApp<App>>;
  /**
   * Deletes the device in `slot`, from 2, and its own files, so the runner uses fewer; it is made afresh if that slot
   * is used again. Any later slot can be removed, even past `slots`. Fails while a run holds it.
   */
  removeDevice(slot: number, signal?: AbortSignal): Promise<void>;
}

export function runnerOn<App>(
  platform: Platform<App>,
  { name, cacheDir, secretVariables, model, slots: count, quietWaitMs }: RunnerOptions,
): Runner<App> {
  const slots = slotsFor(name, cacheDir, secretVariables, model, count, quietWaitMs);
  const [first] = slots;
  return {
    deviceName: first.simulatorName,
    simulatorName: first.simulatorName,
    // Only what `findApp` takes, so a callback among options meant for `openApp` is never called unguarded.
    findApp: (folder, signal, options) =>
      platform.builder(first).find(folder, signal, { projectFolder: options?.projectFolder }),
    openDevice: (signal) => openDevice(slots, platform, signal),
    openSimulator: (signal) => openDevice(slots, platform, signal),
    openApp: (folder, options) => openApp(slots, platform, folder, options),
    // Checked first, so a missing slot isn't taken as slot 1.
    removeDevice: async (slot, signal) => {
      if (typeof slot !== "number") throw new Error(`Name the slot to remove, from 2, not ${slot}.`);
      await removeDevice(ownerFor(name, cacheDir, secretVariables, model, slot), platform, signal);
    },
  };
}
