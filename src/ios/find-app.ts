import { readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { hasCode } from "../has-code.js";
import { runTool } from "../run-tool.js";

/** An iOS app's Xcode container and the scheme that builds it. */
export interface IosApp {
  folder: string;
  container: { kind: "project" | "workspace"; path: string };
  scheme: string;
}

const LIST_TIMEOUT_MS = 120_000;
const listSchema = z.union([
  z.object({ project: z.object({ schemes: z.array(z.string()) }) }),
  z.object({ workspace: z.object({ schemes: z.array(z.string()) }) }),
]);

/**
 * Finds the app in `folder`: its one workspace (or else its one project), and the scheme to build. When `folder` has
 * neither, looks in its `ios` folder, where cross-platform apps keep their iOS app; `folder` stays the app's.
 */
export async function findApp(folder: string, signal?: AbortSignal): Promise<IosApp> {
  const container = await findContainer(folder);
  const listed = listSchema.parse(
    JSON.parse(await runTool("xcodebuild", listArgs(container), LIST_TIMEOUT_MS, signal)),
  );
  const schemes = "project" in listed ? listed.project.schemes : listed.workspace.schemes;
  return { folder, container, scheme: pickScheme(schemes, path.parse(container.path).name) };
}

async function findContainer(folder: string): Promise<IosApp["container"]> {
  const found = containerIn(folder, await readdir(folder)) ?? (await containerInIosFolder(folder));
  if (found !== undefined) return found;
  throw new Error(
    "There's no app in this folder or its ios folder: no .xcodeproj or .xcworkspace. Run this in your mobile app's folder.",
  );
}

async function containerInIosFolder(folder: string): Promise<IosApp["container"] | undefined> {
  const iosFolder = path.join(folder, "ios");
  const names = await readdir(iosFolder).catch((error: unknown) => {
    if (isMissingFolder(error)) return undefined;
    throw error;
  });
  return names === undefined ? undefined : containerIn(iosFolder, names);
}

/** No `ios` folder, or an `ios` file in its place; any other error, such as no permission, is the user's to see. */
const isMissingFolder = (error: unknown) => hasCode(error, "ENOENT") || hasCode(error, "ENOTDIR");

/** The folder's one workspace, or else its one project; none when it has neither. */
function containerIn(folder: string, names: readonly string[]): IosApp["container"] | undefined {
  const workspaces = names.filter((name) => name.endsWith(".xcworkspace"));
  if (workspaces.length > 0) return { kind: "workspace", path: path.join(folder, onlyOne(workspaces)) };
  const projects = names.filter((name) => name.endsWith(".xcodeproj"));
  if (projects.length > 0) return { kind: "project", path: path.join(folder, onlyOne(projects)) };
  return undefined;
}

function onlyOne(names: readonly string[]): string {
  const [only, ...others] = names;
  if (only === undefined || others.length > 0) {
    throw new Error(`Found ${names.join(", ")}. Run this in a folder with just one.`);
  }
  return only;
}

const listArgs = (container: IosApp["container"]) => ["-list", "-json", `-${container.kind}`, container.path];

/** The only scheme, or the one named like the project when there are several. */
export function pickScheme(schemes: readonly string[], projectName: string): string {
  const [only, ...others] = schemes;
  if (only === undefined) throw new Error("The app has no scheme. Open it in Xcode once to create one.");
  if (others.length === 0) return only;
  if (schemes.includes(projectName)) return projectName;
  throw new Error(`Couldn't tell which scheme builds the app: ${schemes.join(", ")}.`);
}
