import type { IosApp } from "./ios/find-app.js";
import { iosPlatform } from "./ios/platform.js";
import type { Simulator as SimulatorOf } from "./open-simulator.js";
import { type Runner as RunnerOf, type RunnerOptions, runnerOn } from "./runner.js";
import type { RunningApp as RunningAppOf } from "./running-app.js";

/** Builds apps and runs them on one tool's own simulator. */
export type Runner = RunnerOf<IosApp>;
/** The tool's own simulator, held by this process until released; builds happen under the same hold. */
export type Simulator = SimulatorOf<IosApp>;
/** The user's app, open on the tool's own simulator, with the UI-test helper ready. */
export type RunningApp = RunningAppOf<IosApp>;

/** A runner for iOS apps: the one place a platform is chosen. */
export function createRunner(options: RunnerOptions): Runner {
  return runnerOn(iosPlatform, options);
}
