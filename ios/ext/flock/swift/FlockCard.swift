// How the flock looks on the lock screen and in the Dynamic Island. Only SwiftUI here, so that
// scripts/cards.sh can draw every state on the Mac; FlockWidget.swift puts it into the activity.
//
// The rules (ios/DESIGN.md): the work is named, the number is second. Amber only for who needs you, blue for
// work. Nothing moves but the system's own clock. News older than half an hour says how old it is.
import SwiftUI

extension Color {
  static let needs = Color(red: 1, green: 0.62, blue: 0.04)
  static let work = Color(red: 0.04, green: 0.52, blue: 1)
}

/// The app's words are English, and so are the times between them, whatever the phone speaks.
let english = Locale(identifier: "en_US")

/// Amber words: darker on the light card, where the dot's own amber can't be read.
struct Amber: ViewModifier {
  @Environment(\.colorScheme) private var scheme
  func body(content: Content) -> some View {
    content.foregroundStyle(scheme == .dark ? Color(red: 1, green: 0.7, blue: 0.25) : Color(red: 0.7, green: 0.31, blue: 0))
  }
}

extension FlockState {
  var url: URL? { link.flatMap(URL.init(string:)) }
  var over: Bool { needs == 0 && working == 0 }
  var asking: [Row] { rows.filter { $0.ask != nil } }
  var busy: [Row] { rows.filter { $0.ask == nil } }
  /// The card is about this one alone.
  var only: Row? { needs == 1 ? asking.first : needs == 0 && working == 1 ? busy.first : nil }
  var needsWords: String { "\(needs) \(needs == 1 ? "needs" : "need") you" }
  var workWords: String { "\(working) working" }
}

/// The collie as the flock has it: ears up when someone needs you, down at work, asleep when the news is old.
struct Collie: View {
  static var picture: (String) -> Image? = { _ in nil }
  let state: FlockState
  let old: Bool
  let size: CGFloat
  /// (iOS leaves a picture out of the island's smallest form when it has too many pixels: a small one there.)
  private var name: String { (old ? "sleep" : state.needs > 0 ? "alert" : state.working > 0 ? "work" : "happy") + (size < 30 ? "-small" : "") }
  var body: some View {
    (Self.picture(name) ?? Image(systemName: "dog.fill")).resizable().scaledToFit()
      .frame(width: size, height: size)
      .opacity(old ? 0.6 : 1)
      .accessibilityHidden(true)
  }
}

/// How long it has worked: the system counts, so it needs no news.
struct Clock: View {
  let since: Date
  var body: some View {
    Text(since, style: .timer).monospacedDigit().multilineTextAlignment(.trailing).lineLimit(1)
      .frame(maxWidth: 74, alignment: .trailing)
      .accessibilityLabel(Text("Working since \(since, style: .time)"))
  }
}

/// Who it is, by shape and colour both: a full amber dot asks, an open blue ring works.
struct Mark: View {
  let row: FlockState.Row
  var body: some View {
    Group {
      if row.failed == true { Circle().fill(.red) }
      else if row.ask != nil { Circle().fill(Color.needs) }
      else { Circle().strokeBorder(Color.work, lineWidth: row.wait == nil ? 2 : 1).overlay { if row.wait != nil { Circle().fill(Color.work).padding(3) } } }
    }
    .frame(width: 9, height: 9)
  }
}

struct LineView: View {
  let row: FlockState.Row
  var body: some View {
    HStack(spacing: 9) {
      Mark(row: row)
      Text(row.title).font(.subheadline.weight(.medium)).lineLimit(1)
      Spacer(minLength: 8)
      if let ask = row.ask ?? row.wait {
        Text(ask).font(.footnote).foregroundStyle(.secondary).lineLimit(1).layoutPriority(-1)
      } else if let since = row.since {
        Clock(since: since).font(.footnote).foregroundStyle(.secondary)
      }
    }
    .accessibilityElement(children: .combine)
  }
}

/// Off for pictures made on the Mac, which can't hold a link.
var drawsLinks = true

/// A row that opens its own chat.
struct Pressable<Content: View>: View {
  let link: String?
  @ViewBuilder let content: Content
  var body: some View {
    if drawsLinks, let url = link.flatMap(URL.init(string:)) { Link(destination: url) { content } } else { content }
  }
}

struct FlockCard: View {
  let state: FlockState
  let old: Bool
  /// In the island: the collie stands beside it there, and it is a little tighter.
  var island = false

  var body: some View {
    Group {
      if old { quiet(Text("As of \(state.at, style: .time)"), Text(was)) }
      else if state.over { quiet(Text("All done"), state.ended.map { Text("Finished at \($0, style: .time)") }) }
      else if let r = state.only { one(r) }
      else { several }
    }
    .padding(island ? 0 : 16)
    .environment(\.locale, english)
  }

  private var was: String {
    if state.over { return "Everything was done" }
    return [state.needs > 0 ? "\(state.needs) needed you" : "", state.working > 0 ? "\(state.working) \(state.working == 1 ? "was" : "were") working" : ""].filter { !$0.isEmpty }.joined(separator: " · ")
  }
  @ViewBuilder private func dog(_ size: CGFloat) -> some View {
    if !island { Collie(state: state, old: old, size: size) }
  }

  private func quiet(_ title: Text, _ line: Text?) -> some View {
    HStack(spacing: 12) {
      dog(40)
      VStack(alignment: .leading, spacing: 2) {
        title.font(.headline)
        if let line { line.font(.subheadline).foregroundStyle(.secondary).lineLimit(1) }
      }
      Spacer(minLength: 0)
    }
    .accessibilityElement(children: .combine)
  }

  /// One to name: its title is the card's, and what it waits for or how long it has worked beside it.
  private func one(_ r: FlockState.Row) -> some View {
    let aside = [r.place, state.needs > 0 && state.working > 0 ? state.workWords : nil].compactMap { $0 }.joined(separator: " · ")
    return HStack(spacing: 12) {
      dog(44)
      VStack(alignment: .leading, spacing: 2) {
        Text(r.title).font(.headline).lineLimit(1)
        if let ask = r.ask {
          Text(ask).font(.subheadline).modifier(Amber()).lineLimit(1)
          if !aside.isEmpty { Text(aside).font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
        } else {
          Text([r.wait ?? "Working", aside].filter { !$0.isEmpty }.joined(separator: " · ")).font(.subheadline).foregroundStyle(.secondary).lineLimit(1)
        }
      }
      Spacer(minLength: 4)
      if r.ask != nil {
        Pressable(link: r.link) {
          Text(r.failed == true ? "Open" : "Answer").font(.subheadline.weight(.semibold)).foregroundStyle(Color.black)
            .padding(.horizontal, 14).frame(height: 34)
            .background(Color.needs, in: Capsule())
        }
      } else if let since = r.since {
        Clock(since: since).font(.title3.weight(.medium)).foregroundStyle(Color.work)
      }
    }
  }

  private var several: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 10) {
        dog(28)
        if state.needs > 0 { Text(state.needsWords).font(.headline).modifier(Amber()) }
        else { Text(state.workWords).font(.headline) }
        Spacer(minLength: 0)
        if state.needs > 0 && state.working > 0 { Text(state.workWords).font(.footnote).foregroundStyle(.secondary) }
      }
      VStack(spacing: 8) {
        // The system cuts a card at 160 pt: three lines fit, two in the island.
        ForEach(Array((state.needs > 0 ? state.asking : state.busy).prefix(island ? 2 : 3).enumerated()), id: \.offset) { _, r in
          Pressable(link: r.link) { LineView(row: r) }
        }
      }
    }
  }
}

/// The one number that matters, beside the camera: full amber for who needs you, plain blue for who works.
struct Count: View {
  let state: FlockState
  let old: Bool
  var body: some View {
    if old { Image(systemName: "clock").font(.footnote).foregroundStyle(.secondary) }
    else if state.over { Image(systemName: "checkmark").font(.footnote.weight(.bold)).foregroundStyle(.green) }
    else if state.needs > 0 {
      Text("\(state.needs)").font(.footnote.weight(.bold)).monospacedDigit().foregroundStyle(Color.black)
        .padding(.horizontal, 7).frame(minWidth: 22, minHeight: 22).background(Color.needs, in: Capsule())
        .accessibilityLabel(state.needsWords)
    } else {
      Text("\(state.working)").font(.body.weight(.semibold)).monospacedDigit().foregroundStyle(Color.work)
        .accessibilityLabel(state.workWords)
    }
  }
}
