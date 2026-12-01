import { openSimulator, type Simulator } from "./open-simulator.js";
import { ownerFor } from "./owner.js";
import { type OpenOptions, openApp, type RunningApp } from "./running-app.js";

export interface RunnerOptions {
  /** The tool's name, in letters and digits; it names the simulator, the cache folder and the busy message. */
  name: string;
  /** Where builds live; by default ~/Library/Caches/codual-<name>. */
  cacheDir?: string | undefined;
  /** Variables of this process that app builds don't see, since Xcode saves a build's environment to disk. */
  secretVariables?: readonly string[];
}

/** Builds apps and runs them on one tool's own simulator. */
export interface Runner {
  /** The only simulator this runner boots, changes or shuts down: "Codual <name> iPhone". */
  simulatorName: string;
  /** Claims the runner's simulator for this process, creating it the first time; fails while another run holds it. */
  openSimulator(signal?: AbortSignal): Promise<Simulator>;
  /** Builds the app in `folder`, launches it and starts the UI-test helper, holding the simulator until closed. */
  openApp(folder: string, options?: OpenOptions): Promise<RunningApp>;
}

export function createRunner({ name, cacheDir, secretVariables }: RunnerOptions): Runner {
  const owner = ownerFor(name, cacheDir, secretVariables);
  return {
    simulatorName: owner.simulatorName,
    openSimulator: (signal) => openSimulator(owner, signal),
    openApp: (folder, options) => openApp(owner, folder, options),
  };
}
