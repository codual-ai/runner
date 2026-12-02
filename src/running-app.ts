import { type BuiltApp, build } from "./build.js";
import { findApp, type IosApp } from "./find-app.js";
import { buildHelper, type Helper, startHelper } from "./helper.js";
import { openSimulator } from "./open-simulator.js";
import type { Owner } from "./owner.js";
import { runOnce } from "./run-once.js";
import { captureScreen, type LaunchOptions, launch } from "./simulator.js";

/** The user's app, open on the tool's own simulator, with the UI-test helper ready. */
export interface RunningApp extends Omit<Helper, "stop"> {
  app: IosApp;
  bundleId: string;
  /**
   * A PNG taken the moment the app launched, before it settles, which can show its launch screen; undefined when it
   * couldn't be taken.
   */
  launchScreenshot: Uint8Array | undefined;
  /** Writes a PNG of the screen to `file`, once the screen has settled. */
  screenshot(file: string): Promise<void>;
  /** Stops the helper, shuts the simulator down (keeping it) and frees it for the next run. Runs once. */
  close(): Promise<void>;
}

export interface OpenOptions {
  /** Stops whatever step is running; the simulator is then shut down. */
  signal?: AbortSignal;
  /** What the app is launched with. A function is called as the app is launched, so what it makes is fresh. */
  launch?: LaunchOptions | ((signal?: AbortSignal) => Promise<LaunchOptions>);
}

/** Builds the app in `folder`, then installs and launches it on the owner's simulator, holding it for this run. */
export async function openApp(
  owner: Owner,
  folder: string,
  { signal, launch: launchOptions }: OpenOptions = {},
): Promise<RunningApp> {
  // Before the simulator is claimed or created, so a folder with no app costs nothing.
  const app = await findApp(folder, signal);
  const simulator = await openSimulator(owner, signal);
  const shutDownAndRelease = async () => {
    try {
      await simulator.shutDown();
    } finally {
      await simulator.release();
    }
  };
  let helper: Helper | undefined;
  const close = runOnce(async () => {
    try {
      await helper?.stop();
    } finally {
      await shutDownAndRelease();
    }
  });
  try {
    const [built, testPlan] = await bothBuilt(build(app, owner, signal), buildHelper(owner.cacheDir, signal));
    await simulator.boot(signal);
    await simulator.install(built, signal);
    const options = typeof launchOptions === "function" ? await launchOptions(signal) : launchOptions;
    await launch(simulator.udid, built.bundleId, signal, options);
    // Before the helper starts, which takes long enough for a launch screen to be gone.
    const launchScreenshot = await captureScreen(simulator.udid, owner.cacheDir, signal).catch(
      () => undefined,
    );
    const helperOptions = {
      cacheDir: owner.cacheDir,
      testPlan,
      udid: simulator.udid,
      bundleId: built.bundleId,
    };
    const started = await startHelper(helperOptions, signal);
    helper = started;
    return {
      app,
      bundleId: built.bundleId,
      launchScreenshot,
      screenshot: (file) => simulator.screenshot(file, signal),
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
  helperTestPlan: Promise<string>,
): Promise<[BuiltApp, string]> {
  const [appResult, helperResult] = await Promise.allSettled([app, helperTestPlan]);
  if (appResult.status === "rejected") throw appResult.reason;
  if (helperResult.status === "rejected") throw helperResult.reason;
  return [appResult.value, helperResult.value];
}
