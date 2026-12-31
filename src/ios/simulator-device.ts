import { rm } from "node:fs/promises";
import type { Device } from "../device.js";
import { DEFAULT_MODEL, type Owner } from "../owner.js";
import * as simctl from "./simctl.js";
import { readRecordedSimulator } from "./simulator-record.js";

/** The runner's own simulator as a device, created the first time; screen captures pass through `cacheDir`. */
export async function ownSimulatorDevice(
  {
    simulatorName: name,
    model,
    cacheDir,
    simulatorRecord,
    slot,
  }: Pick<Owner, "simulatorName" | "model" | "cacheDir" | "simulatorRecord" | "slot">,
  signal?: AbortSignal,
): Promise<Device> {
  const udid = await simctl.ownSimulator(name, model ?? DEFAULT_MODEL, simulatorRecord, signal, slot);
  // Fixed while the app installs and launches; every screen capture waits for it. One that can't be fixed only
  // shows the real time and battery.
  let statusBarFixed = Promise.resolve();
  return {
    id: udid,
    async boot(signal) {
      await simctl.boot(udid, signal);
      const fixing = simctl.fixStatusBar(udid, signal).catch(() => undefined);
      statusBarFixed = Promise.all([statusBarFixed, fixing]).then(() => undefined);
    },
    show: (signal) => simctl.show(udid, signal),
    install: (app, signal, onInstalling) => simctl.install(udid, app, signal, onInstalling),
    launch: (appId, options, signal) => simctl.launch(udid, appId, signal, options),
    launchWithOutput: (appId, onLine, options) => simctl.launchWithOutput(udid, appId, onLine, options),
    sendToBackground: (signal) => simctl.sendToBackground(udid, signal),
    terminate: (appId) => simctl.terminate(udid, appId),
    async captureScreen(signal) {
      await statusBarFixed;
      return simctl.captureScreen(udid, cacheDir, signal);
    },
    async shutDown() {
      await statusBarFixed;
      await simctl.shutdown(udid);
    },
  };
}

/** Deletes the simulator the runner recorded, then the record; never one it didn't record, whatever its name. */
export async function removeSimulatorDevice(
  { simulatorRecord }: Pick<Owner, "simulatorRecord">,
  signal?: AbortSignal,
): Promise<void> {
  const udid = await readRecordedSimulator(simulatorRecord);
  if (udid !== undefined) await simctl.deleteSimulator(udid, signal);
  await rm(simulatorRecord, { force: true });
}
