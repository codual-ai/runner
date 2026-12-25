import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { setAwakeTimeout } from "./clock.js";
import { supervised } from "./supervisor.js";

const execFileAsync = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * Runs a command line tool under the supervisor and returns what it printed. A failure names the tool and keeps its
 * last words; a tool that isn't installed says how to get Xcode's; a timeout says so; an abort stops the tool and
 * rejects with the signal's reason. It runs with `environment`, or with this process's own.
 */
export async function runTool(
  tool: string,
  args: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<string> {
  signal?.throwIfAborted();
  const supervisor = supervised(tool, args);
  const running = execFileAsync(supervisor.command, supervisor.args, {
    maxBuffer: MAX_OUTPUT_BYTES,
    env: environment,
  });
  // SIGTERM reaches the supervisor, which stops the tool's whole process group; the result waits until it has.
  const stop = () => running.child.kill("SIGTERM");
  let hasTimedOut = false;
  const cancelTimeout = setAwakeTimeout(() => {
    hasTimedOut = true;
    stop();
  }, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  const result = await running.then(
    ({ stdout }) => ({ ok: true as const, stdout }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  cancelTimeout();
  signal?.removeEventListener("abort", stop);
  signal?.throwIfAborted();
  const command = `${tool} ${args.slice(0, 2).join(" ")}`;
  // Checked apart from the result, since a tool may exit cleanly when told to stop.
  if (hasTimedOut) throw new Error(`${command} timed out after ${duration(timeoutMs)}.`);
  if (result.ok) return result.stdout;
  const advice =
    result.error instanceof Error ? adviseOnXcode(tool, outputOf(result.error, "stderr")) : undefined;
  if (advice !== undefined) throw new Error(advice, { cause: result.error });
  throw new Error(`${command} failed:\n${lastLines(result.error)}`, { cause: result.error });
}

// In lower case: the supervisor's words for a tool that isn't on the PATH, and those of the stand-in tools on a Mac
// without Xcode, or with only its command-line tools.
const NO_TOOLS = ["no developer tools were found", "invalid active developer path"];
// Only simctl: xcrun says the same of any tool it can't find, such as one a build script misspells.
const NO_FULL_XCODE = ["is a command line tools instance", 'unable to find utility "simctl"'];

/**
 * What to install or select when `tool` failed because Xcode isn't there or isn't the one in use, read from what it
 * wrote to stderr; undefined for any other failure.
 */
export function adviseOnXcode(tool: string, stderr: string): string | undefined {
  const said = stderr.toLowerCase();
  const says = (markers: readonly string[]) => markers.some((marker) => said.includes(marker));
  if (says([`spawn ${tool.toLowerCase()} enoent`, ...NO_TOOLS])) {
    return `${tool} wasn't found. Xcode's command-line tools are needed: install Xcode, then run xcode-select --install.`;
  }
  if (says(NO_FULL_XCODE)) {
    return `${tool} needs the full Xcode, not only its command-line tools. Install Xcode, then run sudo xcode-select -s /Applications/Xcode.app.`;
  }
  return undefined;
}

const duration = (milliseconds: number) =>
  milliseconds >= 60_000 ? `${milliseconds / 60_000} min` : `${milliseconds / 1000} s`;

const ERROR_LINE = /\berror:/;
const SUMMARY_LINES = 5;

/** The tool's own error lines, or its last words when it printed none. */
function lastLines(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const lines = [outputOf(error, "stdout"), outputOf(error, "stderr")]
    .join("\n")
    .split("\n")
    .filter((line) => line.trim() !== "");
  const errors = lines.filter((line) => ERROR_LINE.test(line));
  const chosen = errors.length > 0 ? errors : lines;
  return chosen.length > 0 ? chosen.slice(-SUMMARY_LINES).join("\n") : error.message;
}

function outputOf(error: Error, stream: "stdout" | "stderr"): string {
  const output: unknown = stream in error ? Reflect.get(error, stream) : undefined;
  return typeof output === "string" ? output : "";
}
