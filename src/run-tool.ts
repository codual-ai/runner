import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { supervised } from "./supervisor.js";

const execFileAsync = promisify(execFile);
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

/**
 * Runs a command line tool under the supervisor and returns what it printed. A failure names the tool and keeps its
 * last words; a timeout says so; an abort stops the tool and rejects with the signal's reason. `environment` is added
 * to this process's own.
 */
export async function runTool(
  tool: string,
  args: readonly string[],
  timeoutMs: number,
  signal?: AbortSignal,
  environment: Readonly<Record<string, string>> = {},
): Promise<string> {
  signal?.throwIfAborted();
  const supervisor = supervised(tool, args);
  const running = execFileAsync(supervisor.command, supervisor.args, {
    maxBuffer: MAX_OUTPUT_BYTES,
    env: { ...process.env, ...environment },
  });
  // SIGTERM reaches the supervisor, which stops the tool's whole process group; the result waits until it has.
  const stop = () => running.child.kill("SIGTERM");
  let hasTimedOut = false;
  const timer = setTimeout(() => {
    hasTimedOut = true;
    stop();
  }, timeoutMs);
  signal?.addEventListener("abort", stop, { once: true });
  const result = await running.then(
    ({ stdout }) => ({ ok: true as const, stdout }),
    (error: unknown) => ({ ok: false as const, error }),
  );
  clearTimeout(timer);
  signal?.removeEventListener("abort", stop);
  signal?.throwIfAborted();
  const command = `${tool} ${args.slice(0, 2).join(" ")}`;
  // Checked apart from the result, since a tool may exit cleanly when told to stop.
  if (hasTimedOut) throw new Error(`${command} timed out after ${duration(timeoutMs)}.`);
  if (!result.ok) throw new Error(`${command} failed:\n${lastLines(result.error)}`, { cause: result.error });
  return result.stdout;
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
