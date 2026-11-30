// Runs one tool in its own process group and stops the whole group (a build's compilers too) when the pipe from its
// parent closes, which happens however the parent ends, even by SIGKILL. SIGTERM and SIGHUP stop the group with a
// grace period; the kill-now signal kills it at once. Ctrl+C is left to the parent, which stops its tools in order.
// Usage: node supervisor-process.cjs <grace ms> <kill-now signal> <tool> [args...]
const { spawn } = require("node:child_process");

const [graceMs, killNowSignal, tool, ...args] = process.argv.slice(2);
const child = spawn(tool, args, { stdio: ["ignore", "inherit", "inherit"], detached: true });

const signalGroup = (signal) => {
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The group is already gone.
  }
};

let isStopping = false;
const stop = () => {
  if (isStopping) return;
  isStopping = true;
  signalGroup("SIGTERM");
  setTimeout(() => signalGroup("SIGKILL"), Number(graceMs)).unref();
};

process.stdin.on("end", stop).on("error", stop).resume();
for (const signal of ["SIGTERM", "SIGHUP"]) process.on(signal, stop);
process.on(killNowSignal, () => signalGroup("SIGKILL"));
process.on("SIGINT", () => {});
child.on("error", (error) => {
  process.stderr.write(`${error.message}\n`);
  process.exit(127);
});
child.on("exit", (code) => {
  signalGroup("SIGKILL");
  process.exit(code ?? 1);
});
