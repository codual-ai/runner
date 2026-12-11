import { homedir } from "node:os";
import path from "node:path";

/** The tool a runner works for, such as Constellation or Replay, and what it owns. */
export interface Owner {
  /** The tool's name, as messages show it. */
  name: string;
  /** The only simulator the runner boots, changes or shuts down. */
  simulatorName: string;
  /** Where builds and the UI-test helper live. */
  cacheDir: string;
  /** Variables kept out of app builds. */
  secretVariables: readonly string[];
  /** Held while a run uses the simulator; at one place per simulator, whatever the cache folder. */
  lockFile: string;
  /** Records which simulator the runner created, so it never takes another by its name; beside the lock. */
  simulatorRecord: string;
}

const NAME = /^[A-Za-z][A-Za-z0-9]*$/;

/** What the tool `name` owns. Names differing only in case own the same simulator, cache and lock. */
export function ownerFor(
  name: string,
  cacheDir: string | undefined,
  secretVariables: readonly string[] = [],
): Owner {
  if (!NAME.test(name)) throw new Error(`A runner's name is letters and digits, not "${name}".`);
  const caches = path.join(homedir(), "Library", "Caches");
  const key = name.toLowerCase();
  return {
    name,
    simulatorName: `Codual ${name} iPhone`,
    cacheDir: cacheDir ?? path.join(caches, `codual-${key}`),
    secretVariables,
    lockFile: path.join(caches, "codual-runner", "locks", `${key}.lock`),
    simulatorRecord: path.join(caches, "codual-runner", "simulators", `${key}.json`),
  };
}
