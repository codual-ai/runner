import type { Platform } from "../platform.js";
import type { IosApp } from "./find-app.js";
import { ownSimulatorDevice } from "./simulator-device.js";
import { xcodeBuilder } from "./xcode-builder.js";
import { prepareXcuitestDriver } from "./xcuitest-driver.js";

/** Xcode builds, the tool's own simulator, and the XCUITest helper. */
export const iosPlatform: Platform<IosApp> = {
  builder: xcodeBuilder,
  ownDevice: (owner, signal) => ownSimulatorDevice(owner.simulatorName, owner.cacheDir, signal),
  prepareDriver: (owner, signal) => prepareXcuitestDriver(owner.cacheDir, signal),
};
