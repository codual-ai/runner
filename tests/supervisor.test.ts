import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runTool } from "../src/run-tool.js";
import { supervised } from "../src/supervisor.js";
import { tempFolder } from "./helpers/fake-tools.js";
import { HANG, isRunning, waitUntil } from "./helpers/processes.js";
import { HOUR_MS, sleepForAnHour } from "./helpers/sleep.js";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// A tool that starts a helper of its own, as a build starts compilers, and prints both pids.
const TOOL_WITH_HELPER = `
  const { spawn } = require("node:child_process");
  const helper = spawn(process.execPath, ["-e", "${HANG}"], { stdio: "ignore" });
  console.log(process.pid + " " + helper.pid);
  ${HANG};
`;

describe("the supervisor", () => {
  it("stops the tool and everything it started when its parent is killed outright", async () => {
    // A stand-in for the parent that starts the tool under the supervisor, then gets SIGKILL.
    const parentScript = `
      const { spawn } = require("node:child_process");
      const { command, args } = JSON.parse(process.argv[1]);
      spawn(command, args, { stdio: ["pipe", "inherit", "inherit"] });
    `;
    const command = supervised(process.execPath, ["-e", TOOL_WITH_HELPER]);
    const parent = spawn(process.execPath, ["-e", parentScript, JSON.stringify(command)], { stdio: "pipe" });
    const pids = await new Promise<number[]>((resolve) =>
      parent.stdout.once("data", (chunk) => resolve(String(chunk).trim().split(" ").map(Number))),
    );
    expect(pids.every(isRunning)).toBe(true);
    parent.kill("SIGKILL");
    expect(await waitUntil(() => !pids.some(isRunning), 8_000)).toBe(true);
  });

  it("runs every runner command under it, so a build can't outlive its parent", async () => {
    const parentPid = await runTool(process.execPath, ["-e", "console.log(process.ppid)"], 10_000);
    expect(Number(parentPid)).not.toBe(process.pid);
  });

  it("stops a command and its helpers when the command is aborted", async () => {
    const folder = await tempFolder();
    const pidFile = path.join(folder, "pids");
    const writePids = TOOL_WITH_HELPER.replace(
      "console.log(",
      `require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, `,
    );
    const stop = new AbortController();
    const running = runTool(process.execPath, ["-e", writePids], 60_000, stop.signal);
    const pids = async () => (await readFile(pidFile, "utf8").catch(() => "")).trim().split(" ").map(Number);
    expect(await waitUntil(async () => (await pids()).length === 2, 5_000)).toBe(true);
    stop.abort(new Error("Stopped."));
    await expect(running).rejects.toThrow("Stopped.");
    const started = await pids();
    expect(await waitUntil(() => !started.some(isRunning), 8_000)).toBe(true);
  });

  it("says a tool timed out even when it exits cleanly on being stopped", async () => {
    const exitsWhenStopped = `process.on("SIGTERM", () => process.exit(0)); ${HANG}`;
    await expect(runTool(process.execPath, ["-e", exitsWhenStopped], 300)).rejects.toThrow(/timed out/);
  });

  it("doesn't count the time the computer slept toward a tool's time limit", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
    const running = runTool(process.execPath, ["-e", 'setTimeout(() => console.log("done"), 300)'], 30_000);
    sleepForAnHour();
    // On waking, Node fires every timer that came due while the computer slept.
    vi.advanceTimersByTime(HOUR_MS);
    vi.useRealTimers();
    expect(await running).toBe("done\n");
  });

  it("waits for a stopped tool that ignores SIGTERM to end before rejecting", async () => {
    const folder = await tempFolder();
    const pidFile = path.join(folder, "pid");
    const stubborn = `process.on("SIGTERM", () => {}); require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); ${HANG}`;
    const stop = new AbortController();
    const running = runTool(process.execPath, ["-e", stubborn], 60_000, stop.signal);
    const pid = async () => Number(await readFile(pidFile, "utf8").catch(() => "0"));
    expect(await waitUntil(async () => (await pid()) > 0, 5_000)).toBe(true);
    stop.abort(new Error("Stopped."));
    await expect(running).rejects.toThrow("Stopped.");
    expect(isRunning(await pid())).toBe(false);
  });
});
