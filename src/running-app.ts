import type { BuildOptions, BuiltApp, FindOptions } from "./app-builder.js";
import type { LaunchOptions } from "./device.js";
import type { DeviceInput } from "./device-input.js";
import { type Gestures, gesturesOn } from "./gestures.js";
import { claimDevice, writeSettledScreenshot } from "./open-device.js";
import { type StepOptions, safeOnStep } from "./open-steps.js";
import type { Slots } from "./owner.js";
import type { Platform } from "./platform.js";
import { runOnce } from "./run-once.js";
import { type Helper, type PreparedDriver, type ScreenDriver, withTapElement } from "./screen-driver.js";
import { settledCapture } from "./settle.js";

/** The user's app, open on the tool's own simulator, with the UI-test helper ready. */
export interface RunningApp<App> extends Omit<Helper, "stop">, Gestures {
  app: App;
  /** The app's id on the device, such as its bundle id. */
  appId: string;
  /** @deprecated Use `appId`. */
  bundleId: string;
  /** The id of the device the app runs on, such as the simulator's UDID, for tools that look at the app themselves. */
  readonly deviceId: string;
  /** Which of the runner's devices the app runs on, from 1. */
  readonly slot: number;
  /** The name the runner gives the device the app runs on, such as "Codual <name> iPhone · 2" for slot 2. */
  readonly deviceName: string;
  /**
   * A PNG taken the moment the app launched, before it settles, which can show its launch screen; undefined when it
   * couldn't be taken or wasn't asked for.
   */
  launchScreenshot: Uint8Array | undefined;
  /** Writes a PNG of the screen to `file`, once the screen has settled. */
  screenshot(file: string): Promise<void>;
  /**
   * Quits the app and launches it again, without building or installing, so it starts over as a fresh launch. A
   * `launch` function is called again for fresh options. The helper carries on with the new launch. Fails once
   * closed.
   */
  restart(signal?: AbortSignal): Promise<void>;
  /**
   * Returns once the screen stops changing, such as after a tap opens a screen; gives up after 5 s if it keeps
   * changing. Fails once closed.
   */
  waitUntilSettled(signal?: AbortSignal): Promise<void>;
  /** Stops the helper and the input, shuts the simulator down (keeping it) and frees it for the next run. Runs once. */
  close(): Promise<void>;
}

export interface OpenOptions extends FindOptions, BuildOptions, StepOptions {
  /** Stops whatever step is running; the simulator is then shut down. */
  signal?: AbortSignal;
  /** What the app is launched with. A function is called as the app is launched, so what it makes is fresh. */
  launch?: LaunchOptions | ((signal?: AbortSignal) => Promise<LaunchOptions>);
  /** Whether to take `launchScreenshot`; true unless set. False opens the app sooner. */
  captureLaunchScreen?: boolean | undefined;
}

/**
 * Builds the app in `folder`, then installs and launches it on the first free slot's device, holding it for this run.
 */
export async function openApp<App>(
  slots: Slots,
  platform: Platform<App>,
  folder: string,
  {
    signal,
    launch: launchOptions,
    projectFolder,
    sourceStamp,
    captureLaunchScreen = true,
    onStep: callersOnStep,
  }: OpenOptions = {},
): Promise<RunningApp<App>> {
  const onStep = safeOnStep(callersOnStep);
  // Before the simulator is claimed or created, so a folder with no app costs nothing. Every slot shares the builds.
  const builder = platform.builder(slots[0]);
  const app = await builder.find(folder, signal, { projectFolder, onStep });
  const device = await claimDevice(slots, platform, signal);
  const { owner } = device;
  const shutDownAndRelease = async () => {
    try {
      await device.shutDown();
    } finally {
      await device.release();
    }
  };
  let driver: ScreenDriver | undefined;
  let input: Promise<DeviceInput> | undefined;
  // Aborted on close, so an input still building or starting stops rather than holding the close up.
  const opened = new AbortController();
  let isClosed = false;
  /** Fails once closed, since the simulator may then belong to another run. */
  const whileOpen = () => {
    if (isClosed) throw new Error("The app is closed.");
  };
  const close = runOnce(async () => {
    isClosed = true;
    opened.abort();
    try {
      await stopBoth(
        driver?.stop(),
        input?.then(
          (started) => started.stop(),
          () => undefined,
        ),
      );
    } finally {
      await shutDownAndRelease();
    }
  });
  try {
    const [built, prepared] = await bothBuilt(
      builder.build(app, signal, { sourceStamp, onStep }),
      platform.prepareDriver(owner, signal),
    );
    await device.boot(signal);
    await device.install(built, signal, onStep && (() => onStep("install")));
    const launch = async (launchSignal?: AbortSignal) => {
      whileOpen();
      const options = typeof launchOptions === "function" ? await launchOptions(launchSignal) : launchOptions;
      whileOpen();
      await device.launch(built.appId, options, launchSignal);
    };
    onStep?.("open");
    await launch(signal);
    // Before the helper starts, which takes long enough for a launch screen to be gone.
    const launchScreenshot = captureLaunchScreen
      ? await device.captureScreen(signal).catch(() => undefined)
      : undefined;
    driver = await prepared.start(device, built.appId, signal);
    const started = withTapElement(driver);
    /**
     * The device's input, started the first time a gesture needs it; one that failed to start, or has since ended, is
     * started again.
     */
    const deviceInput = async () => {
      whileOpen();
      const current = input;
      if (current !== undefined && !(await current.catch(() => undefined))?.isRunning()) {
        if (input === current) input = undefined;
      }
      input ??= platform.startInput(owner, device, opened.signal).catch((error: unknown) => {
        input = undefined;
        throw error;
      });
      return input;
    };
    return {
      app,
      appId: built.appId,
      bundleId: built.appId,
      deviceId: device.id,
      slot: owner.slot,
      deviceName: owner.simulatorName,
      launchScreenshot,
      screenshot: (file) => writeSettledScreenshot(device, file, signal),
      restart: launch,
      async waitUntilSettled(settleSignal) {
        const capture = () => {
          whileOpen();
          return device.captureScreen(settleSignal);
        };
        await settledCapture(capture, settleSignal);
      },
      describeScreen: started.describeScreen,
      tap: started.tap,
      tapElement: started.tapElement,
      swipe: started.swipe,
      typeText: started.typeText,
      ...gesturesOn(deviceInput),
      close,
    };
  } catch (error) {
    // The step that failed says more than a cleanup that failed after it.
    await close().catch(() => undefined);
    throw error;
  }
}

/** Waits for both stops, then throws the first failure, so nothing is let go while the other is still stopping. */
async function stopBoth(first: Promise<void> | undefined, second: Promise<void> | undefined): Promise<void> {
  const results = await Promise.allSettled([first, second]);
  const failed = results.find((result) => result.status === "rejected");
  if (failed !== undefined) throw failed.reason;
}

/** Both builds, settled before either failure is thrown, so no build is still writing once the lock is let go. */
async function bothBuilt(
  app: Promise<BuiltApp>,
  driver: Promise<PreparedDriver>,
): Promise<[BuiltApp, PreparedDriver]> {
  const [appResult, driverResult] = await Promise.allSettled([app, driver]);
  if (appResult.status === "rejected") throw appResult.reason;
  if (driverResult.status === "rejected") throw driverResult.reason;
  return [appResult.value, driverResult.value];
}
