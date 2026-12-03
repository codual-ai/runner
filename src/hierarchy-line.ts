/** One view controller in the hierarchy UIKit prints. */
export interface HierarchyLine {
  className: string;
  depth: number;
  isPresented: boolean;
  isShowing: boolean;
  isContainer: boolean;
}

/**
 * Reads a line such as `   |    + <NoteViewController 0x1>, state: appeared, view: <UIView: 0x2>, presented with: …`;
 * undefined for any other line.
 */
export function readHierarchyLine(line: string): HierarchyLine | undefined {
  const className = readClassName(line);
  if (className === undefined) return undefined;
  const indent = line.slice(0, line.indexOf("<"));
  const state = readState(line);
  return {
    className,
    depth: readDepth(indent),
    isPresented: indent.trimEnd().endsWith("+"),
    isShowing: (state === "appeared" || state === "appearing") && !line.includes("not in the window"),
    // Navigation and tab bar controllers draw into this view: they show a child, not a screen of their own.
    isContainer: line.includes(", view: <UILayoutContainerView:"),
  };
}

function readClassName(line: string): string | undefined {
  const end = line.indexOf(">, state: ");
  if (end === -1) return undefined;
  const nameAndAddress = line.slice(line.indexOf("<") + 1, end);
  return nameAndAddress.slice(0, nameAndAddress.indexOf(" "));
}

function readState(line: string): string {
  const label = ", state: ";
  const start = line.indexOf(label) + label.length;
  return line.slice(start, line.indexOf(",", start));
}

function readDepth(indent: string): number {
  const levelWidth = "   | ".length;
  return indent.length / levelWidth;
}
