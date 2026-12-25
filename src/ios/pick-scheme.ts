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

const settingsSchema = z.array(
  z.object({
    buildSettings: z.object({
      WRAPPER_EXTENSION: z.string().optional(),
      SUPPORTED_PLATFORMS: z.string().optional(),
    }),
  }),
);

/**
 * The scheme to build: the first candidate that builds an app for the phone simulator, checked one at a time so the
 * usual case reads one scheme's settings. The candidates are the only scheme, or else the one named like the project
 * and then the others whose names start with the project's, such as a phone app's scheme beside a desktop app's.
 */
export async function pickScheme(
  schemes: readonly string[],
  projectName: string,
  buildsSimulatorApp: SimulatorCheck,
): Promise<string> {
  if (schemes.length === 0) throw new Error("The app has no scheme. Open it in Xcode once to create one.");
  const candidates = candidatesFor(schemes, projectName);
  if (candidates.length === 0)
    throw new Error(`Couldn't tell which scheme builds the app: ${schemes.join(", ")}.`);
  for (const scheme of candidates) if (await buildsSimulatorApp(scheme)) return scheme;
  throw new Error(
    `No scheme builds an app that runs on the iOS Simulator; checked ${candidates.join(", ")}. ` +
      "Add a scheme that builds your phone app.",
  );
}

/** The schemes worth checking, most likely first. */
function candidatesFor(schemes: readonly string[], projectName: string): string[] {
  if (schemes.length === 1) return [...schemes];
  const namedLikeProject = schemes.filter((scheme) => scheme === projectName);
  const startingLikeProject = schemes.filter(
    (scheme) => scheme !== projectName && scheme.startsWith(projectName),
  );
  return [...namedLikeProject, ...startingLikeProject];
}

/**
 * Checks a scheme by its build settings. The first target a scheme builds is the one it's for: an extension's scheme
 * lists its host app after it, so it doesn't count as the app's.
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
    const [main] = settingsSchema.parse(JSON.parse(text));
    return main !== undefined && isSimulatorApp(main.buildSettings);
  };
}

function isSimulatorApp(settings: z.infer<typeof settingsSchema>[number]["buildSettings"]): boolean {
  const platforms = settings.SUPPORTED_PLATFORMS?.split(" ") ?? [];
  return settings.WRAPPER_EXTENSION === "app" && platforms.includes(SIMULATOR_PLATFORM);
}
