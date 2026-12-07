import type { AppBuilder } from "../app-builder.js";
import type { Owner } from "../owner.js";
import { build } from "./build.js";
import { findApp, type IosApp } from "./find-app.js";

/** Finds the Xcode project in a folder and builds its app for the simulator, into the owner's cache. */
export function xcodeBuilder(owner: Pick<Owner, "cacheDir" | "secretVariables">): AppBuilder<IosApp> {
  return {
    find: findApp,
    build: (app, signal) => build(app, owner, signal),
  };
}
