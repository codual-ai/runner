import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { BUSY_MESSAGE, lockSimulator } from "../src/lock.js";
import { tempFolder } from "./helpers/fake-tools.js";

const NO_SUCH_PROCESS = "2147483646";

describe("the simulator lock", () => {
  it("refuses a second run while the first holds it, and lets the next one in after", async () => {
    const folder = await tempFolder();
    const release = await lockSimulator(folder);
    await expect(lockSimulator(folder)).rejects.toThrow(BUSY_MESSAGE);
    await release();
    await (await lockSimulator(folder))();
  });

  it("takes over a lock left by a run that died", async () => {
    const folder = await tempFolder();
    await writeFile(path.join(folder, "run.lock"), NO_SUCH_PROCESS);
    await lockSimulator(folder);
    expect(await readFile(path.join(folder, "run.lock"), "utf8")).toBe(String(process.pid));
  });
});
