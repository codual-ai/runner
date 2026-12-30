import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import type { Owner } from "../../src/owner.js";

/** What a fake tool answers to calls that start with `call` (the tool's name, then its arguments). */
export interface FakeReply {
  call: readonly string[];
  stdout?: string;
  stderr?: string;
  exitCode?: number;
  /** Keeps running this long after answering, as a hung tool would. */
  hangMs?: number;
}

const ORIGINAL_PATH = process.env.PATH;
const folders: string[] = [];

afterEach(async () => {
  process.env.PATH = ORIGINAL_PATH;
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

// Logs every call, with the variables tests look for, and answers with the first reply whose call matches; anything else succeeds silently.
const SCRIPT = `#!/usr/bin/env node
const fs = require("node:fs");
const path = require("node:path");
const dir = path.dirname(process.argv[1]);
const passedOn = Object.entries(process.env).filter(([name]) => /^(SIMCTL_CHILD|TEST_RUNNER|DUMMY)_/.test(name));
const call = [path.basename(process.argv[1]), ...process.argv.slice(2), ...passedOn.map(([name, value]) => \`\${name}=\${value}\`)];
fs.appendFileSync(path.join(dir, "calls.log"), JSON.stringify(call) + "\\n");
const replies = JSON.parse(fs.readFileSync(path.join(dir, "replies.json"), "utf8"));
const reply = replies.find((candidate) => candidate.call.every((part, index) => call[index] === part)) || {};
process.stdout.write(reply.stdout || "");
process.stderr.write(reply.stderr || "");
process.exitCode = reply.exitCode || 0;
if (reply.hangMs) setTimeout(() => {}, reply.hangMs);
`;

/** A new empty folder, removed after the test. */
export async function tempFolder(): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), "codual-runner-test-"));
  folders.push(folder);
  return folder;
}

/** Puts fake `xcrun`, `xcodebuild` and `open` first on the PATH and returns the calls they get. */
export async function fakeTools(replies: readonly FakeReply[]): Promise<() => Promise<string[][]>> {
  const bin = await tempFolder();
  await writeFile(path.join(bin, "replies.json"), JSON.stringify(replies));
  for (const tool of ["xcrun", "xcodebuild", "open"]) {
    await writeFile(path.join(bin, tool), SCRIPT);
    await chmod(path.join(bin, tool), 0o755);
  }
  process.env.PATH = `${bin}${path.delimiter}${ORIGINAL_PATH}`;
  return async () => {
    const log = await readFile(path.join(bin, "calls.log"), "utf8").catch(() => "");
    return log
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => JSON.parse(line));
  };
}

/** `xcodebuild` listing one scheme, Habits, that builds a phone app. */
export const SCHEME_REPLIES: readonly FakeReply[] = [
  { call: ["xcodebuild", "-list"], stdout: JSON.stringify({ project: { schemes: ["Habits"] } }) },
  {
    call: ["xcodebuild", "-showBuildSettings"],
    stdout: JSON.stringify([
      { buildSettings: { WRAPPER_EXTENSION: "app", SUPPORTED_PLATFORMS: "iphoneos iphonesimulator" } },
    ]),
  },
];

/** The runner's own simulator in tests, as `simctl list devices` shows it. */
export const TEST_SIMULATOR = {
  udid: "MINE",
  name: "Codual Test iPhone",
  state: "Booted",
  isAvailable: true,
};

/** `simctl list devices` answering with `devices`. */
export const devicesReply = (...devices: (typeof TEST_SIMULATOR)[]): FakeReply => ({
  call: ["xcrun", "simctl", "list", "devices"],
  stdout: JSON.stringify({ devices: { "SimRuntime.iOS-18-6": devices } }),
});

/** What the test runner owns, all in one temporary folder. */
export async function testOwner(): Promise<Owner> {
  const cacheDir = await tempFolder();
  return {
    name: "Test",
    simulatorName: TEST_SIMULATOR.name,
    model: "iPhone 16",
    cacheDir,
    secretVariables: [],
    lockFile: path.join(cacheDir, "run.lock"),
    simulatorRecord: path.join(cacheDir, "simulator.json"),
    slot: 1,
    slotDir: cacheDir,
    quietWaitMs: 2_000,
  };
}
