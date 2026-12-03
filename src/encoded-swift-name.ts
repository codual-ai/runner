type TypeKind = "class" | "struct" | "enum";

export interface QualifiedType {
  kind: TypeKind;
  module: string;
  name: string;
  /** What the encoded name goes on to say after this type. */
  rest: string;
}

/**
 * The class a generic Swift class's runtime name starts with: `Notes.HostingController` for
 * `_TtGC5Notes17HostingControllerVS_11AccountView_`. Undefined for any other shape, such as a nested class.
 */
export function readGenericClass(encoded: string): QualifiedType | undefined {
  const genericMark = "_TtG";
  if (!encoded.startsWith(genericMark)) return undefined;
  const type = readQualifiedType(encoded.slice(genericMark.length));
  return type?.kind === "class" ? type : undefined;
}

/**
 * The view named first in a SwiftUI hosting controller's type arguments: an app's struct or enum, alone or as the
 * content of `ModifiedContent`. Undefined for any other shape, so a modifier or a model is never taken for it.
 */
export function readHostedView(typeArguments: string): QualifiedType | undefined {
  const view = readQualifiedType(skipModifiedContent(typeArguments));
  return view === undefined || view.kind === "class" ? undefined : view;
}

/** In a hosting controller's name `S_` refers back to SwiftUI and `S1_` to `ModifiedContent`, once it is written. */
function skipModifiedContent(typeArguments: string): string {
  const written = "GVS_15ModifiedContent";
  const referredBack = "GS1_";
  if (!typeArguments.startsWith(written)) return typeArguments;
  let content = typeArguments.slice(written.length);
  while (content.startsWith(referredBack)) content = content.slice(referredBack.length);
  return content;
}

/**
 * Reads a type written as its kind letter, module and name, such as `V5Notes8HomeView`. Undefined for a nested
 * type and for a module referred back to (`S_`), which is how SwiftUI's own types are written here.
 */
function readQualifiedType(text: string): QualifiedType | undefined {
  const kindLetters: Readonly<Record<string, TypeKind>> = { C: "class", V: "struct", O: "enum" };
  const kind = kindLetters[text.charAt(0)];
  const module = readIdentifier(text.slice(1));
  const name = module === undefined ? undefined : readIdentifier(module.rest);
  if (kind === undefined || module === undefined || name === undefined) return undefined;
  return { kind, module: module.text, name: name.text, rest: name.rest };
}

/** Reads a name written as its length then its letters, such as `8HomeView`. */
function readIdentifier(text: string): { text: string; rest: string } | undefined {
  let lengthEnd = 0;
  while (isDigit(text.charAt(lengthEnd))) lengthEnd += 1;
  const end = lengthEnd + Number(text.slice(0, lengthEnd));
  if (end === lengthEnd || end > text.length) return undefined;
  return { text: text.slice(lengthEnd, end), rest: text.slice(end) };
}

function isDigit(char: string): boolean {
  return char >= "0" && char <= "9";
}
