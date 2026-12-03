import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readControllerName } from "../src/controller-name.js";
import { readShowingScreen } from "../src/showing-screen.js";

const readRecording = (name: string) =>
  readFileSync(new URL(`./fixtures/hierarchy/${name}.txt`, import.meta.url), "utf8");

describe("readShowingScreen", () => {
  it("follows the tab and navigation controllers to the screen and reports the children it shows", () => {
    expect(readShowingScreen(readRecording("list-tab"))).toEqual({
      screen: { kind: "viewController", module: "Notes", name: "NotesListViewController" },
      containers: [
        { kind: "viewController", name: "NotesTabBarController" },
        { kind: "viewController", module: "Notes", name: "NotesNavigationController" },
      ],
      children: [
        { kind: "viewController", module: "Notes", name: "NoteFiltersViewController" },
        { kind: "viewController", module: "Notes", name: "PinnedNotesViewController" },
      ],
    });
  });

  it("reads the sheet presented over a pushed screen, naming a generic controller by its class", () => {
    expect(readShowingScreen(readRecording("sheet-over-note"))).toEqual({
      screen: { kind: "viewController", module: "Notes", name: "HostingController" },
      containers: [
        { kind: "viewController", name: "NotesTabBarController" },
        { kind: "viewController", module: "Notes", name: "NotesNavigationController" },
      ],
      children: [],
    });
  });

  it("reads the tab that is appearing, not the one disappearing, while tabs switch", () => {
    expect(readShowingScreen(readRecording("tab-switching"))?.screen).toEqual({
      kind: "viewController",
      module: "Notes",
      name: "SettingsViewController",
    });
  });

  it("reads a controller presented without a navigation controller", () => {
    expect(readShowingScreen(readRecording("outline-panel"))).toEqual({
      screen: { kind: "viewController", module: "Notes", name: "OutlineViewController" },
      containers: [{ kind: "viewController", name: "NotesTabBarController" }],
      children: [],
    });
  });

  it.each([
    ["menu-over-settings", "_UIContextMenuActionsOnlyViewController"],
    ["alert-over-settings", "UIAlertController"],
    ["search-over-settings", "UISearchController"],
  ])("reads the screen under the system's overlay in %s and names the overlay", (recording, overlay) => {
    const showing = readShowingScreen(readRecording(recording));
    expect(showing?.screen).toEqual({ kind: "swiftUIView", module: "Notes", name: "SettingsView" });
    expect(showing?.overlay).toEqual({ kind: "viewController", name: overlay });
  });

  it("leaves out a controller whose view is not in the window, whatever its state", () => {
    const hierarchy = [
      "<NotesTabBarController 0x1>, state: appeared, view: <UILayoutContainerView: 0x2>",
      "   | <NoteViewController 0x3>, state: appeared, view: <UIView: 0x4>",
      "   | <SettingsViewController 0x5>, state: appeared, view: <UIView: 0x6> not in the window",
    ].join("\n");
    expect(readShowingScreen(hierarchy)?.screen).toEqual({
      kind: "viewController",
      name: "NoteViewController",
    });
  });

  it("reads nothing from output without a hierarchy", () => {
    expect(readShowingScreen("error: attach failed: lost connection\n")).toBeUndefined();
  });
});

describe("readControllerName", () => {
  const readHosting = (typeArguments: string) =>
    readControllerName(`_TtGC7SwiftUI19UIHostingController${typeArguments}_`);

  it("names a hosting controller by the view inside SwiftUI's modifiers", () => {
    const paddedTwice = "GVS_15ModifiedContentGS1_V5Notes8HomeViewVS_14_PaddingLayout_VS_14_PaddingLayout_";
    expect(readHosting(paddedTwice)).toEqual({ kind: "swiftUIView", module: "Notes", name: "HomeView" });
  });

  it.each([
    ["a modifier on one of SwiftUI's views", "GVS_15ModifiedContentVS_4TextV5Notes11AppModifier_"],
    ["a view with several type arguments", "GVS_7ForEachGSaV5Notes4Item_SSVS2_7ItemRow_"],
    ["a nested view", "VV5Notes5Outer4View"],
  ])("keeps the printed name of a hosting controller over %s", (_, typeArguments) => {
    const rawName = `_TtGC7SwiftUI19UIHostingController${typeArguments}_`;
    expect(readHosting(typeArguments)).toEqual({ kind: "unresolved", rawName });
  });

  it("keeps the printed name of a nested class", () => {
    const rawName = "_TtCC5Notes5Outer5Inner";
    expect(readControllerName(rawName)).toEqual({ kind: "unresolved", rawName });
  });
});
