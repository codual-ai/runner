import { readdir } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { FindOptions } from "../app-builder.js";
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

// Where cross-platform apps keep their iOS app.
const DEFAULT_PROJECT_FOLDER = "ios";

/**
 * Finds the app in `folder`: its one workspace (or else its one project), and the scheme to build. When `folder` has
 * neither, looks in its project folder, `ios` unless given; `folder` stays the app's. Fails for a project folder
 * outside `folder`.
 */
export async function findApp(
  folder: string,
  signal?: AbortSignal,
  { projectFolder = DEFAULT_PROJECT_FOLDER }: FindOptions = {},
): Promise<IosApp> {
  const container = await findContainer(folder, projectFolderIn(folder, projectFolder));
  const listed = listSchema.parse(
    JSON.parse(await runTool("xcodebuild", listArgs(container), LIST_TIMEOUT_MS, signal)),
  );
  const schemes = "project" in listed ? listed.project.schemes : listed.workspace.schemes;
  return { folder, container, scheme: pickScheme(schemes, path.parse(container.path).name) };
}

/** The project folder's path; fails when it isn't a folder inside `folder`. */
function projectFolderIn(folder: string, projectFolder: string): string {
  const inside = path.resolve(folder, projectFolder);
  const relative = path.relative(path.resolve(folder), inside);
  if (relative === "" || relative.split(path.sep)[0] === ".." || path.isAbsolute(relative))
    throw new Error("The project folder has to be a folder inside the app's folder, such as ios.");
  return inside;
}

async function findContainer(folder: string, projectFolder: string): Promise<IosApp["container"]> {
  const found =
    containerIn(folder, await readFolder(folder)) ?? (await containerInProjectFolder(projectFolder));
  if (found !== undefined) return found;
  const name = path.relative(path.resolve(folder), projectFolder);
  throw new Error(
    `There's no app in this folder or its ${name} folder: no .xcodeproj or .xcworkspace. Run this in your mobile app's folder.`,
  );
}

/** The app folder's names; fails plainly when there's no folder at that path, such as for a mistyped one. */
async function readFolder(folder: string): Promise<string[]> {
  try {
    return await readdir(folder);
  } catch (error) {
    if (isMissingFolder(error))
      throw new Error(`There's no folder at ${folder}. Check the path to your app.`);
    throw error;
  }
}

async function containerInProjectFolder(projectFolder: string): Promise<IosApp["container"] | undefined> {
  const names = await readdir(projectFolder).catch((error: unknown) => {
    if (isMissingFolder(error)) return undefined;
    throw error;
  });
  return names === undefined ? undefined : containerIn(projectFolder, names);
}

/** No project folder, or a file in its place; any other error, such as no permission, is the user's to see. */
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
