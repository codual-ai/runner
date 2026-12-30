/** The app built for a device: where its build is, and the app's id. */
export interface BuiltApp {
  appPath: string;
  /** The app's id on the device, such as its bundle id. */
  appId: string;
  /** @deprecated Use `appId`. */
  bundleId: string;
}

export interface FindOptions {
  /**
   * The folder inside the app's folder that holds the platform's project, looked in when the app's folder has none,
   * such as `iosApp` or `ios/App`; `ios` for iOS unless given.
   */
  projectFolder?: string | undefined;
}

export interface BuildOptions {
  /**
   * A fingerprint of everything the build reads that the caller may change, such as the code and build variables.
   * When the last good build in the same build folder had the same one and its app is untouched, that app is used
   * without building. Leave it out to always build.
   */
  sourceStamp?: string | undefined;
}

/** Finds the app in a folder and builds it for the runner's device. */
export interface AppBuilder<App> {
  /** The app in `folder`, or in its project folder; fails with a plain message when there is none, or several. */
  find(folder: string, signal?: AbortSignal, options?: FindOptions): Promise<App>;
  /** Builds it into the runner's cache, so the next build is incremental. */
  build(app: App, signal?: AbortSignal, options?: BuildOptions): Promise<BuiltApp>;
}
