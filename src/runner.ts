import type { FindOptions } from "./app-builder.js";
import { type OpenedDevice, openDevice, type Simulator } from "./open-device.js";
import { ownerFor } from "./owner.js";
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
}

/** Builds apps and runs them on one tool's own device. */
export interface Runner<App> {
  /** The only device this runner boots, changes or shuts down, such as "Codual <name> iPhone". */
  deviceName: string;
  /** @deprecated Use `deviceName`. */
  simulatorName: string;
  /** The app in `folder`, or in its project folder; fails with a plain message when there is none, or several. */
  findApp(folder: string, signal?: AbortSignal, options?: FindOptions): Promise<App>;
  /** Claims the runner's device for this process, creating it the first time; fails while another run holds it. */
  openDevice(signal?: AbortSignal): Promise<OpenedDevice<App>>;
  /** @deprecated Use `openDevice`. */
  openSimulator(signal?: AbortSignal): Promise<Simulator<App>>;
  /** Builds the app in `folder`, launches it and starts the UI-test helper, holding the simulator until closed. */
  openApp(folder: string, options?: OpenOptions): Promise<RunningApp<App>>;
}

export function runnerOn<App>(
  platform: Platform<App>,
  { name, cacheDir, secretVariables, model }: RunnerOptions,
): Runner<App> {
  const owner = ownerFor(name, cacheDir, secretVariables, model);
  return {
    deviceName: owner.simulatorName,
    simulatorName: owner.simulatorName,
    findApp: platform.builder(owner).find,
    openDevice: (signal) => openDevice(owner, platform, signal),
    openSimulator: (signal) => openDevice(owner, platform, signal),
    openApp: (folder, options) => openApp(owner, platform, folder, options),
  };
}
