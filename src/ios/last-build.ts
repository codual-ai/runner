// The last good build in a build folder: what it was built from and the app it made. The same build again is skipped
// while that app is just as the build left it; anything in doubt builds.

import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { BuiltApp } from "../app-builder.js";
import { fileStampLines } from "./file-stamp.js";

const RECORD_FILE = "codual-last-build.json";

const recordSchema = z.object({
  sourceStamp: z.string(),
  buildArgs: z.array(z.string()),
  built: z.object({ appPath: z.string(), appId: z.string(), bundleId: z.string() }),
  appStamp: z.string(),
});
type LastBuild = z.infer<typeof recordSchema>;
type BuildKey = Pick<LastBuild, "sourceStamp" | "buildArgs">;

/** The app the last good build in `buildFolder` made, when it was built for `key` and is untouched since. */
export async function reusableBuild(buildFolder: string, key: BuildKey): Promise<BuiltApp | undefined> {
  const last = await readLastBuild(buildFolder);
  if (last === undefined || !isSameKey(last, key)) return undefined;
  const appStamp = await stampOf(last.built.appPath).catch(() => undefined);
  return appStamp === last.appStamp ? last.built : undefined;
}

/** Forgets the last build before a new one starts, so a build that fails or stops is never reused. */
export async function forgetLastBuild(buildFolder: string): Promise<void> {
  await rm(path.join(buildFolder, RECORD_FILE), { force: true });
}

export async function recordLastBuild(buildFolder: string, key: BuildKey, built: BuiltApp): Promise<void> {
  const record: LastBuild = { ...key, built, appStamp: await stampOf(built.appPath) };
  await mkdir(buildFolder, { recursive: true });
  await writeFile(path.join(buildFolder, RECORD_FILE), JSON.stringify(record));
}

async function readLastBuild(buildFolder: string): Promise<LastBuild | undefined> {
  try {
    return recordSchema.parse(JSON.parse(await readFile(path.join(buildFolder, RECORD_FILE), "utf8")));
  } catch {
    return undefined;
  }
}

const isSameKey = (last: LastBuild, key: BuildKey) =>
  last.sourceStamp === key.sourceStamp && JSON.stringify(last.buildArgs) === JSON.stringify(key.buildArgs);

/** A digest of the app's files, which any later write into the app changes. */
async function stampOf(appPath: string): Promise<string> {
  return createHash("sha256")
    .update((await fileStampLines(appPath)).join("\n"))
    .digest("hex");
}
