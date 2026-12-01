/**
 * All the UI-test helper's builds and runs are given, since Xcode saves the environment of what it builds to disk.
 * TMPDIR keeps temporary files in the user's own folder, LC_ALL and LC_CTYPE decide how xcodebuild encodes text, and
 * DEVELOPER_DIR picks the Xcode to use when several are installed.
 */
const HELPER_VARIABLES = [
  "HOME",
  "USER",
  "LOGNAME",
  "PATH",
  "TMPDIR",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "DEVELOPER_DIR",
];

/** What the UI-test helper's tools run with: the few variables Xcode needs, and the helper's own `settings`. */
export function helperEnvironment(settings: Readonly<Record<string, string>> = {}): NodeJS.ProcessEnv {
  return { ...ownVariables((name) => HELPER_VARIABLES.includes(name)), ...settings };
}

/** This process's environment, apart from the variables named. */
export function environmentWithout(names: readonly string[]): NodeJS.ProcessEnv {
  return ownVariables((name) => !names.includes(name));
}

const ownVariables = (isKept: (name: string) => boolean) =>
  Object.fromEntries(Object.entries(process.env).filter(([name]) => isKept(name)));
