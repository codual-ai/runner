import { lstat, readdir } from "node:fs/promises";
import path from "node:path";

/** A line for each file in `folder`, with its size and times, which a change to any of them changes. */
export async function fileStampLines(folder: string, skip?: RegExp): Promise<string[]> {
  const names = (await readdir(folder, { recursive: true })).filter((name) => !skip?.test(name)).sort();
  return Promise.all(
    names.map(async (name) => {
      const { size, mtimeMs, ctimeMs } = await lstat(path.join(folder, name));
      return `${name}\t${size}\t${mtimeMs}\t${ctimeMs}`;
    }),
  );
}
