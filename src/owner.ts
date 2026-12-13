import { homedir } from "node:os";
import path from "node:path";

/** The tool a runner works for, such as Constellation or Replay, and what it owns. */
export interface Owner {
  /** The tool's name, as messages show it. */
  name: string;
  /** The only simulator the runner boots, changes or shuts down. */
  simulatorName: string;
  /** The iPhone model the simulator is, such as "iPhone 17 Pro"; an iPhone 16 when not given. */
  model?: string;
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
/** "iPhone", then its model in letters, digits, spaces and brackets, such as "iPhone SE (3rd generation)". */
const MODEL = /^iPhone [A-Za-z0-9 ()]+$/;
/** The model a runner uses when none is chosen; its simulator keeps the name it had before models could be. */
export const DEFAULT_MODEL = "iPhone 16";

/**
 * What the tool `name` owns on `model`. Names differing only in case own the same simulator, cache and lock. Each
 * model is its own simulator; all share the tool's one lock and build cache, so switching models reuses builds.
 */
export function ownerFor(
  name: string,
  cacheDir: string | undefined,
  secretVariables: readonly string[] = [],
  model = DEFAULT_MODEL,
): Owner {
  if (!NAME.test(name)) throw new Error(`A runner's name is letters and digits, not "${name}".`);
  if (!MODEL.test(model))
    throw new Error(`A runner's model is an iPhone, such as "iPhone 17 Pro", not "${model}".`);
  const caches = path.join(homedir(), "Library", "Caches");
  const isDefault = model === DEFAULT_MODEL;
  const key = name.toLowerCase();
  const simulatorKey = isDefault
    ? key
    : [
        key,
        ...model
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .filter(Boolean),
      ].join("-");
  return {
    name,
    simulatorName: isDefault ? `Codual ${name} iPhone` : `Codual ${name} ${model}`,
    model,
    cacheDir: cacheDir ?? path.join(caches, `codual-${key}`),
    secretVariables,
    lockFile: path.join(caches, "codual-runner", "locks", `${key}.lock`),
    simulatorRecord: path.join(caches, "codual-runner", "simulators", `${simulatorKey}.json`),
  };
}
