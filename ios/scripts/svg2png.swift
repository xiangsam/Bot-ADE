// An SVG as a square PNG with a clear ground, drawn by WebKit (AppKit's own SVG misses filters):
//   swift svg2png.swift <in.svg> <out.png> <pixels>
import AppKit
import WebKit

let a = CommandLine.arguments
let svg = (try? String(contentsOfFile: a[1], encoding: .utf8)) ?? ""
let px = a.count == 4 ? Int(a[3]) ?? 0 : 0
if svg.isEmpty || px <= 0 { exit(1) }

final class Shot: NSObject, WKNavigationDelegate {
  func webView(_ web: WKWebView, didFinish _: WKNavigation!) {
    let c = WKSnapshotConfiguration()
    c.afterScreenUpdates = true
    web.takeSnapshot(with: c) { image, _ in
      guard let image, let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { exit(1) }
      NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
      NSGraphicsContext.current?.imageInterpolation = .high
      image.draw(in: NSRect(x: 0, y: 0, width: px, height: px))
      NSGraphicsContext.current?.flushGraphics()
      guard let data = rep.representation(using: .png, properties: [:]), (try? data.write(to: URL(fileURLWithPath: a[2]))) != nil else { exit(1) }
      exit(0)
    }
  }
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let web = WKWebView(frame: NSRect(x: 0, y: 0, width: px, height: px))
web.setValue(false, forKey: "drawsBackground")
let shot = Shot()
web.navigationDelegate = shot
web.loadHTMLString("<style>*{margin:0}svg{display:block;width:100vw;height:100vh}</style>\(svg)", baseURL: nil)
DispatchQueue.main.asyncAfter(deadline: .now() + 20) { exit(1) }
app.run()
