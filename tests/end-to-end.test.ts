import { stat } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createRunner } from "../src/runner.js";
import { tempFolder } from "./helpers/fake-tools.js";

// Builds and opens a real iOS app, so it only runs when asked: CONSTELLATION_E2E_APP=/path/to/app pnpm test
const APP_FOLDER = process.env.CONSTELLATION_E2E_APP;
const TEN_MINUTES_MS = 600_000;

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
});
