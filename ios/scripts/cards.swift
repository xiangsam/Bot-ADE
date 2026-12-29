// Draws the lock screen's card in every state it has, light and dark, and what the island shows, as pictures:
// scripts/cards.sh <folder>. The card itself is ext/flock/swift/FlockCard.swift.
import AppKit
import SwiftUI

typealias Row = FlockState.Row
let now = Date()
let ago = { (min: Double) in now.addingTimeInterval(-min * 60) }
let archive = Row(title: "Rebuild the archive", place: "app", ask: "Wants to run a command", link: "ade://open#1")
let pricing = Row(title: "Pricing page copy", place: "website", ask: "Has a question for you", link: "ade://open#2")
let plan = Row(title: "Split the settings screen into parts", place: "app", ask: "Has a plan to approve", link: "ade://open#3")
let parser = Row(title: "Port the parser", place: "app", since: ago(24.6), link: "ade://open#4")
let tests = Row(title: "Tests for the relay", place: "relay", since: ago(8.2), link: "ade://open#5")
let docs = Row(title: "Release notes", place: "website", since: ago(71), link: "ade://open#6")
let states: [(String, FlockState, Bool)] = [
  ("1-one-asks", .init(at: now, needs: 1, working: 3, rows: [archive, docs, parser]), false),
  ("2-several-ask", .init(at: now, needs: 3, working: 2, rows: [archive, pricing, plan]), false),
  ("3-one-works", .init(at: now, needs: 0, working: 1, rows: [parser]), false),
  ("4-several-work", .init(at: now, needs: 0, working: 4, rows: [docs, parser, tests]), false),
  ("5-done", .init(at: now, needs: 0, working: 0, rows: [], ended: ago(3)), false),
  ("6-old", .init(at: ago(52), needs: 1, working: 3, rows: [archive]), true),
  ("7-failed", .init(at: now, needs: 1, working: 0, rows: [Row(title: "Nightly benchmarks", place: "relay", ask: "Stopped with an error", failed: true)]), false),
  ("8-waits", .init(at: now, needs: 0, working: 2, rows: [Row(title: "Train the ranker", place: "search", wait: "Waiting on a shell"), parser]), false),
]

@main
struct Cards {
  @MainActor static func main() throws {
    let out = URL(fileURLWithPath: CommandLine.arguments[1]), art = CommandLine.arguments[2]
    drawsLinks = false
    Collie.picture = { NSImage(contentsOfFile: "\(art)/\($0).png").map(Image.init(nsImage:)) }
    func save(_ name: String, _ view: some View) throws {
      let r = ImageRenderer(content: view)
      r.scale = 3
      guard let img = r.cgImage, let png = NSBitmapImageRep(cgImage: img).representation(using: .png, properties: [:]) else { return }
      try png.write(to: out.appendingPathComponent("\(name).png"))
    }
    for (name, s, old) in states {
      for dark in [false, true] {
        try save("card-\(name)-\(dark ? "dark" : "light")", FlockCard(state: s, old: old).frame(width: 370).foregroundStyle(dark ? .white : .black)
          .background(dark ? Color(white: 0.13) : Color(white: 0.97), in: RoundedRectangle(cornerRadius: 24, style: .continuous))
          .padding(12).background(dark ? Color(red: 0.05, green: 0.09, blue: 0.2) : Color(red: 0.55, green: 0.68, blue: 0.85)).environment(\.colorScheme, dark ? .dark : .light))
      }
      try save("island-\(name)", VStack(spacing: 14) {
        HStack { Collie(state: s, old: old, size: 22); Spacer(); Count(state: s, old: old) }.padding(.horizontal, 9).frame(width: 230, height: 37).background(.black, in: Capsule())
        HStack(alignment: .center, spacing: 12) { Collie(state: s, old: old, size: 40); FlockCard(state: s, old: old, island: true) }
          .padding(.horizontal, 20).padding(.vertical, 18).frame(width: 370).background(.black, in: RoundedRectangle(cornerRadius: 40, style: .continuous))
      }.foregroundStyle(.white).padding(12).background(Color(white: 0.6)).environment(\.colorScheme, .dark))
    }
  }
}
