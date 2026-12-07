/** The app built for a device: where its build is, and the app's id. */
export interface BuiltApp {
  appPath: string;
  /** The app's id on the device, such as its bundle id. */
  appId: string;
  /** @deprecated Use `appId`. */
  bundleId: string;
}

/** Finds the app in a folder and builds it for the runner's device. */
export interface AppBuilder<App> {
  /** The app in `folder`; fails with a plain message when there is none, or several. */
  find(folder: string, signal?: AbortSignal): Promise<App>;
  /** Builds it into the runner's cache, so the next build is incremental. */
  build(app: App, signal?: AbortSignal): Promise<BuiltApp>;
}
