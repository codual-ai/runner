import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { setAwakeTimeout } from "../clock.js";
import type { DeviceInput, ScreenFraction, TouchPhase } from "../device-input.js";
import { runTool } from "../run-tool.js";
import { lineSplitter } from "../tool-process.js";

// Next to dist/ and src/ alike, so it is found inside the installed package.
const INPUT_SOURCE = fileURLToPath(new URL("../../input", import.meta.url));
const PROGRAM_NAME = "codual-runner-input";
const BUILD_TIMEOUT_MS = 5 * 60_000;
const START_TIMEOUT_MS = 10_000;
/** Above the longest request: text put on the phone's clipboard, which the program gives 5 s. */
const REQUEST_TIMEOUT_MS = 15_000;
const STOP_TIMEOUT_MS = 10_000;
/** How long after the program exits its last output is waited for, before its pipes are closed. */
const LAST_OUTPUT_MS = 500;

const readySchema = z
  .string()
  .regex(/^ready \d+ \d+$/)
  .transform((line) => line.split(" ").slice(1).map(Number))
  .pipe(z.tuple([z.number().int().positive(), z.number().int().positive()]));
const replySchema = z.union([z.literal("ok"), z.string().regex(/^error .+/)]);

/**
 * Builds the input program into `cacheDir`, once for each version of its code, and returns where it is. The program
 * is built for this Mac with the Swift compiler that comes with Xcode.
 */
export async function buildInputProgram(cacheDir: string, signal?: AbortSignal): Promise<string> {
  const sources = await inputSources();
  const program = path.join(cacheDir, "input", await versionOf(sources), PROGRAM_NAME);
  if (await exists(program)) return program;
  await mkdir(path.dirname(program), { recursive: true });
  // Built beside it, then moved into place, so a build that stops halfway leaves nothing that looks finished. Each
  // build has its own file, so two devices starting input at once don't build into the same one.
  const building = `${program}-${randomUUID()}`;
  try {
    await runTool("xcrun", ["swiftc", "-O", ...sources, "-o", building], BUILD_TIMEOUT_MS, signal);
    await rename(building, program);
  } finally {
    await rm(building, { force: true });
  }
  return program;
}

/** The program's Swift files: the shared input code, and the program's own main file. */
async function inputSources(): Promise<string[]> {
  const shared = (await readdir(INPUT_SOURCE)).filter((name) => name.endsWith(".swift")).sort();
  return [
    ...shared.map((name) => path.join(INPUT_SOURCE, name)),
    path.join(INPUT_SOURCE, "cli", "main.swift"),
  ];
}

/** A short hash of the files' contents, so a new version of the code builds a new program. */
async function versionOf(files: readonly string[]): Promise<string> {
  const hash = createHash("sha256");
  for (const file of files) hash.update(await readFile(file));
  return hash.digest("hex").slice(0, 16);
}

const exists = (file: string) =>
  access(file).then(
    () => true,
    () => false,
  );

/**
 * Starts `program` for simulator `udid` and resolves once it takes input. The program exits when its input closes,
 * which happens however this process ends, so it never outlives it. A request it doesn't answer in time stops it.
 */
export async function startInputProgram(
  program: string,
  udid: string,
  signal?: AbortSignal,
): Promise<DeviceInput> {
  signal?.throwIfAborted();
  const child = spawn(program, [udid], { stdio: ["pipe", "pipe", "pipe"] });
  const replies = replyReader(child);
  const stop = async () => {
    if (replies.hasEnded()) return;
    child.stdin.end();
    // It exits once its input ends; one stuck mid-request is killed.
    const timer = setTimeout(() => child.kill("SIGKILL"), STOP_TIMEOUT_MS);
    await replies.exited;
    clearTimeout(timer);
  };
  const ready = await replies
    .next(START_TIMEOUT_MS, "The input program took too long to start.", signal)
    .catch(async (error: unknown) => {
      await stop();
      throw error;
    });
  const size = readySchema.safeParse(ready);
  if (!size.success) {
    await stop();
    throw new Error(`The input program said "${ready}" instead of "ready <width> <height>".`);
  }
  // One line at a time, each answered before the next is sent, so input arrives in the order it was asked for.
  let queue: Promise<unknown> = Promise.resolve();
  const send = (line: string): Promise<void> => {
    const turn = queue.then(async () => {
      if (replies.hasEnded()) throw replies.endedError();
      child.stdin.write(`${line}\n`);
      const reply = await replies
        .next(REQUEST_TIMEOUT_MS, "The input program didn't answer in time.")
        .catch(async (error: unknown) => {
          await stop();
          throw error;
        });
      const answer = replySchema.safeParse(reply);
      if (!answer.success)
        throw new Error(`The input program answered "${reply}" instead of "ok" or an error.`);
      if (answer.data !== "ok") throw new Error(answer.data.slice("error ".length));
    });
    queue = turn.catch(() => undefined);
    return turn;
  };
  const [width, height] = size.data;
  return {
    screenSize: { width, height },
    isRunning: () => !replies.hasEnded(),
    touch: (phase, at, second) => send(touchLine(phase, at, second)),
    sendKey: (usage, phase) => send(`key ${usage} ${phase}`),
    pressHome: () => send("home"),
    enterText: (text) => send(`text ${JSON.stringify(text)}`),
    stop,
  };
}

/** `touch <phase> <x> <y> [<x2> <y2>]`, with each place a fraction of the screen. */
export function touchLine(phase: TouchPhase, at: ScreenFraction, second?: ScreenFraction): string {
  const places = second === undefined ? [at] : [at, second];
  return ["touch", phase, ...places.flatMap(({ x, y }) => [x, y])].join(" ");
}

/**
 * Hands out the program's lines in order, and says once it has ended; a line asked for after that fails with the
 * program's error output.
 */
function replyReader(child: ChildProcess) {
  const lines: string[] = [];
  let onLine: ((line: string) => void) | undefined;
  let onEnd: (() => void) | undefined;
  let stderr = "";
  let hasEnded = false;
  const splitter = lineSplitter((line) => (onLine === undefined ? lines.push(line) : onLine(line)));
  child.stdout?.setEncoding("utf8").on("data", splitter.write);
  child.stderr?.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });
  // A write to a program that already stopped fails here; the request then fails as the program having ended.
  child.stdin?.on("error", () => undefined);
  // Something the program started, such as a clipboard copy, can hold its output open after it exits.
  child.on("exit", () => {
    setTimeout(() => {
      child.stdout?.destroy();
      child.stderr?.destroy();
    }, LAST_OUTPUT_MS).unref();
  });
  const exited = new Promise<void>((resolve) => {
    const end = () => {
      hasEnded = true;
      onEnd?.();
      resolve();
    };
    child.on("close", end);
    child.on("error", (error) => {
      stderr ||= error.message;
      end();
    });
  });
  const endedError = () => new Error(stderr.trim() || "The input program stopped.");
  /** The next line; fails after `timeoutMs` with `timeoutMessage`, once `signal` aborts, or once the program ends. */
  const next = (timeoutMs: number, timeoutMessage: string, signal?: AbortSignal): Promise<string> => {
    const line = lines.shift();
    if (line !== undefined) return Promise.resolve(line);
    if (hasEnded) return Promise.reject(endedError());
    return new Promise((resolve, reject) => {
      const done = () => {
        cancelTimeout();
        signal?.removeEventListener("abort", cancel);
        onLine = undefined;
        onEnd = undefined;
      };
      const fail = (error: unknown) => {
        done();
        reject(error);
      };
      const cancelTimeout = setAwakeTimeout(() => fail(new Error(timeoutMessage)), timeoutMs);
      const cancel = () => fail(signal?.reason);
      signal?.addEventListener("abort", cancel, { once: true });
      onLine = (line) => {
        done();
        resolve(line);
      };
      onEnd = () => fail(endedError());
    });
  };
  return { next, exited, hasEnded: () => hasEnded, endedError };
}
