import type { BuiltApp, FindOptions } from "./app-builder.js";
import type { LaunchOptions } from "./device.js";
import { claimDevice, writeSettledScreenshot } from "./open-device.js";
import type { Owner } from "./owner.js";
import type { Platform } from "./platform.js";
import { runOnce } from "./run-once.js";
import { type Helper, type PreparedDriver, type ScreenDriver, withTapElement } from "./screen-driver.js";
import { settledCapture } from "./settle.js";

/** The user's app, open on the tool's own simulator, with the UI-test helper ready. */
export interface RunningApp<App> extends Omit<Helper, "stop"> {
  app: App;
  /** The app's id on the device, such as its bundle id. */
  appId: string;
  /** @deprecated Use `appId`. */
  bundleId: string;
  /** The id of the device the app runs on, such as the simulator's UDID, for tools that look at the app themselves. */
  readonly deviceId: string;
  /**
   * A PNG taken the moment the app launched, before it settles, which can show its launch screen; undefined when it
   * couldn't be taken.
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
  /** Stops the helper, shuts the simulator down (keeping it) and frees it for the next run. Runs once. */
  close(): Promise<void>;
}

export interface OpenOptions extends FindOptions {
  /** Stops whatever step is running; the simulator is then shut down. */
  signal?: AbortSignal;
  /** What the app is launched with. A function is called as the app is launched, so what it makes is fresh. */
  launch?: LaunchOptions | ((signal?: AbortSignal) => Promise<LaunchOptions>);
}

/** Builds the app in `folder`, then installs and launches it on the owner's simulator, holding it for this run. */
export async function openApp<App>(
  owner: Owner,
  platform: Platform<App>,
  folder: string,
  { signal, launch: launchOptions, projectFolder }: OpenOptions = {},
): Promise<RunningApp<App>> {
  // Before the simulator is claimed or created, so a folder with no app costs nothing.
  const builder = platform.builder(owner);
  const app = await builder.find(folder, signal, { projectFolder });
  const device = await claimDevice(owner, platform, signal);
  const shutDownAndRelease = async () => {
    try {
      await device.shutDown();
    } finally {
      await device.release();
    }
  };
  let driver: ScreenDriver | undefined;
  let isClosed = false;
  /** Fails once closed, since the simulator may then belong to another run. */
  const whileOpen = () => {
    if (isClosed) throw new Error("The app is closed.");
  };
  const close = runOnce(async () => {
    isClosed = true;
    try {
      await driver?.stop();
    } finally {
      await shutDownAndRelease();
    }
  });
  try {
    const [built, prepared] = await bothBuilt(
      builder.build(app, signal),
      platform.prepareDriver(owner, signal),
    );
    await device.boot(signal);
    await device.install(built, signal);
    const launch = async (launchSignal?: AbortSignal) => {
      whileOpen();
      const options = typeof launchOptions === "function" ? await launchOptions(launchSignal) : launchOptions;
      whileOpen();
      await device.launch(built.appId, options, launchSignal);
    };
    await launch(signal);
    // Before the helper starts, which takes long enough for a launch screen to be gone.
    const launchScreenshot = await device.captureScreen(signal).catch(() => undefined);
    driver = await prepared.start(device, built.appId, signal);
    const started = withTapElement(driver);
    return {
      app,
      appId: built.appId,
      bundleId: built.appId,
      deviceId: device.id,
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
      close,
    };
  } catch (error) {
    // The step that failed says more than a cleanup that failed after it.
    await close().catch(() => undefined);
    throw error;
  }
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
