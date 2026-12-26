import type { AppBuilder } from "./app-builder.js";
import type { Device } from "./device.js";
import type { DeviceInput } from "./device-input.js";
import type { Owner } from "./owner.js";
import type { PreparedDriver } from "./screen-driver.js";

/** One platform's way to build the app, get the owner's device, and read and drive its screen. */
export interface Platform<App> {
  builder(owner: Owner): AppBuilder<App>;
  /** The owner's own device, created the first time; no other device is ever changed. */
  ownDevice(owner: Owner, signal?: AbortSignal): Promise<Device>;
  /** Deletes the owner's device and what records it, if there is one; no other device is ever changed. */
  removeDevice(owner: Owner, signal?: AbortSignal): Promise<void>;
  /** Builds the screen driver into the owner's cache, so it can build beside the app. */
  prepareDriver(owner: Owner, signal?: AbortSignal): Promise<PreparedDriver>;
  /** Starts sending fingers, keys and buttons to `device`, building what that needs into the owner's cache. */
  startInput(owner: Owner, device: Device, signal?: AbortSignal): Promise<DeviceInput>;
}
