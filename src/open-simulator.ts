import { writeFile } from "node:fs/promises";
import { type BuiltApp, build } from "./build.js";
import type { IosApp } from "./find-app.js";
import { buildHelper, type Helper, startHelper } from "./helper.js";
import { lockSimulator } from "./lock.js";
import type { Owner } from "./owner.js";
import { runOnce } from "./run-once.js";
import { settledCapture } from "./settle.js";
import * as simctl from "./simulator.js";
import type { ToolProcess } from "./tool-process.js";

/** The tool's own simulator, held by this process until released; builds happen under the same hold. */
export interface Simulator {
  udid: string;
  /** Builds the app for the simulator, into the runner's cache so the next build is incremental. */
  build(app: IosApp, signal?: AbortSignal): Promise<BuiltApp>;
  /** Boots it if needed and waits; fixes the status bar so screenshots only differ by screen. */
  boot(signal?: AbortSignal): Promise<void>;
  /** Brings it up in the Simulator app, so a user can watch or try the app by hand. */
  show(signal?: AbortSignal): Promise<void>;
  install(app: BuiltApp, signal?: AbortSignal): Promise<void>;
  /**
   * Launches the app, quitting a copy already running, and passes on each line it prints to stdout or stderr until
   * it exits or is stopped. simctl's first line names the app's process. `options` adds arguments and environment
   * variables for the app.
   */
  launch(bundleId: string, onLine: (line: string) => void, options?: simctl.LaunchOptions): ToolProcess;
  /** Quits the app; fails when it isn't running. */
  terminate(bundleId: string): Promise<void>;
  /** Writes a PNG of the screen to `file`, once two captures in a row match (or after 5 s of change). */
  screenshot(file: string, signal?: AbortSignal): Promise<void>;
  /** Builds the UI-test helper and starts it against the launched app, to read and drive its screen. */
  startHelper(bundleId: string, signal?: AbortSignal): Promise<Helper>;
  /** Shuts it down if it is booted, keeping it for the next run. */
  shutDown(): Promise<void>;
  /** Frees it for the next run. Runs once. */
  release(): Promise<void>;
}

/** Claims the owner's simulator for this process, creating it the first time; fails while another run holds it. */
export async function openSimulator(owner: Owner, signal?: AbortSignal): Promise<Simulator> {
  const { cacheDir, simulatorName } = owner;
  const release = runOnce(await lockSimulator(owner.lockFile, owner.name));
  const udid = await simctl.ownSimulator(simulatorName, signal).catch(async (error: unknown) => {
    await release();
    throw error;
  });
  return {
    udid,
    build: (app, signal) => build(app, owner, signal),
    boot: (signal) => simctl.boot(udid, signal),
    show: (signal) => simctl.show(udid, signal),
    install: (app, signal) => simctl.install(udid, app, signal),
    launch: (bundleId, onLine, options) => simctl.launchWithOutput(udid, bundleId, onLine, options),
    terminate: (bundleId) => simctl.terminate(udid, bundleId),
    async screenshot(file, signal) {
      const capture = () => simctl.captureScreen(udid, cacheDir, signal);
      await writeFile(file, await settledCapture(capture, signal));
    },
    async startHelper(bundleId, signal) {
      const testPlan = await buildHelper(cacheDir, signal);
      return startHelper({ cacheDir, testPlan, udid, bundleId }, signal);
    },
    shutDown: () => simctl.shutdown(udid, simulatorName),
    release,
  };
}
