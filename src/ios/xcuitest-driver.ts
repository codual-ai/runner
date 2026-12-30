import { type ChildProcess, spawn } from "node:child_process";
import { cp, mkdir, mkdtemp, open, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { startTimeLimit } from "../clock.js";
import { helperEnvironment } from "../environment.js";
import { runTool } from "../run-tool.js";
import type { PreparedDriver, ScreenDriver } from "../screen-driver.js";
import { KILL_NOW, supervised } from "../supervisor.js";
import { SIMULATOR_DESTINATION } from "./build.js";
import { compactScreen, helperElementSchema } from "./xcuitest-elements.js";

// Next to dist/ and src/ alike, so it is found inside the installed package.
const HELPER_SOURCE = fileURLToPath(new URL("../../helper", import.meta.url));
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
/** What the simulator says when it's too busy to open the helper yet, such as while another app is still starting. */
const SIMULATOR_BUSY = /failed preflight checks|reason: Busy/;
/** How often, and how long apart, the helper is started again on a busy simulator before giving up. */
const BUSY_RETRIES = 3;
const BUSY_WAIT_MS = 10_000;

/** The helper couldn't open because the simulator was busy; starting it again a little later usually works. */
class SimulatorBusyError extends Error {}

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

/**
 * Builds the UI-test runner into `cacheDir`, ready to start against each launched app on a simulator, waiting up to
 * `quietWaitMs` for the app to go quiet before and after each action.
 */
export async function prepareXcuitestDriver(
  cacheDir: string,
  quietWaitMs: number,
  signal?: AbortSignal,
): Promise<PreparedDriver> {
  const testPlan = await buildHelper(cacheDir, signal);
  return {
    start: (device, appId, signal) =>
      startHelper({ cacheDir, testPlan, udid: device.id, bundleId: appId, quietWaitMs }, signal),
  };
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
  /** How long the helper waits for the app to go quiet before and after each action, in milliseconds. */
  quietWaitMs: number;
  /** How long to wait before starting the helper again on a busy simulator; 10 s unless a test needs it shorter. */
  busyWaitMs?: number;
}

/**
 * Starts the runner against `bundleId`; it answers one request at a time through files in its own folder. An abort
 * stops the request that is waiting; `stop` still ends the runner.
 */
export async function startHelper(options: HelperOptions, signal?: AbortSignal): Promise<ScreenDriver> {
  let session = await openSession(options, signal);
  let isStopped = false;
  // A busy simulator only stops the helper before its first answer, so the first request is sent again to a new one,
  // and the others wait for it.
  const sendFirst = async (request: Request, retriesLeft: number): Promise<Response> => {
    try {
      return await session.channel.send(request);
    } catch (error) {
      if (!(error instanceof SimulatorBusyError) || retriesLeft === 0) throw error;
      await session.close();
      await delay(options.busyWaitMs ?? BUSY_WAIT_MS, undefined, { signal });
      if (isStopped) throw error;
      session = await openSession(options, signal);
      return sendFirst(request, retriesLeft - 1);
    }
  };
  // The first request's outcome: once it answers the helper is up; if it fails, so do the requests waiting on it.
  let started: Promise<unknown> | undefined;
  const send = (request: Request): Promise<Response> => {
    if (started !== undefined) return started.then(() => session.channel.send(request));
    const first = sendFirst(request, BUSY_RETRIES);
    started = first;
    return first;
  };
  const describeScreen = async () => {
    const { screen } = await send({ command: "describe" });
    if (screen === undefined) throw new Error("The UI-test helper sent no screen.");
    return compactScreen(screen);
  };
  return {
    describeScreen,
    async tap(x, y) {
      await send({ command: "tap", x, y });
    },
    async swipe(from, to) {
      await send({ command: "swipe", x: from.x, y: from.y, toX: to.x, toY: to.y });
    },
    async typeText(text) {
      await send({ command: "type", text });
    },
    async stop() {
      isStopped = true;
      await started?.catch(() => undefined);
      await session.close();
    },
  };
}

/** One start of the helper, in its own folder. */
interface Session {
  channel: Channel;
  /** Stops the helper and removes its folder. */
  close(): Promise<void>;
}

async function openSession(options: HelperOptions, signal: AbortSignal | undefined): Promise<Session> {
  await mkdir(options.cacheDir, { recursive: true });
  const folder = await mkdtemp(path.join(options.cacheDir, "helper-session-"));
  const runner = await spawnRunner(folder, options);
  const channel = openChannel(folder, runner, options.quietWaitMs, signal);
  return {
    channel,
    async close() {
      if (runner.pid !== undefined && runner.exitCode === null) {
        // Without its folder the helper can't be asked to stop, so it's killed.
        const isAsked = await channel.post({ command: "stop" }).then(
          () => true,
          () => false,
        );
        await waitForExit(runner, isAsked ? STOP_TIMEOUT_MS : 0);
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

function openChannel(
  folder: string,
  runner: ChildProcess,
  quietWaitMs: number,
  signal: AbortSignal | undefined,
): Channel {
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
    // The helper may wait for the app to go quiet before and after an action; a read doesn't wait.
    const allowanceMs = request.command === "describe" ? 0 : 2 * quietWaitMs;
    const timeoutMs = (lastId === 0 ? FIRST_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS) + allowanceMs;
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
  { cacheDir, testPlan, udid, bundleId, quietWaitMs }: HelperOptions,
): Promise<ChildProcess> {
  const log = await open(path.join(folder, "helper.log"), "w");
  const args = ["test-without-building", "-xctestrun", testPlan, "-destination", `id=${udid}`];
  const results = ["-resultBundlePath", path.join(folder, "result.xcresult")];
  // xcodebuild hands TEST_RUNNER_-prefixed variables to the runner without the prefix.
  const env = helperEnvironment({
    TEST_RUNNER_CODUAL_RUNNER_HELPER_DIR: folder,
    TEST_RUNNER_CODUAL_RUNNER_BUNDLE_ID: bundleId,
    TEST_RUNNER_CODUAL_RUNNER_PARENT_PID: String(process.pid),
    TEST_RUNNER_CODUAL_RUNNER_QUIET_WAIT_MS: String(quietWaitMs),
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
  const limit = startTimeLimit(timeoutMs);
  try {
    while (!limit.hasRunOut()) {
      signal?.throwIfAborted();
      if (runner.pid === undefined) throw new Error("The UI-test helper couldn't start xcodebuild.");
      // An answer written just before the helper stopped still counts, so a request that was done isn't sent again.
      const response = await readResponse(folder);
      if (response?.id === id) return response;
      if (runner.exitCode !== null) {
        // Read once more: the answer may have landed between the read above and the exit.
        const lastResponse = await readResponse(folder);
        if (lastResponse?.id === id) return lastResponse;
        throw await stoppedError(folder);
      }
      await delay(POLL_MS);
    }
    throw new Error(`The UI-test helper didn't answer within ${timeoutMs / 1000} s.`);
  } finally {
    limit.stop();
  }
}

/** Why the helper stopped, ending with its log's last lines: a busy simulator, to start it again, or any other. */
async function stoppedError(folder: string): Promise<Error> {
  const log = await readFile(path.join(folder, "helper.log"), "utf8");
  const message = `The UI-test helper stopped:\n${lastLines(log)}`;
  return SIMULATOR_BUSY.test(log) ? new SimulatorBusyError(message) : new Error(message);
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

const lastLines = (log: string) => log.trim().split("\n").slice(-LOG_LINES).join("\n");

async function waitForExit(runner: ChildProcess, timeoutMs: number): Promise<void> {
  const exited = new Promise((resolve) => runner.once("exit", resolve));
  // Unreferenced, so a runner that exits at once doesn't keep the process waiting out the timer.
  const timedOut = delay(timeoutMs, undefined, { ref: false }).then(() => false);
  const hasExited = await Promise.race([exited.then(() => true), timedOut]);
  if (!hasExited) runner.kill(KILL_NOW);
}
