import { z } from "zod";
import { runTool } from "../run-tool.js";

/** The Xcode container whose schemes are checked. */
export interface SchemeContainer {
  kind: "project" | "workspace";
  path: string;
}

/** Whether the scheme builds an app that runs on the phone simulator. */
export type SimulatorCheck = (scheme: string) => Promise<boolean>;

const SETTINGS_TIMEOUT_MS = 120_000;
const SIMULATOR_PLATFORM = "iphonesimulator";
// An app, or an extension that runs inside one; frameworks and libraries a scheme builds first don't count.
const RUNNABLE_WRAPPERS = ["app", "appex"];

const settingsSchema = z.array(
  z.object({
    buildSettings: z.object({
      WRAPPER_EXTENSION: z.string().optional(),
      SUPPORTED_PLATFORMS: z.string().optional(),
    }),
  }),
);
type TargetSettings = z.infer<typeof settingsSchema>[number]["buildSettings"];

/**
 * The scheme to build: one that builds an app for the phone simulator. The only scheme, or else the one named like
 * the project, is checked first, so the usual case reads one scheme's settings. Failing that, the schemes whose names
 * start with the project's are checked, such as a phone app's scheme beside a desktop app's; exactly one must qualify.
 */
export async function pickScheme(
  schemes: readonly string[],
  projectName: string,
  buildsSimulatorApp: SimulatorCheck,
): Promise<string> {
  if (schemes.length === 0) throw new Error("The app has no scheme. Open it in Xcode once to create one.");
  const usual = schemes.length === 1 ? schemes[0] : schemes.find((scheme) => scheme === projectName);
  const namedAfterProject = schemes.filter((scheme) => scheme !== usual && scheme.startsWith(projectName));
  if (usual === undefined && namedAfterProject.length === 0)
    throw new Error(`Couldn't tell which scheme builds the app: ${schemes.join(", ")}.`);
  if (usual !== undefined && (await buildsSimulatorApp(usual))) return usual;
  const qualifying = await filterInOrder(namedAfterProject, buildsSimulatorApp);
  const [picked, ...alsoQualifying] = qualifying;
  if (picked !== undefined && alsoQualifying.length === 0) return picked;
  if (picked !== undefined)
    throw new Error(`Couldn't tell which scheme builds the phone app: ${qualifying.join(", ")}.`);
  const checked = usual === undefined ? namedAfterProject : [usual, ...namedAfterProject];
  throw new Error(`Found no scheme that builds an app for the iOS Simulator; checked ${checked.join(", ")}.`);
}

/** The schemes that pass `check`, checked one after another rather than all at once. */
async function filterInOrder(schemes: readonly string[], check: SimulatorCheck): Promise<string[]> {
  const passing: string[] = [];
  for (const scheme of schemes) if (await check(scheme)) passing.push(scheme);
  return passing;
}

/**
 * Checks a scheme by its build settings: the first app or app extension it builds is the one it's for, and must be
 * an app that supports the simulator. An extension's scheme lists its host app after it, so it isn't the app's.
 */
export function simulatorCheck(
  { kind, path }: SchemeContainer,
  environment: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): SimulatorCheck {
  return async (scheme) => {
    const args = [
      "-showBuildSettings",
      "-json",
      "-scheme",
      scheme,
      `-${kind}`,
      path,
      "-configuration",
      "Debug",
    ];
    const text = await runTool("xcodebuild", args, SETTINGS_TIMEOUT_MS, signal, environment);
    const targets = settingsSchema.parse(JSON.parse(text)).map((target) => target.buildSettings);
    const main = targets.find((settings) => RUNNABLE_WRAPPERS.includes(settings.WRAPPER_EXTENSION ?? ""));
    return main !== undefined && isSimulatorApp(main);
  };
}

function isSimulatorApp(settings: TargetSettings): boolean {
  const platforms = settings.SUPPORTED_PLATFORMS?.split(" ") ?? [];
  return settings.WRAPPER_EXTENSION === "app" && platforms.includes(SIMULATOR_PLATFORM);
}
