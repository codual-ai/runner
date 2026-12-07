import { writeFile } from "node:fs/promises";
import type { BuiltApp } from "./app-builder.js";
import type { Device, LaunchOptions } from "./device.js";
import type { IosApp } from "./ios/find-app.js";
import { ownSimulatorDevice } from "./ios/simulator-device.js";
import { xcodeBuilder } from "./ios/xcode-builder.js";
import { prepareXcuitestDriver } from "./ios/xcuitest-driver.js";
import { lockSimulator } from "./lock.js";
import type { Owner } from "./owner.js";
import { runOnce } from "./run-once.js";
import { type Helper, withTapElement } from "./screen-driver.js";
import { settledCapture } from "./settle.js";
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
  launch(bundleId: string, onLine: (line: string) => void, options?: LaunchOptions): ToolProcess;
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

/** The owner's device, held by this process until released. */
export interface HeldDevice extends Device {
  /** Frees it for the next run. Runs once. */
  release(): Promise<void>;
}

/** Claims the owner's device for this process, creating it the first time; fails while another run holds it. */
export async function claimDevice(owner: Owner, signal?: AbortSignal): Promise<HeldDevice> {
  const release = runOnce(await lockSimulator(owner.lockFile, owner.name));
  const device = await ownSimulatorDevice(owner.simulatorName, owner.cacheDir, signal).catch(
    async (error: unknown) => {
      await release();
      throw error;
    },
  );
  return { ...device, release };
}

/** Writes a PNG of the screen to `file`, once two captures in a row match (or after 5 s of change). */
export async function writeSettledScreenshot(
  device: Device,
  file: string,
  signal?: AbortSignal,
): Promise<void> {
  await writeFile(file, await settledCapture(() => device.captureScreen(signal), signal));
}

/** Claims the owner's simulator for this process, creating it the first time; fails while another run holds it. */
export async function openSimulator(owner: Owner, signal?: AbortSignal): Promise<Simulator> {
  const { cacheDir } = owner;
  const device = await claimDevice(owner, signal);
  return {
    udid: device.id,
    build: xcodeBuilder(owner).build,
    boot: device.boot,
    show: device.show,
    install: device.install,
    launch: device.launchWithOutput,
    terminate: device.terminate,
    screenshot: (file, signal) => writeSettledScreenshot(device, file, signal),
    async startHelper(bundleId, signal) {
      const driver = await prepareXcuitestDriver(cacheDir, signal);
      return withTapElement(await driver.start(device, bundleId, signal));
    },
    shutDown: device.shutDown,
    release: device.release,
  };
}
