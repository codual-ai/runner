import type { Device } from "../device.js";
import * as simctl from "./simctl.js";

/** The simulator named `name` as a device, created the first time; screen captures pass through `cacheDir`. */
export async function ownSimulatorDevice(
  name: string,
  cacheDir: string,
  signal?: AbortSignal,
): Promise<Device> {
  const udid = await simctl.ownSimulator(name, signal);
  return {
    id: udid,
    boot: (signal) => simctl.boot(udid, signal),
    show: (signal) => simctl.show(udid, signal),
    install: (app, signal) => simctl.install(udid, app, signal),
    launch: (appId, options, signal) => simctl.launch(udid, appId, signal, options),
    launchWithOutput: (appId, onLine, options) => simctl.launchWithOutput(udid, appId, onLine, options),
    sendToBackground: (signal) => simctl.sendToBackground(udid, signal),
    terminate: (appId) => simctl.terminate(udid, appId),
    captureScreen: (signal) => simctl.captureScreen(udid, cacheDir, signal),
    shutDown: () => simctl.shutdown(udid, name),
  };
}
