import { createHash } from "node:crypto";
import path from "node:path";
import { z } from "zod";
import type { BuildOptions, BuiltApp } from "../app-builder.js";
import { environmentWithout } from "../environment.js";
import { waitForLock } from "../lock.js";
import type { StepOptions } from "../open-steps.js";
import type { Owner } from "../owner.js";
import { runTool } from "../run-tool.js";
import type { IosApp } from "./find-app.js";
import { forgetLastBuild, recordLastBuild, reusableBuild } from "./last-build.js";
import { packagesArgs } from "./packages.js";

export const SIMULATOR_DESTINATION = "generic/platform=iOS Simulator";

const BUILD_TIMEOUT_MS = 30 * 60_000;
const SETTINGS_TIMEOUT_MS = 120_000;
const FOLDER_DIGEST_LENGTH = 12;
const BUILD_LOCK_FILE = "codual-build.lock";

const settingsSchema = z.array(
  z.object({
    buildSettings: z.object({
      WRAPPER_EXTENSION: z.string().optional(),
      TARGET_BUILD_DIR: z.string(),
      FULL_PRODUCT_NAME: z.string(),
      PRODUCT_BUNDLE_IDENTIFIER: z.string().optional(),
    }),
  }),
);

/**
 * Builds the app for the simulator into its own folder in the owner's cache, kept so the next build is incremental.
 * Its build scripts see this process's environment, apart from the owner's secret variables. With `sourceStamp`, the
 * last good build's app is used again when it had the same stamp and arguments and is untouched since. Reports
 * `compile` as a build starts, once any other build in the folder has finished; never when the last one is reused.
 */
export async function build(
  app: IosApp,
  { cacheDir, secretVariables }: Pick<Owner, "cacheDir" | "secretVariables">,
  signal?: AbortSignal,
  { sourceStamp, onStep }: BuildOptions & StepOptions = {},
): Promise<BuiltApp> {
  const derivedData = derivedDataFor(cacheDir, app.folder);
  const target = targetArgs(app, derivedData);
  const key = sourceStamp === undefined ? undefined : { sourceStamp, buildArgs: target };
  // One build at a time in a folder, so a record never describes another build's app.
  const release = await waitForLock(path.join(derivedData, BUILD_LOCK_FILE), signal);
  try {
    const reused = key === undefined ? undefined : await reusableBuild(derivedData, key);
    if (reused !== undefined) return reused;
    await forgetLastBuild(derivedData);
    onStep?.("compile");
    const built = await buildAndRead(target, environmentWithout(secretVariables), signal);
    if (key !== undefined) await recordLastBuild(derivedData, key, built);
    return built;
  } finally {
    await release();
  }
}

/** Builds `target`, then reads where the build put the app. */
async function buildAndRead(target: string[], environment: NodeJS.ProcessEnv, signal?: AbortSignal) {
  await runTool("xcodebuild", ["build", ...target, "-quiet"], BUILD_TIMEOUT_MS, signal, environment);
  const settingsText = await runTool(
    "xcodebuild",
    ["-showBuildSettings", "-json", ...target],
    SETTINGS_TIMEOUT_MS,
    signal,
    environment,
  );
  return builtApp(settingsSchema.parse(JSON.parse(settingsText)));
}

/** What xcodebuild builds, and where: the scheme's Debug build for the simulator in `derivedData`. */
export function targetArgs(app: IosApp, derivedData: string): string[] {
  const { kind, path: containerPath } = app.container;
  const configuration = ["-scheme", app.scheme, "-configuration", "Debug"];
  return [
    `-${kind}`,
    containerPath,
    ...configuration,
    "-destination",
    SIMULATOR_DESTINATION,
    "-derivedDataPath",
    derivedData,
    ...packagesArgs(app.packagesDir),
  ];
}

/** One build folder per app folder, named so two apps called the same never share it. */
export function derivedDataFor(cacheDir: string, folder: string): string {
  const absolute = path.resolve(folder);
  const digest = createHash("sha256").update(absolute).digest("hex").slice(0, FOLDER_DIGEST_LENGTH);
  return path.join(cacheDir, "builds", `${path.basename(absolute)}-${digest}`);
}

/** The one app the scheme builds, read from its build settings rather than whatever the folder holds. */
export function builtApp(targets: z.infer<typeof settingsSchema>): BuiltApp {
  const apps = targets
    .map((target) => target.buildSettings)
    .filter((settings) => settings.WRAPPER_EXTENSION === "app");
  const [only, ...others] = apps;
  if (only === undefined)
    throw new Error("The scheme builds no app. Pick a scheme that builds your mobile app.");
  if (others.length > 0) {
    const names = apps.map((settings) => settings.FULL_PRODUCT_NAME).join(", ");
    throw new Error(`The scheme builds several apps (${names}). Pick a scheme that builds one.`);
  }
  if (only.PRODUCT_BUNDLE_IDENTIFIER === undefined)
    throw new Error(`${only.FULL_PRODUCT_NAME} has no bundle id.`);
  return {
    appPath: path.join(only.TARGET_BUILD_DIR, only.FULL_PRODUCT_NAME),
    appId: only.PRODUCT_BUNDLE_IDENTIFIER,
    bundleId: only.PRODUCT_BUNDLE_IDENTIFIER,
  };
}
