// The card on the lock screen and in the Dynamic Island: Shepherd's collie and how its flock stands, in the
// words of the app's home page. Amber only when someone needs you; nothing on it moves or counts by itself
// but times the system keeps, so it stays true between two updates.
import ActivityKit
import SwiftUI
import WidgetKit

private extension Color {
  static let needs = Color(red: 1, green: 0.62, blue: 0.04)
  static let work = Color(red: 0.04, green: 0.52, blue: 1)
}

/// The collie as the flock has it: ears up when someone needs you, down at work, asleep when the news is old.
private struct Collie: View {
  let state: FlockAttributes.ContentState
  let old: Bool
  let size: CGFloat
  var name: String { old ? "sleep" : state.needs > 0 ? "alert" : state.working > 0 ? "work" : "happy" }
  var body: some View {
    Group {
      if let path = Bundle.main.path(forResource: name, ofType: "png"), let image = UIImage(contentsOfFile: path) {
        Image(uiImage: image).resizable().scaledToFit()
      } else {
        Image(systemName: "dog.fill").resizable().scaledToFit()
      }
    }
    .frame(width: size, height: size)
    .opacity(old ? 0.6 : 1)
    .accessibilityHidden(true)
  }
}

private extension FlockAttributes.ContentState {
  var over: Bool { needs == 0 && working == 0 }
  /// "2 need you · 4 working", as the home page says it.
  func headline(old: Bool) -> Text {
    if old { return Text("As of \(at, style: .time)") }
    if over { return Text("All done") }
    let asks = Text("\(needs) \(needs == 1 ? "needs" : "need") you").foregroundColor(.needs)
    if needs > 0 && working > 0 { return asks + Text(" · \(working) working") }
    return needs > 0 ? asks : Text("\(working) working")
  }
  /// The line under it.
  func detail(old: Bool) -> Text? {
    if old { return Text(over ? "Everything was done" : [needs > 0 ? "\(needs) needed you" : "", working > 0 ? "\(working) \(working == 1 ? "was" : "were") working" : ""].filter { !$0.isEmpty }.joined(separator: " · ")) }
    if over { return Text("Finished at \(at, style: .time)") }
    return title.map { Text($0) }
  }
  /// The quiet line: what it asks and where, or since when it works.
  func note(old: Bool) -> Text? {
    if old { return Text("Open Shepherd to refresh") }
    if over { return nil }
    let place = place.map { Text(" · \($0)") } ?? Text("")
    if let ask { return Text(ask) + place }
    if let since { return Text("Since \(since, style: .time)") + place }
    return self.place.map { Text($0) }
  }
  var url: URL? { link.flatMap(URL.init(string:)) }
}

private struct LockCard: View {
  let state: FlockAttributes.ContentState
  let old: Bool
  var body: some View {
    HStack(alignment: .center, spacing: 14) {
      Collie(state: state, old: old, size: 48)
      VStack(alignment: .leading, spacing: 2) {
        state.headline(old: old).font(.headline)
        if let d = state.detail(old: old) { d.font(.subheadline).lineLimit(1) }
        if let n = state.note(old: old) { n.font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
      }
      Spacer(minLength: 0)
    }
    .padding(.horizontal, 16)
    .padding(.vertical, 14)
    .opacity(old ? 0.75 : 1)
    .accessibilityElement(children: .combine)
  }
}

@available(iOS 16.2, *)
struct FlockLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: FlockAttributes.self) { context in
      LockCard(state: context.state, old: context.isStale)
        .widgetURL(context.state.url)
    } dynamicIsland: { context in
      let s = context.state
      let old = context.isStale
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { Collie(state: s, old: old, size: 44).padding(.leading, 4) }
        DynamicIslandExpandedRegion(.center) {
          VStack(alignment: .leading, spacing: 2) {
            s.headline(old: old).font(.headline)
            if let d = s.detail(old: old) { d.font(.subheadline).lineLimit(1) }
            if let n = s.note(old: old) { n.font(.footnote).foregroundStyle(.secondary).lineLimit(1) }
          }
          .frame(maxWidth: .infinity, alignment: .leading)
        }
      } compactLeading: {
        Collie(state: s, old: old, size: 22)
      } compactTrailing: {
        // The one number that matters: who needs you, else who works.
        Text("\(s.needs > 0 ? s.needs : s.working)")
          .font(.body.weight(.semibold))
          .monospacedDigit()
          .foregroundColor(old ? .secondary : s.needs > 0 ? .needs : .work)
          .accessibilityLabel(s.needs > 0 ? "\(s.needs) need you" : "\(s.working) working")
      } minimal: {
        Collie(state: s, old: old, size: 22)
          .overlay(alignment: .topTrailing) {
            if s.needs > 0 && !old { Circle().fill(Color.needs).frame(width: 7, height: 7) }
          }
      }
      .widgetURL(s.url)
      .keylineTint(s.needs > 0 && !old ? .needs : nil)
    }
  }
}

@main
struct FlockBundle: WidgetBundle {
  @WidgetBundleBuilder
  var body: some Widget {
    if #available(iOS 16.2, *) { FlockLiveActivity() }
  }
}
