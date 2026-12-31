import type { BuiltApp } from "./app-builder.js";
import type { ToolProcess } from "./tool-process.js";

/** What the app is launched with: arguments after its bundle id, and variables added to its environment. */
export interface LaunchOptions {
  arguments?: readonly string[];
  environment?: Readonly<Record<string, string>>;
}

/** An app to install: its build, and its id on the device when known, so an unchanged one isn't reinstalled. */
export type InstallableApp = Pick<BuiltApp, "appPath"> & Partial<Pick<BuiltApp, "appId">>;

/** The tool's own device, which runs the user's app; the runner changes no other. */
export interface Device {
  readonly id: string;
  /** Boots it if needed and waits; tries to fix the status bar before any screen capture, so they differ by screen. */
  boot(signal?: AbortSignal): Promise<void>;
  /** Brings it up on the user's screen, so a user can watch or try the app by hand. */
  show(signal?: AbortSignal): Promise<void>;
  /**
   * Installs over the copy already there, so what the app stored is kept; skips an app the same as that copy.
   * Calls `onInstalling` once an install starts, never when it's skipped.
   */
  install(app: InstallableApp, signal?: AbortSignal, onInstalling?: () => void): Promise<void>;
  /** Launches the app, quitting a copy already running, and returns once it has started. */
  launch(appId: string, options?: LaunchOptions, signal?: AbortSignal): Promise<void>;
  /** Launches like `launch`, then passes on each line the app prints until it exits or is stopped. */
  launchWithOutput(appId: string, onLine: (line: string) => void, options?: LaunchOptions): ToolProcess;
  /** Sends the app on screen to the background, as leaving it does; it keeps running. */
  sendToBackground(signal?: AbortSignal): Promise<void>;
  /** Quits the app; fails when it isn't running. */
  terminate(appId: string): Promise<void>;
  /** One PNG of the screen as it is now, not waiting for it to settle. */
  captureScreen(signal?: AbortSignal): Promise<Uint8Array>;
  /** Shuts it down if it is up, keeping it for the next run. */
  shutDown(): Promise<void>;
}
