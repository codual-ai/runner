import path from "node:path";
import { describe, expect, it } from "vitest";
import { ownSimulatorDevice } from "../../src/ios/simulator-device.js";
import { recordSimulator } from "../../src/ios/simulator-record.js";
import { devicesReply, fakeTools, TEST_SIMULATOR, tempFolder } from "../helpers/fake-tools.js";

/** How long fixing the status bar takes in the test: long enough to tell waiting for it from not. */
const STATUS_BAR_MS = 1500;

/** The runner's simulator, on which fixing the status bar takes `STATUS_BAR_MS`, and the tool calls made. */
async function slowStatusBarDevice() {
  const cacheDir = await tempFolder();
  const simulatorRecord = path.join(cacheDir, "simulator.json");
  await recordSimulator(simulatorRecord, TEST_SIMULATOR.udid);
  const calls = await fakeTools([
    devicesReply(TEST_SIMULATOR),
    { call: ["xcrun", "simctl", "status_bar"], hangMs: STATUS_BAR_MS },
  ]);
  const device = await ownSimulatorDevice({
    simulatorName: TEST_SIMULATOR.name,
    model: "iPhone 16",
    cacheDir,
    simulatorRecord,
    slot: 1,
  });
  return { device, calls };
}

/** How long `step` takes, in milliseconds. */
async function timeOf(step: () => Promise<unknown>): Promise<number> {
  const started = Date.now();
  await step();
  return Date.now() - started;
}

describe("the simulator's status bar", { timeout: 15_000 }, () => {
  it("is fixed after booting and before any screen capture, without holding the boot up", async () => {
    const { device, calls } = await slowStatusBarDevice();
    expect(await timeOf(() => device.boot())).toBeLessThan(STATUS_BAR_MS);
    expect(await timeOf(() => device.captureScreen().catch(() => undefined))).toBeGreaterThan(
      STATUS_BAR_MS / 2,
    );
    const steps = (await calls()).map((call) => call.slice(1, 3).join(" "));
    expect(steps.filter((step) => step !== "simctl list")).toEqual([
      "simctl bootstatus",
      "simctl status_bar",
      "simctl io",
    ]);
  });
});
