import type { Platform } from "../platform.js";
import type { IosApp } from "./find-app.js";
import { buildInputProgram, startInputProgram } from "./input-program.js";
import { ownSimulatorDevice, removeSimulatorDevice } from "./simulator-device.js";
import { xcodeBuilder } from "./xcode-builder.js";
import { prepareXcuitestDriver } from "./xcuitest-driver.js";

/** Xcode builds, the tool's own simulator, the XCUITest helper, and the input program. */
export const iosPlatform: Platform<IosApp> = {
  builder: xcodeBuilder,
  ownDevice: (owner, signal) => ownSimulatorDevice(owner, signal),
  removeDevice: (owner, signal) => removeSimulatorDevice(owner, signal),
  // Each slot builds its own helper, since a build clears the one before it, which a running helper still uses.
  prepareDriver: (owner, signal) => prepareXcuitestDriver(owner.slotDir, owner.quietWaitMs, signal),
  startInput: async (owner, device, signal) =>
    startInputProgram(await buildInputProgram(owner.cacheDir, signal), device.id, signal),
};
