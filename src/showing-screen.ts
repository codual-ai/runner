import { type ControllerName, readControllerName } from "./controller-name.js";
import { type HierarchyLine, readHierarchyLine } from "./hierarchy-line.js";

/** The screen on top of the app, as its view controllers. */
export interface ShowingScreen {
  screen: ControllerName;
  /** The navigation and tab bar controllers the screen is in, the window's root first. */
  containers: ControllerName[];
  /** The different controllers the screen embeds and shows, such as one of its sub-tabs. */
  children: ControllerName[];
  /** A system menu, alert or search over the screen. */
  overlay?: ControllerName;
}

/**
 * Reads what UIKit's `_printHierarchy` prints. The screen is the last controller presented over the others, else
 * the one the root's navigation and tab bar controllers lead to. Undefined when the text shows no controller.
 */
export function readShowingScreen(hierarchy: string): ShowingScreen | undefined {
  const showing = hierarchy
    .split("\n")
    .map(readHierarchyLine)
    .filter((line) => line !== undefined)
    .filter((line) => line.isShowing);
  const overlay = findOverlay(showing);
  const underOverlay = overlay === undefined ? showing : showing.slice(0, showing.indexOf(overlay));
  const branchStart = findBranchStart(underOverlay);
  if (branchStart === undefined) return undefined;
  const branch = followContainers(underOverlay, branchStart);
  const screen = branch.at(-1) ?? branchStart;
  const childClassNames = new Set(findChildren(underOverlay, screen).map((child) => child.className));
  const showingScreen: ShowingScreen = {
    screen: readLineName(screen),
    containers: [...findAncestors(underOverlay, branchStart), ...branch.slice(0, -1)].map(readLineName),
    children: [...childClassNames].map(readControllerName),
  };
  if (overlay !== undefined) showingScreen.overlay = readLineName(overlay);
  return showingScreen;
}

function readLineName(line: HierarchyLine): ControllerName {
  return readControllerName(line.className);
}

function findOverlay(lines: readonly HierarchyLine[]): HierarchyLine | undefined {
  const systemOverlays = [
    "_UIContextMenuActionsOnlyViewController",
    "UIAlertController",
    "UISearchController",
  ];
  const lastPresented = lines.findLast((line) => line.isPresented);
  return lastPresented !== undefined && systemOverlays.includes(lastPresented.className)
    ? lastPresented
    : undefined;
}

/** Where the branch with the screen starts: the last controller presented, else the window's root. */
function findBranchStart(lines: readonly HierarchyLine[]): HierarchyLine | undefined {
  return lines.findLast((line) => line.isPresented) ?? lines[0];
}

function findAncestors(lines: readonly HierarchyLine[], descendant: HierarchyLine): HierarchyLine[] {
  const ancestors: HierarchyLine[] = [];
  let depth = descendant.depth;
  for (const line of lines.slice(0, lines.indexOf(descendant)).reverse()) {
    if (line.depth >= depth) continue;
    ancestors.unshift(line);
    depth = line.depth;
  }
  return ancestors;
}

/** `from`, then the child it shows while it is a container: its last one, as on a navigation stack. */
function followContainers(lines: readonly HierarchyLine[], from: HierarchyLine): HierarchyLine[] {
  const shown = from.isContainer ? findChildren(lines, from).at(-1) : undefined;
  return shown === undefined ? [from] : [from, ...followContainers(lines, shown)];
}

function findChildren(lines: readonly HierarchyLine[], parent: HierarchyLine): HierarchyLine[] {
  const after = lines.slice(lines.indexOf(parent) + 1);
  const nextBranch = after.findIndex((line) => line.depth <= parent.depth);
  const descendants = nextBranch === -1 ? after : after.slice(0, nextBranch);
  return descendants.filter((line) => line.depth === parent.depth + 1);
}
