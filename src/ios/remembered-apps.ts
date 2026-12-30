// The apps found before in this process, so opening a folder again doesn't ask Xcode for its schemes again. One is
// looked up again once a project or workspace it may come from changes, or after its build fails.

import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileStampLines } from "./file-stamp.js";
import { type IosApp, projectFolderIn } from "./find-app.js";

const CONTAINER = /\.(xcodeproj|xcworkspace)$/;
/** What Xcode rewrites as someone uses it, such as which file is open; it says nothing about the schemes. */
const USER_STATE_FILE = /\.xcuserstate$/;
/** A project a workspace names: by its full path, or by its path from the workspace's folder. */
const WORKSPACE_PROJECT = /location\s*=\s*"(absolute|group|container):([^"]+\.xcodeproj)"/g;

/** What an app is looked up with: its folder, the folder its project may be in instead, and the packages' place. */
interface Lookup {
  folder: string;
  projectFolder: string;
  packagesRoot: string;
}

const remembered = new Map<string, { app: IosApp; projectsStamp: string }>();

/** The app found before with `lookup` while its projects are unchanged; otherwise the one `find` finds. */
export async function rememberedApp(lookup: Lookup, find: () => Promise<IosApp>): Promise<IosApp> {
  // The folders as given, and where they're relative to, since the app found keeps them as given.
  const key = JSON.stringify([process.cwd(), lookup.folder, lookup.projectFolder, lookup.packagesRoot]);
  // Stamped before looking, so a change made meanwhile is seen next time.
  const projectsStamp = await stampOfProjects(lookup).catch(() => undefined);
  const known = remembered.get(key);
  // Copies, so a caller changing its app never changes the one remembered.
  if (known !== undefined && known.projectsStamp === projectsStamp) return structuredClone(known.app);
  const app = await find();
  if (projectsStamp === undefined) remembered.delete(key);
  else remembered.set(key, { app: structuredClone(app), projectsStamp });
  return app;
}

/** Forgets every app found in `folder`, so the next open looks it up again. */
export function forgetApp(folder: string): void {
  const absolute = path.resolve(folder);
  for (const [key, { app }] of remembered) if (path.resolve(app.folder) === absolute) remembered.delete(key);
}

/**
 * A digest of each project and workspace in the app's folder and its project folder, and each project a workspace
 * names: every file's path, size and times. Fails for a project folder outside the app's folder, or a named project
 * that can't be read, so nothing is remembered.
 */
async function stampOfProjects({ folder, projectFolder }: Lookup): Promise<string> {
  const containers = [
    ...(await containersIn(folder)),
    ...(await containersIn(projectFolderIn(folder, projectFolder))),
  ];
  const named = await Promise.all(
    containers.filter((name) => name.endsWith(".xcworkspace")).map(projectsNamedIn),
  );
  const lines: string[] = [];
  for (const container of [...containers, ...named.flat()])
    lines.push(container, ...(await fileStampLines(container, USER_STATE_FILE)));
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}

async function containersIn(folder: string): Promise<string[]> {
  const names = await readdir(folder).catch(() => []);
  return names
    .filter((name) => CONTAINER.test(name))
    .sort()
    .map((name) => path.resolve(folder, name));
}

/** The projects `workspace` names, by where they are; any it names otherwise can't be read, so isn't remembered. */
async function projectsNamedIn(workspace: string): Promise<string[]> {
  const contents = await readFile(path.join(workspace, "contents.xcworkspacedata"), "utf8").catch(() => "");
  return [...contents.matchAll(WORKSPACE_PROJECT)].map(([, kind, project = ""]) =>
    kind === "absolute" ? project : path.resolve(path.dirname(workspace), project),
  );
}
