import type { Platform } from "../platform.js";
import type { IosApp } from "./find-app.js";
import { buildInputProgram, startInputProgram } from "./input-program.js";
import { ownSimulatorDevice } from "./simulator-device.js";
import { xcodeBuilder } from "./xcode-builder.js";
import { prepareXcuitestDriver } from "./xcuitest-driver.js";

/** Xcode builds, the tool's own simulator, the XCUITest helper, and the input program. */
export const iosPlatform: Platform<IosApp> = {
  builder: xcodeBuilder,
  ownDevice: (owner, signal) => ownSimulatorDevice(owner, signal),
  prepareDriver: (owner, signal) => prepareXcuitestDriver(owner.cacheDir, signal),
  startInput: async (owner, device, signal) =>
    startInputProgram(await buildInputProgram(owner.cacheDir, signal), device.id, signal),
};
