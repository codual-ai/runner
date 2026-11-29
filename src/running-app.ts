import { readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { build, cacheDir } from "./build.js";
import { findApp, type IosApp } from "./find-app.js";
import { lockSimulator } from "./lock.js";
import { settledCapture } from "./settle.js";
import * as simulator from "./simulator.js";

/** The user's app, open on Constellation's own simulator. */
export interface RunningApp {
  app: IosApp;
  bundleId: string;
  /** Writes a PNG of the screen to `file`, once the screen has settled. */
  screenshot(file: string): Promise<void>;
  /** Shuts the simulator down and lets the next run use it; the simulator is kept. Runs once, however often called. */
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
  const close = runOnce(async () => {
    try {
      await simulator.shutdown(udid);
    } finally {
      await release();
    }
  });
  try {
    const app = await findApp(folder);
    const built = await build(app, signal);
    await simulator.boot(udid, signal);
    await simulator.installAndLaunch(udid, built, signal);
    const screenshot = async (file: string) => {
      await writeFile(file, await settledCapture(() => captureScreen(udid, signal), signal));
    };
    return { app, bundleId: built.bundleId, screenshot, close };
  } catch (error) {
    // The step that failed says more than a cleanup that failed after it.
    await close().catch(() => undefined);
    throw error;
  }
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
