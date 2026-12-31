import { randomUUID } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { InstallableApp, LaunchOptions } from "../device.js";
import { DEFAULT_MODEL } from "../owner.js";
import { runTool } from "../run-tool.js";
import { isSameFolder } from "../same-folder.js";
import { startTool, type ToolProcess } from "../tool-process.js";
import { readRecordedSimulator, recordSimulator } from "./simulator-record.js";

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

/**
 * The UDID of the runner's own simulator: the one recorded in `recordFile` when it's still there, else a new
 * `model` named `name`, recorded there. A simulator is never taken by its name alone once one is recorded, so one made by
 * hand with the same name is never changed. Before any record, the one an earlier version made by that name is kept,
 * when it's the only one by that name.
 */
export async function ownSimulator(
  name: string,
  model: string,
  recordFile: string,
  signal?: AbortSignal,
  slot = 1,
): Promise<string> {
  // Every simulator, usable or not, so one by its name whose runtime is gone still makes the name ambiguous.
  const devices = await listDevices(signal);
  const recorded = await readRecordedSimulator(recordFile);
  // Only an iPhone 16 runner's first slot had simulators before they were recorded; any other is always its own.
  const earlier =
    recorded === undefined && model === DEFAULT_MODEL && slot === 1
      ? onlyOne(devices.filter((device) => isNamed(device, name)))
      : undefined;
  const candidate = devices.find((device) => device.udid === recorded) ?? earlier;
  const kept = candidate?.isAvailable === true ? candidate : undefined;
  const udid = kept?.udid ?? (await createSimulator(name, model, signal));
  if (udid !== recorded) await recordSimulator(recordFile, udid);
  return udid;
}

/** Creates a simulator named `name`: a `model` on the newest runtime this Xcode can test on. */
async function createSimulator(name: string, model: string, signal?: AbortSignal): Promise<string> {
  const { runtimes } = runtimesSchema.parse(JSON.parse(await simctl(["list", "runtimes", "-j"], signal)));
  const sdkVersion = await runTool(
    "xcrun",
    ["--sdk", "iphonesimulator", "--show-sdk-version"],
    SDK_TIMEOUT_MS,
    signal,
  );
  const runtime = pickRuntime(runtimes, sdkVersion.trim());
  const deviceType = runtime.supportedDeviceTypes.find((type) => type.name === model);
  if (deviceType === undefined) throw new Error(`The iOS ${runtime.version} simulator has no ${model}.`);
  return (await simctl(["create", name, deviceType.identifier, runtime.identifier], signal)).trim();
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

const onlyOne = <T>(items: readonly T[]): T | undefined => (items.length === 1 ? items[0] : undefined);

/** Names differing only in case are one simulator, as runner names are. */
const isNamed = (device: { name: string }, name: string) => device.name.toLowerCase() === name.toLowerCase();

async function listDevices(signal?: AbortSignal) {
  const { devices } = devicesSchema.parse(JSON.parse(await simctl(["list", "devices", "-j"], signal)));
  return Object.values(devices).flat();
}

const STATUS_BAR = ["--time", "9:41", "--batteryState", "charged", "--batteryLevel", "100"];

/** Boots the simulator if needed, and waits for it. */
export async function boot(udid: string, signal?: AbortSignal): Promise<void> {
  await simctl(["bootstatus", udid, "-b"], signal);
}

/** Fixes the booted simulator's status bar, so screenshots only differ by screen. */
export async function fixStatusBar(udid: string, signal?: AbortSignal): Promise<void> {
  await simctl(["status_bar", udid, "override", ...STATUS_BAR], signal);
}

/**
 * Brings the simulator up in the Simulator app, so a user can watch or try the app by hand. Xcode 27 has no Simulator
 * app; its DeviceHub app shows the simulator instead. A failure names the Simulator app's error.
 */
export async function show(udid: string, signal?: AbortSignal): Promise<void> {
  const openOn = (app: string) =>
    runTool("open", ["-a", app, "--args", "-CurrentDeviceUDID", udid], SDK_TIMEOUT_MS, signal);
  try {
    await openOn("Simulator");
  } catch (error) {
    if (signal?.aborted) throw error;
    await openOn("DeviceHub").catch((deviceHubError: unknown) => {
      throw signal?.aborted ? deviceHubError : error;
    });
  }
}

/**
 * Installs over the copy already there, so what the app stored (a signed-in session in Keychain) is kept. Skips the
 * install when that copy, found by the app's id, is the very same app. Calls `onInstalling` once an install starts.
 */
export async function install(
  udid: string,
  app: InstallableApp,
  signal?: AbortSignal,
  onInstalling?: () => void,
): Promise<void> {
  const installed = app.appId === undefined ? undefined : await installedApp(udid, app.appId, signal);
  const isSame = installed !== undefined && (await isSameFolder(app.appPath, installed));
  signal?.throwIfAborted();
  if (isSame) return;
  onInstalling?.();
  await simctl(["install", udid, app.appPath], signal);
}

/** The installed app's folder; none when the app isn't installed. */
async function installedApp(udid: string, appId: string, signal?: AbortSignal): Promise<string | undefined> {
  try {
    return (await simctl(["get_app_container", udid, appId, "app"], signal)).trim();
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
}

// simctl passes a variable named SIMCTL_CHILD_<NAME> on to the app as <NAME>.
const CHILD_PREFIX = "SIMCTL_CHILD_";
const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** This process's environment plus the app's variables, prefixed so simctl passes them on to the app only. */
function launchEnvironment(environment: Readonly<Record<string, string>>): NodeJS.ProcessEnv {
  const childEnvironment = Object.entries(environment).map(([name, value]) => {
    if (!VARIABLE_NAME.test(name))
      throw new Error(
        `"${name}" can't be an app environment variable: use letters, digits and underscores, not starting with a digit.`,
      );
    return [`${CHILD_PREFIX}${name}`, value];
  });
  return { ...process.env, ...Object.fromEntries(childEnvironment) };
}

/** Launches the app, quitting a copy already running, and returns once it has started. */
export async function launch(
  udid: string,
  bundleId: string,
  signal?: AbortSignal,
  { arguments: launchArguments = [], environment = {} }: LaunchOptions = {},
): Promise<void> {
  const args = ["simctl", "launch", "--terminate-running-process", udid, bundleId, ...launchArguments];
  await runTool("xcrun", args, SIMCTL_TIMEOUT_MS, signal, launchEnvironment(environment));
}

/**
 * Launches the app like `launch`, then passes on each line it prints, to stdout or stderr, until it exits or is
 * stopped. simctl's first line names the app's process.
 */
export function launchWithOutput(
  udid: string,
  bundleId: string,
  onLine: (line: string) => void,
  { arguments: launchArguments = [], environment = {} }: LaunchOptions = {},
): ToolProcess {
  // A pseudo-terminal makes the app's output line-buffered, so lines arrive as they're printed.
  const args = [
    "simctl",
    "launch",
    "--console-pty",
    "--terminate-running-process",
    udid,
    bundleId,
    ...launchArguments,
  ];
  return startTool("xcrun", args, onLine, launchEnvironment(environment));
}

// simctl has no home button. Opening Settings over the app sends it to the background as going home does, without
// the UI-test helper.
const SETTINGS_APP = "com.apple.Preferences";

/** Sends the app on screen to the background by opening Settings over it; the app keeps running. */
export async function sendToBackground(udid: string, signal?: AbortSignal): Promise<void> {
  try {
    await simctl(["launch", udid, SETTINGS_APP], signal);
  } catch (error) {
    signal?.throwIfAborted();
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(`Couldn't send the app to the background. ${reason}`, { cause: error });
  }
}

/** Quits the app; fails when it isn't running. */
export async function terminate(udid: string, bundleId: string): Promise<void> {
  await simctl(["terminate", udid, bundleId]);
}

/** A PNG of the simulator's screen, through a file in `folder` that is removed after. */
export async function captureScreen(udid: string, folder: string, signal?: AbortSignal): Promise<Uint8Array> {
  // Its own file, so captures of several simulators at once don't overwrite each other.
  const file = path.join(folder, `capture-${randomUUID()}.png`);
  try {
    await simctl(["io", udid, "screenshot", "--type=png", file], signal);
    return await readFile(file);
  } finally {
    await rm(file, { force: true });
  }
}

/** Shuts the runner's own simulator down if it is booted, even after someone renamed it. */
export async function shutdown(udid: string): Promise<void> {
  const device = (await listDevices()).find((candidate) => candidate.udid === udid);
  if (device?.state === "Booted") await simctl(["shutdown", udid]);
}

/** Deletes the runner's own simulator, shutting it down first if it is booted; one already gone is left as is. */
export async function deleteSimulator(udid: string, signal?: AbortSignal): Promise<void> {
  const device = (await listDevices(signal)).find((candidate) => candidate.udid === udid);
  if (device === undefined) return;
  if (device.state === "Booted") await simctl(["shutdown", udid], signal);
  await simctl(["delete", udid], signal);
}
