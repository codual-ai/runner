import { rm, writeFile } from "node:fs/promises";
import type { BuiltApp } from "./app-builder.js";
import type { Device, InstallableApp, LaunchOptions } from "./device.js";
import { lockFreeSlot, lockSimulator } from "./lock.js";
import type { Owner, Slots } from "./owner.js";
import type { Platform } from "./platform.js";
import { runOnce } from "./run-once.js";
import { type Helper, withTapElement } from "./screen-driver.js";
import { settledCapture } from "./settle.js";
import type { ToolProcess } from "./tool-process.js";

/** The tool's own device, held by this process until released; builds happen under the same hold. */
export interface OpenedDevice<App> {
  id: string;
  /** Which of the runner's devices this is, from 1. */
  slot: number;
  /** The name the runner gives the device, such as "Codual <name> iPhone", or "Codual <name> iPhone · 2" for slot 2. */
  deviceName: string;
  /** Builds the app for the device, into the runner's cache so the next build is incremental. */
  build(app: App, signal?: AbortSignal): Promise<BuiltApp>;
  /** Boots it if needed and waits; fixes the status bar so screenshots only differ by screen. */
  boot(signal?: AbortSignal): Promise<void>;
  /** Brings it up on the user's screen, so a user can watch or try the app by hand. */
  show(signal?: AbortSignal): Promise<void>;
  /** Installs over the copy already there; skips an app the same as that copy. */
  install(app: InstallableApp, signal?: AbortSignal): Promise<void>;
  /**
   * Launches the app, quitting a copy already running, and passes on each line it prints to stdout or stderr until
   * it exits or is stopped. On iOS, simctl's first line names the app's process. `options` adds arguments and
   * environment variables for the app.
   */
  launch(appId: string, onLine: (line: string) => void, options?: LaunchOptions): ToolProcess;
  /** Sends the app on screen to the background, as leaving it does; it keeps running. */
  sendToBackground(signal?: AbortSignal): Promise<void>;
  /** Quits the app; fails when it isn't running. */
  terminate(appId: string): Promise<void>;
  /** Writes a PNG of the screen to `file`, once two captures in a row match (or after 5 s of change). */
  screenshot(file: string, signal?: AbortSignal): Promise<void>;
  /** Builds the screen driver and starts it against the launched app, to read and drive its screen. */
  startDriver(appId: string, signal?: AbortSignal): Promise<Helper>;
  /** Shuts it down if it is booted, keeping it for the next run. */
  shutDown(): Promise<void>;
  /** Frees it for the next run. Runs once. */
  release(): Promise<void>;
}

/** @deprecated Use `OpenedDevice`: `udid` is `id`, and `startHelper` is `startDriver`. */
export interface Simulator<App> extends OpenedDevice<App> {
  /** @deprecated Use `id`. */
  udid: string;
  /** @deprecated Use `startDriver`. */
  startHelper(bundleId: string, signal?: AbortSignal): Promise<Helper>;
}

/** A slot's device, held by this process until released. */
export interface HeldDevice extends Device {
  /** The slot it is in, and what that slot owns. */
  owner: Owner;
  /** Frees it for the next run. Runs once. */
  release(): Promise<void>;
}

/**
 * Claims the first free slot's device for this process, creating it the first time; fails while every slot is held.
 */
export async function claimDevice<App>(
  slots: Slots,
  platform: Platform<App>,
  signal?: AbortSignal,
): Promise<HeldDevice> {
  const { owner, release: unlock } = await lockFreeSlot(slots);
  const release = runOnce(unlock);
  const device = await platform.ownDevice(owner, signal).catch(async (error: unknown) => {
    await release();
    throw error;
  });
  return { ...device, owner, release };
}

/**
 * Deletes a later slot's device and its own files, so its next use starts afresh; fails while a run holds it. Slot 1
 * is never removed: without its record, the next run could take a simulator made by hand with its name.
 */
export async function removeDevice<App>(
  owner: Owner,
  platform: Platform<App>,
  signal?: AbortSignal,
): Promise<void> {
  if (owner.slot === 1)
    throw new Error("Slot 1 is the runner's own device and can't be removed; remove slot 2 on.");
  signal?.throwIfAborted();
  const release = await lockSimulator(owner.lockFile, owner.name);
  try {
    await platform.removeDevice(owner, signal);
    signal?.throwIfAborted();
    await rm(owner.slotDir, { recursive: true, force: true });
  } catch (error) {
    // Why removing failed says more than a release that failed after it.
    await release().catch(() => undefined);
    throw error;
  }
  await release();
}

/** Writes a PNG of the screen to `file`, once two captures in a row match (or after 5 s of change). */
export async function writeSettledScreenshot(
  device: Device,
  file: string,
  signal?: AbortSignal,
): Promise<void> {
  await writeFile(file, await settledCapture(() => device.captureScreen(signal), signal));
}

/**
 * Claims the first free slot's device for this process, creating it the first time; fails while every slot is held.
 */
export async function openDevice<App>(
  slots: Slots,
  platform: Platform<App>,
  signal?: AbortSignal,
): Promise<Simulator<App>> {
  const device = await claimDevice(slots, platform, signal);
  const { owner } = device;
  const startDriver = async (appId: string, signal?: AbortSignal) => {
    const driver = await platform.prepareDriver(owner, signal);
    return withTapElement(await driver.start(device, appId, signal));
  };
  return {
    id: device.id,
    udid: device.id,
    slot: owner.slot,
    deviceName: owner.simulatorName,
    build: platform.builder(owner).build,
    boot: device.boot,
    show: device.show,
    install: device.install,
    launch: device.launchWithOutput,
    sendToBackground: device.sendToBackground,
    terminate: device.terminate,
    screenshot: (file, signal) => writeSettledScreenshot(device, file, signal),
    startDriver,
    startHelper: startDriver,
    shutDown: device.shutDown,
    release: device.release,
  };
}
