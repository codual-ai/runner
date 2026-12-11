import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const recordSchema = z.object({ udid: z.string().min(1) });

/** The simulator the runner created and recorded in `file`, or undefined before it has recorded one. */
export async function readRecordedSimulator(file: string): Promise<string | undefined> {
  try {
    return recordSchema.parse(JSON.parse(await readFile(file, "utf8"))).udid;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined;
    throw new Error(`The runner's simulator record at ${file} can't be read; delete it to start afresh.`, {
      cause: error,
    });
  }
}

/** Records the runner's simulator in `file`, written whole so a half-written record is never read. */
export async function recordSimulator(file: string, udid: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(`${file}.tmp`, JSON.stringify({ udid }));
  await rename(`${file}.tmp`, file);
}
