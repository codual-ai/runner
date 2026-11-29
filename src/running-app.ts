import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { type BuiltApp, build, cacheDir } from "./build.js";
import { findApp, type IosApp } from "./find-app.js";
import { buildHelper, type Helper, startHelper } from "./helper.js";
import { lockSimulator } from "./lock.js";
import { centerOf, compactScreen, findElement, type Point, type ScreenElement } from "./screen.js";
import { settledCapture } from "./settle.js";
import * as simulator from "./simulator.js";

/** The user's app, open on Constellation's own simulator. */
export interface RunningApp {
  app: IosApp;
  bundleId: string;
  /**
   * A PNG taken the moment the app launched, before it settles, which can show its launch screen; undefined when it
   * couldn't be taken.
   */
  launchScreenshot: Uint8Array | undefined;
  /** Writes a PNG of the screen to `file`, once the screen has settled. */
  screenshot(file: string): Promise<void>;
  /** The accessibility tree of what is on screen. */
  describeScreen(): Promise<ScreenElement[]>;
  /** Taps a point on screen, in points from the top left. */
  tap(x: number, y: number): Promise<void>;
  /** Taps the one element whose accessibility id or label is `target`. */
  tapElement(target: string): Promise<void>;
  /** Presses at `from` and drags to `to`, in points from the top left. */
  swipe(from: Point, to: Point): Promise<void>;
  /** Types into the focused field; fails when nothing has keyboard focus. */
  typeText(text: string): Promise<void>;
  /** Stops the helper, shuts the simulator down (keeping it) and frees it for the next run. Runs once. */
  close(): Promise<void>;
}

export interface OpenOptions {
  /** Stops whatever step is running; the simulator is then shut down. */
  signal?: AbortSignal;
}

/** Builds the app in `folder`, then installs and launches it on Constellation's simulator, holding it for this run. */
export async function openApp(folder: string, { signal }: OpenOptions = {}): Promise<RunningApp> {
  const release = await lockSimulator(cacheDir());
  const udid = await simulator.ownSimulator().catch(async (error: unknown) => {
    await release();
    throw error;
  });
  const shutdownAndRelease = async () => {
    try {
      await simulator.shutdown(udid);
    } finally {
      await release();
    }
  };
  let helper: Helper | undefined;
  const close = runOnce(async () => {
    try {
      await helper?.stop();
    } finally {
      await shutdownAndRelease();
    }
  });
  try {
    const app = await findApp(folder);
    const [built, testPlan] = await bothBuilt(build(app, signal), buildHelper(signal));
    await simulator.boot(udid, signal);
    await simulator.installAndLaunch(udid, built, signal);
    // Before the helper starts, which takes long enough for a launch screen to be gone.
    const launchScreenshot = await captureScreen(udid, signal).catch(() => undefined);
    const started = await startHelper(testPlan, udid, built.bundleId, signal);
    helper = started;
    const describeScreen = async () => compactScreen(await started.describe());
    const screenshot = async (file: string) => {
      await writeFile(file, await settledCapture(() => captureScreen(udid, signal), signal));
    };
    const tapElement = async (target: string) => {
      const { x, y } = centerOf(findElement(await describeScreen(), target));
      await started.tap(x, y);
    };
    return {
      app,
      bundleId: built.bundleId,
      launchScreenshot,
      screenshot,
      describeScreen,
      tap: (x, y) => started.tap(x, y),
      tapElement,
      swipe: (from, to) => started.swipe(from, to),
      typeText: (text) => started.typeText(text),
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

async function captureScreen(udid: string, signal?: AbortSignal): Promise<Uint8Array> {
  const file = path.join(cacheDir(), `capture-${process.pid}.png`);
  try {
    await simulator.screenshot(udid, file, signal);
    return await readFile(file);
  } finally {
    await rm(file, { force: true });
  }
}

function runOnce(action: () => Promise<void>): () => Promise<void> {
  let result: Promise<void> | undefined;
  return () => {
    result ??= action();
    return result;
  };
}
