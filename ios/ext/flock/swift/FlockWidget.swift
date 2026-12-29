// The extension: the flock's card (FlockCard.swift) on the lock screen and in the Dynamic Island.
import ActivityKit
import SwiftUI
import WidgetKit

@available(iOS 16.2, *)
struct FlockLiveActivity: Widget {
  var body: some WidgetConfiguration {
    ActivityConfiguration(for: FlockAttributes.self) { context in
      FlockCard(state: context.state, old: context.isStale)
        .widgetURL(context.state.url)
    } dynamicIsland: { context in
      let s = context.state
      let old = context.isStale
      return DynamicIsland {
        DynamicIslandExpandedRegion(.leading) { Collie(state: s, old: old, size: 40).padding(.leading, 4) }
        DynamicIslandExpandedRegion(.center) { FlockCard(state: s, old: old, island: true) }
      } compactLeading: {
        Collie(state: s, old: old, size: 22)
      } compactTrailing: {
        Count(state: s, old: old)
      } minimal: {
        // With another app's beside it there is room for one thing: the number, once someone asks.
        if s.needs > 0 && !old { Count(state: s, old: old) } else { Collie(state: s, old: old, size: 22) }
      }
      .widgetURL(s.url)
      .keylineTint(s.needs > 0 && !old ? .needs : nil)
    }
  }
}

@main
struct FlockBundle: WidgetBundle {
  init() {
    Collie.picture = { name in
      Bundle.main.path(forResource: name, ofType: "png").flatMap(UIImage.init(contentsOfFile:)).map(Image.init(uiImage:))
    }
  }
  @WidgetBundleBuilder
  var body: some Widget {
    if #available(iOS 16.2, *) { FlockLiveActivity() }
  }
}
