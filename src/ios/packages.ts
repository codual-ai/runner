// Swift packages kept in the cache rather than each build folder, so every copy of an app checks them out once. Apps
// pinning the same versions share a folder; two first checkouts into one folder break each other, so they take turns.

import { createHash } from "node:crypto";
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { waitForLock } from "../lock.js";
import type { SchemeContainer } from "./pick-scheme.js";

const PINS_DIGEST_LENGTH = 12;
/** Written once a checkout has filled the folder; after it, xcodebuild only reads the folder. */
const READY_FILE = "codual-ready";
const LOCK_FILE = "codual-checkout.lock";

/**
 * What tells xcodebuild where the app's Swift packages are: nothing for its build folder. A shared folder only holds
 * the versions it's named after, so xcodebuild fails rather than check others out there.
 */
export const packagesArgs = (packagesDir: string | undefined): string[] =>
  packagesDir === undefined
    ? []
    : ["-clonedSourcePackagesDirPath", packagesDir, "-onlyUsePackageVersionsFromResolvedFile"];

/**
 * The folder in `packagesRoot` for the versions `container` pins. None for an app that pins none, whose packages may
 * be any version: they stay in its build folder.
 */
export async function sharedPackagesFolder(
  packagesRoot: string,
  container: SchemeContainer,
): Promise<string | undefined> {
  const pins = await readFile(pinsFile(container)).catch(() => undefined);
  if (pins === undefined || pins.length === 0) return undefined;
  const digest = createHash("sha256").update(pins).digest("hex").slice(0, PINS_DIGEST_LENGTH);
  return path.join(packagesRoot, digest);
}

/**
 * `packagesDir` while it's filled and still named after the versions `container` pins; otherwise none, so the build
 * keeps its packages in its build folder. Only finding the app checks packages out into a shared folder.
 */
export async function usableSharedPackages(
  packagesRoot: string,
  container: SchemeContainer,
  packagesDir: string | undefined,
): Promise<string | undefined> {
  if (packagesDir === undefined) return undefined;
  const isCurrent = (await sharedPackagesFolder(packagesRoot, container)) === packagesDir;
  return isCurrent && (await isReady(packagesDir)) ? packagesDir : undefined;
}

/** Where Xcode keeps the versions a project or workspace pins. */
const pinsFile = ({ kind, path: containerPath }: SchemeContainer) =>
  kind === "project"
    ? path.join(containerPath, "project.xcworkspace", "xcshareddata", "swiftpm", "Package.resolved")
    : path.join(containerPath, "xcshareddata", "swiftpm", "Package.resolved");

/**
 * Runs `checkOut`, which checks packages out into `folder`: one at a time until one has filled it, then freely.
 * Calls `onCheckingOut` as a checkout into a folder not yet filled starts.
 */
export async function withPackagesIn<T>(
  folder: string,
  checkOut: () => Promise<T>,
  signal?: AbortSignal,
  onCheckingOut?: () => void,
): Promise<T> {
  if (await isReady(folder)) return checkOut();
  await mkdir(folder, { recursive: true });
  const release = await waitForLock(path.join(folder, LOCK_FILE), signal);
  try {
    // Another checkout may have filled it while this one waited.
    if (onCheckingOut !== undefined && !(await isReady(folder))) onCheckingOut();
    const result = await checkOut();
    await writeFile(path.join(folder, READY_FILE), "");
    return result;
  } finally {
    await release();
  }
}

const isReady = (folder: string) =>
  access(path.join(folder, READY_FILE)).then(
    () => true,
    () => false,
  );
