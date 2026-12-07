import { type ChildProcess, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { SIMULATOR_DESTINATION } from "./build.js";
import { helperEnvironment } from "./environment.js";
import { compactScreen, helperElementSchema } from "./ios/xcuitest-elements.js";
import { runTool } from "./run-tool.js";
import { centerOf, findElement, type Point, type ScreenElement } from "./screen.js";
import { KILL_NOW, supervised } from "./supervisor.js";

// Next to dist/ and src/ alike, so it is found inside the installed package.
const HELPER_SOURCE = fileURLToPath(new URL("../helper", import.meta.url));
const PROJECT_NAME = "CodualRunnerHelper.xcodeproj";
const buildFolder = (cacheDir: string) => path.join(cacheDir, "helper");
const productsFolder = (cacheDir: string) => path.join(buildFolder(cacheDir), "Build", "Products");
const BUILD_TIMEOUT_MS = 10 * 60_000;
// The UI-test runner takes about 30 s to start, which is why it's kept warm; the first request waits for it.
const FIRST_REQUEST_TIMEOUT_MS = 180_000;
const REQUEST_TIMEOUT_MS = 60_000;
const STOP_TIMEOUT_MS = 15_000;
const POLL_MS = 50;
const LOG_LINES = 5;

const responseSchema = z.object({
  id: z.number(),
  error: z.string().optional(),
  screen: helperElementSchema.optional(),
});
type Response = z.infer<typeof responseSchema>;
type Request =
  | { command: "describe" }
  | { command: "tap"; x: number; y: number }
  | { command: "swipe"; x: number; y: number; toX: number; toY: number }
  | { command: "type"; text: string }
  | { command: "stop" };

/** Reads and drives the app on screen through a UI-test runner kept open between requests; one per simulator lock. */
export interface Helper {
  /** The accessibility tree of what is on screen. */
  describeScreen(): Promise<ScreenElement[]>;
  /** Taps a point on screen, in points from the top left. */
  tap(x: number, y: number): Promise<void>;
  /** Taps the one element whose accessibility id or label is `target`. */
  tapElement(target: string): Promise<void>;
  /** Presses at `from` and drags to `to`, in points from the top left. */
  swipe(from: Point, to: Point): Promise<void>;
  /** Types into the focused field; fails when nothing has keyboard focus. */
  typeText(text: string): Promise<void>;
  /** Ends the runner. */
  stop(): Promise<void>;
}

/** Builds the UI-test runner into `cacheDir` and returns its test plan file. */
export async function buildHelper(cacheDir: string, signal?: AbortSignal): Promise<string> {
  const products = productsFolder(cacheDir);
  await rm(products, { recursive: true, force: true });
  const target = [
    "-project",
    await copyProject(cacheDir),
    "-scheme",
    "CodualRunnerHelper",
    "-destination",
    SIMULATOR_DESTINATION,
  ];
  await runTool(
    "xcodebuild",
    ["build-for-testing", ...target, "-derivedDataPath", buildFolder(cacheDir)],
    BUILD_TIMEOUT_MS,
    signal,
    helperEnvironment(),
  );
  const [plan] = (await readdir(products)).filter((name) => name.endsWith(".xctestrun"));
  if (plan === undefined) throw new Error("Building the UI-test helper made no test plan.");
  return path.join(products, plan);
}

/** Xcode writes into a project's folder, and the installed package may be read-only, so it builds a fresh copy. */
async function copyProject(cacheDir: string): Promise<string> {
  const copy = path.join(cacheDir, "helper-project");
  await rm(copy, { recursive: true, force: true });
  // Kept timestamps keep the helper's build incremental.
  await cp(HELPER_SOURCE, copy, { recursive: true, preserveTimestamps: true });
  return path.join(copy, PROJECT_NAME);
}

export interface HelperOptions {
  cacheDir: string;
  /** The test plan `buildHelper` returned. */
  testPlan: string;
  udid: string;
  bundleId: string;
}

/**
 * Starts the runner against `bundleId`; it answers one request at a time through files in its own folder. An abort
 * stops the request that is waiting; `stop` still ends the runner.
 */
export async function startHelper(options: HelperOptions, signal?: AbortSignal): Promise<Helper> {
  await mkdir(options.cacheDir, { recursive: true });
  const folder = await mkdtemp(path.join(options.cacheDir, "helper-session-"));
  const runner = await spawnRunner(folder, options);
  const channel = openChannel(folder, runner, signal);
  const describeScreen = async () => {
    const { screen } = await channel.send({ command: "describe" });
    if (screen === undefined) throw new Error("The UI-test helper sent no screen.");
    return compactScreen(screen);
  };
  const tap = async (x: number, y: number) => {
    await channel.send({ command: "tap", x, y });
  };
  return {
    describeScreen,
    tap,
    async tapElement(target) {
      const { x, y } = centerOf(findElement(await describeScreen(), target));
      await tap(x, y);
    },
    async swipe(from, to) {
      await channel.send({ command: "swipe", x: from.x, y: from.y, toX: to.x, toY: to.y });
    },
    async typeText(text) {
      await channel.send({ command: "type", text });
    },
    async stop() {
      if (runner.pid !== undefined && runner.exitCode === null) {
        await channel.post({ command: "stop" });
        await waitForExit(runner, STOP_TIMEOUT_MS);
      }
      await rm(folder, { recursive: true, force: true });
    },
  };
}

/** The runner's request and response files, used by one request at a time. */
interface Channel {
  /** Sends the request once the earlier ones are done, and returns the runner's answer. */
  send(request: Request): Promise<Response>;
  /** Sends the request once the earlier ones are done, without waiting for an answer. */
  post(request: Request): Promise<void>;
}

function openChannel(folder: string, runner: ChildProcess, signal: AbortSignal | undefined): Channel {
  let lastId = 0;
  let previous: Promise<unknown> = Promise.resolve();
  // Each request waits for the one before it, whether that one succeeded or not.
  const inTurn = <T>(step: () => Promise<T>): Promise<T> => {
    const result = previous.then(step);
    previous = result.catch(() => undefined);
    return result;
  };
  const post = async (request: Request) => {
    lastId += 1;
    await writeRequest(folder, lastId, request);
  };
  const exchange = async (request: Request) => {
    const timeoutMs = lastId === 0 ? FIRST_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS;
    await post(request);
    const response = await awaitResponse(folder, runner, { id: lastId, timeoutMs, signal });
    if (response.error !== undefined) {
      throw new Error(`The UI-test helper couldn't ${request.command}: ${response.error}`);
    }
    return response;
  };
  return {
    send: (request) => inTurn(() => exchange(request)),
    post: (request) => inTurn(() => post(request)),
  };
}

async function spawnRunner(
  folder: string,
  { cacheDir, testPlan, udid, bundleId }: HelperOptions,
): Promise<ChildProcess> {
  const log = await open(path.join(folder, "helper.log"), "w");
  const args = ["test-without-building", "-xctestrun", testPlan, "-destination", `id=${udid}`];
  const results = ["-resultBundlePath", path.join(folder, "result.xcresult")];
  // xcodebuild hands TEST_RUNNER_-prefixed variables to the runner without the prefix.
  const env = helperEnvironment({
    TEST_RUNNER_CODUAL_RUNNER_HELPER_DIR: folder,
    TEST_RUNNER_CODUAL_RUNNER_BUNDLE_ID: bundleId,
    TEST_RUNNER_CODUAL_RUNNER_PARENT_PID: String(process.pid),
  });
  try {
    // Under the supervisor, so the runner stops with this process even before the helper starts watching it.
    const xcodebuild = supervised("xcodebuild", [
      ...args,
      ...results,
      "-derivedDataPath",
      buildFolder(cacheDir),
    ]);
    const runner = spawn(xcodebuild.command, xcodebuild.args, {
      env,
      stdio: ["pipe", log.fd, log.fd],
    });
    // A runner that fails to start has no pid, which awaitResponse reports; unheard, the error would end the process.
    runner.on("error", () => undefined);
    return runner;
  } finally {
    await log.close();
  }
}

/** Written whole and then moved into place, so the runner never reads half a request. */
async function writeRequest(folder: string, id: number, request: Request): Promise<void> {
  await writeFile(path.join(folder, "request.tmp"), JSON.stringify({ id, ...request }));
  await rename(path.join(folder, "request.tmp"), path.join(folder, "request.json"));
}

interface Wait {
  id: number;
  timeoutMs: number;
  signal: AbortSignal | undefined;
}

async function awaitResponse(
  folder: string,
  runner: ChildProcess,
  { id, timeoutMs, signal }: Wait,
): Promise<Response> {
  const giveUpAt = Date.now() + timeoutMs;
  while (Date.now() < giveUpAt) {
    signal?.throwIfAborted();
    if (runner.pid === undefined) throw new Error("The UI-test helper couldn't start xcodebuild.");
    if (runner.exitCode !== null) throw new Error(`The UI-test helper stopped:\n${await logTail(folder)}`);
    const response = await readResponse(folder);
    if (response?.id === id) return response;
    await delay(POLL_MS);
  }
  throw new Error(`The UI-test helper didn't answer within ${timeoutMs / 1000} s.`);
}

/** The runner's latest response, or undefined before its first one. */
async function readResponse(folder: string): Promise<Response | undefined> {
  try {
    return responseSchema.parse(JSON.parse(await readFile(path.join(folder, "response.json"), "utf8")));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw error;
  }
}

async function logTail(folder: string): Promise<string> {
  const log = await readFile(path.join(folder, "helper.log"), "utf8");
  return log.trim().split("\n").slice(-LOG_LINES).join("\n");
}

async function waitForExit(runner: ChildProcess, timeoutMs: number): Promise<void> {
  const exited = new Promise((resolve) => runner.once("exit", resolve));
  // Unreferenced, so a runner that exits at once doesn't keep the process waiting out the timer.
  const timedOut = delay(timeoutMs, undefined, { ref: false }).then(() => false);
  const hasExited = await Promise.race([exited.then(() => true), timedOut]);
  if (!hasExited) runner.kill(KILL_NOW);
}
