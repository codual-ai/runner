/** `action`, run on the first call only; every call gets that first run's result. */
export function runOnce(action: () => Promise<void>): () => Promise<void> {
  let result: Promise<void> | undefined;
  return () => {
    result ??= action();
    return result;
  };
}
