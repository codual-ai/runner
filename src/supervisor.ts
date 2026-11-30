import { accessSync, constants } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** How long a stopped tool has to exit before it is killed. */
export const STOP_GRACE_MS = 3_000;
/** Sent to a supervisor to kill its tool at once, without the grace period. */
export const KILL_NOW = "SIGUSR2";

const SUPERVISOR = fileURLToPath(new URL("./supervisor-process.cjs", import.meta.url));
const NODE = /^node(\.exe)?$/;
const NO_NODE =
  "The runner needs Node.js on the PATH to supervise the tools it starts. Install Node.js 22.12 or later.";

let node: string | undefined;

/** This process's own node, or else the first `node` on the PATH when it runs inside another program. */
function nodeBinary(): string {
  node ??= NODE.test(path.basename(process.execPath)) ? process.execPath : nodeOnPath();
  return node;
}

function nodeOnPath(): string {
  for (const folder of (process.env.PATH ?? "").split(path.delimiter).filter((entry) => entry !== "")) {
    const candidate = path.join(folder, "node");
    try {
      accessSync(candidate, constants.X_OK);
      return candidate;
    } catch {
      // Not in this folder; try the next.
    }
  }
  throw new Error(NO_NODE);
}

/**
 * The command that runs `tool` under the supervisor, which stops it and everything it started when this process
 * ends; its stdin must be a pipe from this process.
 */
export function supervised(tool: string, args: readonly string[]): { command: string; args: string[] } {
  return { command: nodeBinary(), args: [SUPERVISOR, String(STOP_GRACE_MS), KILL_NOW, tool, ...args] };
}
