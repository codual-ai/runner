import { z } from "zod";
import type { BuiltApp } from "./build.js";
import { runTool } from "./run-tool.js";

/** Constellation only ever boots, changes or shuts down the simulator with this name. */
export const SIMULATOR_NAME = "Codual Constellation iPhone";
const DEVICE_TYPE = "iPhone 16";

// Booting a fresh simulator and first installs take minutes; a hung command still fails instead of waiting forever.
const SIMCTL_TIMEOUT_MS = 300_000;
const SDK_TIMEOUT_MS = 30_000;

const devicesSchema = z.object({
  devices: z.record(
    z.string(),
    z.array(z.object({ udid: z.string(), name: z.string(), state: z.string(), isAvailable: z.boolean() })),
  ),
});
const runtimeSchema = z.object({
  identifier: z.string(),
  version: z.string(),
  isAvailable: z.boolean(),
  platform: z.string(),
  supportedDeviceTypes: z.array(z.object({ name: z.string(), identifier: z.string() })),
});
const runtimesSchema = z.object({ runtimes: z.array(runtimeSchema) });
export type Runtime = z.infer<typeof runtimeSchema>;

const simctl = (args: readonly string[], signal?: AbortSignal) =>
  runTool("xcrun", ["simctl", ...args], SIMCTL_TIMEOUT_MS, signal);

/** The UDID of Constellation's own simulator, created the first time. */
export async function ownSimulator(): Promise<string> {
  const devices = await listDevices();
  const existing = devices.find((device) => device.name === SIMULATOR_NAME && device.isAvailable);
  if (existing !== undefined) return existing.udid;
  const { runtimes } = runtimesSchema.parse(JSON.parse(await simctl(["list", "runtimes", "-j"])));
  const sdkVersion = await runTool(
    "xcrun",
    ["--sdk", "iphonesimulator", "--show-sdk-version"],
    SDK_TIMEOUT_MS,
  );
  const runtime = pickRuntime(runtimes, sdkVersion.trim());
  const deviceType = runtime.supportedDeviceTypes.find((type) => type.name === DEVICE_TYPE);
  if (deviceType === undefined)
    throw new Error(`The iOS ${runtime.version} simulator has no ${DEVICE_TYPE}.`);
  return (await simctl(["create", SIMULATOR_NAME, deviceType.identifier, runtime.identifier])).trim();
}

/** The newest installed iOS runtime this Xcode can test on: one no newer than its SDK's major version. */
export function pickRuntime(runtimes: readonly Runtime[], sdkVersion: string): Runtime {
  const sdkMajor = majorVersion(sdkVersion);
  const usable = runtimes
    .filter((runtime) => runtime.isAvailable && runtime.platform === "iOS")
    .filter((runtime) => majorVersion(runtime.version) <= sdkMajor)
    .sort((left, right) => right.version.localeCompare(left.version, "en", { numeric: true }));
  const [newest] = usable;
  if (newest === undefined)
    throw new Error(`No iOS ${sdkMajor} simulator is installed. Add one in Xcode's settings.`);
  return newest;
}

const majorVersion = (version: string) => Number(version.split(".")[0]);

async function listDevices() {
  const { devices } = devicesSchema.parse(JSON.parse(await simctl(["list", "devices", "-j"])));
  return Object.values(devices).flat();
}

const STATUS_BAR = ["--time", "9:41", "--batteryState", "charged", "--batteryLevel", "100"];

/** Boots the simulator if needed, waits for it, and fixes the status bar so screenshots only differ by screen. */
export async function boot(udid: string, signal?: AbortSignal): Promise<void> {
  await simctl(["bootstatus", udid, "-b"], signal);
  await simctl(["status_bar", udid, "override", ...STATUS_BAR], signal);
}

export async function installAndLaunch(udid: string, app: BuiltApp, signal?: AbortSignal): Promise<void> {
  await simctl(["install", udid, app.appPath], signal);
  await simctl(["launch", "--terminate-running-process", udid, app.bundleId], signal);
}

/** Writes a PNG of the simulator's screen to `file`. */
export async function screenshot(udid: string, file: string, signal?: AbortSignal): Promise<void> {
  await simctl(["io", udid, "screenshot", "--type=png", file], signal);
}

/** Shuts the simulator down, but only if it is booted and still has Constellation's name. */
export async function shutdown(udid: string): Promise<void> {
  const device = (await listDevices()).find((candidate) => candidate.udid === udid);
  if (device?.name === SIMULATOR_NAME && device.state === "Booted") await simctl(["shutdown", udid]);
}
