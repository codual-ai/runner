import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createRunner } from "../src/create-runner.js";
import { build } from "../src/ios/build.js";
import { findApp } from "../src/ios/find-app.js";
import { buildHelper } from "../src/ios/xcuitest-driver.js";
import { tempFolder } from "./helpers/fake-tools.js";

// Builds and opens a real iOS app, so it only runs when asked: CODUAL_RUNNER_E2E_APP=/path/to/app pnpm test
const APP_FOLDER = process.env.CODUAL_RUNNER_E2E_APP;
const TEN_MINUTES_MS = 600_000;
const LAUNCH_WAIT_MS = 3_000;

const SECRET = "dummy-secret-5b1f";
const PLAIN = "dummy-plain-5b1f";
const GZIP_MAGIC = "1f8b";

afterEach(() => {
  vi.unstubAllEnvs();
});

/** The files in `folder` that hold `text`, looking inside gzipped ones such as Xcode's activity logs. */
async function filesHolding(text: string, folder: string): Promise<string[]> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const holding: string[] = [];
  for (const entry of entries.filter((candidate) => candidate.isFile())) {
    const file = path.join(entry.parentPath, entry.name);
    const stored = await readFile(file);
    const isGzipped = stored.subarray(0, 2).toString("hex") === GZIP_MAGIC;
    if (stored.includes(text) || (isGzipped && gunzipSync(stored).includes(text))) holding.push(file);
  }
  return holding;
}

describe.skipIf(APP_FOLDER === undefined)("a real app on the simulator", () => {
  it(
    "opens, describes its screen, taps and takes a screenshot",
    async () => {
      const runner = createRunner({ name: "Test", cacheDir: await tempFolder() });
      const running = await runner.openApp(APP_FOLDER ?? "");
      try {
        const [first] = await running.describeScreen();
        expect(first?.role).toBe("application");
        const file = path.join(await tempFolder(), "screen.png");
        await running.screenshot(file);
        expect((await stat(file)).size).toBeGreaterThan(0);
        await running.tap(1, 1);
      } finally {
        await running.close();
      }
    },
    TEN_MINUTES_MS,
  );

  it(
    "sends the app to the background, where it keeps running",
    async () => {
      const runner = createRunner({ name: "Test", cacheDir: await tempFolder() });
      const device = await runner.openDevice();
      try {
        const built = await device.build(await runner.findApp(APP_FOLDER ?? ""));
        await device.boot();
        await device.install(built);
        const launched = device.launch(built.appId, () => {});
        try {
          await delay(LAUNCH_WAIT_MS);
          const folder = await tempFolder();
          const screen = async (name: string) => {
            const file = path.join(folder, name);
            await device.screenshot(file);
            return readFile(file);
          };
          const inApp = await screen("app.png");
          await device.sendToBackground();
          expect((await screen("left.png")).equals(inApp)).toBe(false);
          // Quitting fails when the app isn't running, so this passes only if it still runs in the background.
          await device.terminate(built.appId);
        } finally {
          await launched.stop();
        }
      } finally {
        try {
          await device.shutDown();
        } finally {
          await device.release();
        }
      }
    },
    TEN_MINUTES_MS,
  );

  it(
    "is built without saving a secret variable, and the helper without saving any other",
    async () => {
      vi.stubEnv("DUMMY_SECRET", SECRET);
      vi.stubEnv("DUMMY_PLAIN", PLAIN);
      const cacheDir = await tempFolder();
      await build(await findApp(APP_FOLDER ?? ""), { cacheDir, secretVariables: ["DUMMY_SECRET"] });
      await buildHelper(cacheDir);
      expect(await filesHolding(SECRET, cacheDir)).toEqual([]);
      expect(await filesHolding(PLAIN, path.join(cacheDir, "helper"))).toEqual([]);
      // The app's build did get the other variable, and the search finds what Xcode saved of it.
      expect(await filesHolding(PLAIN, cacheDir)).not.toEqual([]);
    },
    TEN_MINUTES_MS,
  );
});
