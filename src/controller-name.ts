import { readGenericClass, readHostedView } from "./encoded-swift-name.js";

/**
 * A view controller named as the app's code declares it: its class, or the SwiftUI view a hosting controller
 * hosts. A name UIKit prints in a form not read here stays as printed, so it is never tied to the wrong code.
 */
export type ControllerName =
  | { kind: "viewController"; name: string; module?: string }
  | { kind: "swiftUIView"; name: string; module: string }
  | { kind: "unresolved"; rawName: string };

/**
 * Reads a class name as UIKit prints it: `Notes.NoteViewController` for a Swift class, `NoteViewController` for an
 * Objective-C or `@objc(NoteViewController)` one, Swift's encoded name (a "mangled" name) for a generic Swift class.
 */
export function readControllerName(className: string): ControllerName {
  if (!isEncodedSwiftName(className)) return { kind: "viewController", ...splitModule(className) };
  const controller = readGenericClass(className);
  if (controller === undefined) return { kind: "unresolved", rawName: className };
  const { module, name } = controller;
  if (module !== "SwiftUI" || name !== "UIHostingController") return { kind: "viewController", module, name };
  const view = readHostedView(controller.rest);
  if (view === undefined) return { kind: "unresolved", rawName: className };
  return { kind: "swiftUIView", module: view.module, name: view.name };
}

function isEncodedSwiftName(className: string): boolean {
  return className.startsWith("_Tt");
}

function splitModule(className: string): { name: string; module?: string } {
  const dot = className.indexOf(".");
  if (dot === -1) return { name: className };
  return { module: className.slice(0, dot), name: className.slice(dot + 1) };
}
