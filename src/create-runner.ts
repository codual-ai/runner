import type { FindOptions } from "./app-builder.js";
import { findApp as findIosApp, type IosApp } from "./ios/find-app.js";
import { iosPlatform } from "./ios/platform.js";
import type { OpenedDevice as OpenedDeviceOf, Simulator as SimulatorOf } from "./open-device.js";
import { type Runner as RunnerOf, type RunnerOptions, runnerOn } from "./runner.js";
import type { RunningApp as RunningAppOf } from "./running-app.js";

/** Builds apps and runs them on one tool's own simulator. */
export type Runner = RunnerOf<IosApp>;
/** The tool's own device, held by this process until released; builds happen under the same hold. */
export type OpenedDevice = OpenedDeviceOf<IosApp>;
/** @deprecated Use `OpenedDevice`: `udid` is `id`, and `startHelper` is `startDriver`. */
export type Simulator = SimulatorOf<IosApp>;
/** The user's app, open on the tool's own simulator, with the UI-test helper ready. */
export type RunningApp = RunningAppOf<IosApp>;

/** A runner for iOS apps: the one place a platform is chosen. */
export function createRunner(options: RunnerOptions): Runner {
  return runnerOn(iosPlatform, options);
}

/** @deprecated Use `runner.findApp(folder)`. */
export const findApp = (folder: string, signal?: AbortSignal, options?: FindOptions): Promise<IosApp> =>
  findIosApp(folder, signal, { projectFolder: options?.projectFolder });
