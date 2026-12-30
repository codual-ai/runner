import path from "node:path";
import type { AppBuilder } from "../app-builder.js";
import { environmentWithout } from "../environment.js";
import type { Owner } from "../owner.js";
import { build } from "./build.js";
import { findApp, type IosApp } from "./find-app.js";
import { usableSharedPackages } from "./packages.js";

/**
 * Finds the Xcode project in a folder and builds its app for the simulator, into the owner's cache. Pinned Swift
 * packages are kept in the cache too, shared by every build there.
 */
export function xcodeBuilder(owner: Pick<Owner, "cacheDir" | "secretVariables">): AppBuilder<IosApp> {
  const packagesRoot = path.join(owner.cacheDir, "packages");
  return {
    find: (folder, signal, options) =>
      findApp(folder, signal, options, environmentWithout(owner.secretVariables), packagesRoot),
    build: async (app, signal, options) => {
      const packagesDir = await usableSharedPackages(packagesRoot, app.container, app.packagesDir);
      return build({ ...app, packagesDir }, owner, signal, options);
    },
  };
}
