// Which keys type a piece of text on a US keyboard, so text can be typed on the phone the way a person would.
import Foundation

/// A key to press for one character, with Shift held or not.
struct KeyStroke: Equatable {
  let usage: UInt32
  let isShifted: Bool
}

/// The keys that type `text`, in order; nil when it has a character a US keyboard can't type, such as an emoji or
/// an accented letter, or a line break or tab, which typed would press Return or Tab rather than insert text.
func keyStrokes(for text: String) -> [KeyStroke]? {
  var strokes: [KeyStroke] = []
  for character in text {
    guard character.isASCII, !character.isNewline, character != "\t" else { return nil }
    guard let stroke = keyStroke(for: character) else { return nil }
    strokes.append(stroke)
  }
  return strokes
}

private func keyStroke(for character: Character) -> KeyStroke? {
  if let usage = letterUsage(character.lowercased()) {
    return KeyStroke(usage: usage, isShifted: character.isUppercase)
  }
  if let usage = unshifted[character] { return KeyStroke(usage: usage, isShifted: false) }
  if let usage = shifted[character] { return KeyStroke(usage: usage, isShifted: true) }
  return nil
}

/// a to z are the usages 4 to 29.
private func letterUsage(_ text: String) -> UInt32? {
  guard text.count == 1, let scalar = text.unicodeScalars.first, ("a"..."z").contains(scalar) else { return nil }
  return scalar.value - UnicodeScalar("a").value + 4
}

/// The usages are from the USB HID keyboard page: 1 to 9 are 30 to 38 and 0 is 39, then Space and the punctuation
/// keys.
private let unshifted: [Character: UInt32] = [
  "1": 30, "2": 31, "3": 32, "4": 33, "5": 34, "6": 35, "7": 36, "8": 37, "9": 38, "0": 39,
  " ": 44, "-": 45, "=": 46, "[": 47, "]": 48, "\\": 49, ";": 51, "'": 52, "`": 53,
  ",": 54, ".": 55, "/": 56,
]

/// The same keys with Shift held.
private let shifted: [Character: UInt32] = [
  "!": 30, "@": 31, "#": 32, "$": 33, "%": 34, "^": 35, "&": 36, "*": 37, "(": 38, ")": 39,
  "_": 45, "+": 46, "{": 47, "}": 48, "|": 49, ":": 51, "\"": 52, "~": 53, "<": 54, ">": 55, "?": 56,
]
