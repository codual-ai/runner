import path from "node:path";
import type { AppBuilder } from "../app-builder.js";
import { environmentWithout } from "../environment.js";
import type { Owner } from "../owner.js";
import { build } from "./build.js";
import { DEFAULT_PROJECT_FOLDER, findApp, type IosApp } from "./find-app.js";
import { usableSharedPackages } from "./packages.js";
import { forgetApp, rememberedApp } from "./remembered-apps.js";

/**
 * Finds the Xcode project in a folder, remembering it while its projects are unchanged, and builds its app for the
 * simulator, into the owner's cache. Pinned Swift packages are kept in the cache too, shared by every build there.
 */
export function xcodeBuilder(owner: Pick<Owner, "cacheDir" | "secretVariables">): AppBuilder<IosApp> {
  const packagesRoot = path.join(owner.cacheDir, "packages");
  return {
    find: async (folder, signal, options) => {
      const projectFolder = options?.projectFolder ?? DEFAULT_PROJECT_FOLDER;
      const environment = environmentWithout(owner.secretVariables);
      signal?.throwIfAborted();
      return rememberedApp({ folder, projectFolder, packagesRoot }, () =>
        findApp(folder, signal, options, environment, packagesRoot),
      );
    },
    build: async (app, signal, options) => {
      const packagesDir = await usableSharedPackages(packagesRoot, app.container, app.packagesDir);
      // Found again next time, which checks its shared packages out anew.
      if (packagesDir !== app.packagesDir) forgetApp(app.folder);
      try {
        return await build({ ...app, packagesDir }, owner, signal, options);
      } catch (error) {
        // Found again next time, in case its scheme is why.
        forgetApp(app.folder);
        throw error;
      }
    },
  };
}
