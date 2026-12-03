// 화면 밖 창에 WKWebView(앱과 같은 WebKit)를 띄워 주소를 열고 몇 초 뒤 그림을 저장한다. 사용자 화면은 건드리지 않는다.
// swiftc -O -o /tmp/snap office-tauri/scripts/snap.swift
// /tmp/snap "http://localhost:1420/?pick=w1:p1" out.png [기다릴 초] [찍기 전에 돌릴 자바스크립트] [그 뒤 기다릴 초, 기본 1]
// 예: 메뉴를 열고 찍기 "document.querySelectorAll('.row-more')[0].click()"
// 화면 합성 문제(레이어)는 이 그림에 안 나올 수 있다. 그때는 실제 앱을 screencapture -l <창 번호>로 찍는다.
import AppKit
import WebKit

let args = CommandLine.arguments
let url = URL(string: args[1])!
let out = args[2]
let wait = Double(args.count > 3 ? args[3] : "4")!
// 찍기 전에 돌릴 자바스크립트 (예: 단추 누르기)
let script = args.count > 4 ? args[4] : ""
// 자바스크립트를 돌린 뒤 찍기까지 (여러 단계를 누르는 시험은 길게)
let after = Double(args.count > 5 ? args[5] : "1")!

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let frame = NSRect(x: -20000, y: -20000, width: 1440, height: 900)
let window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
let web = WKWebView(frame: NSRect(origin: .zero, size: frame.size), configuration: WKWebViewConfiguration())
window.contentView = web
window.orderBack(nil)
web.load(URLRequest(url: url))
DispatchQueue.main.asyncAfter(deadline: .now() + wait) {
  if !script.isEmpty { web.evaluateJavaScript(script) }
}
DispatchQueue.main.asyncAfter(deadline: .now() + wait + after) {
  let cfg = WKSnapshotConfiguration()
  web.takeSnapshot(with: cfg) { image, error in
    if let image, let tiff = image.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
       let png = rep.representation(using: .png, properties: [:]) {
      try? png.write(to: URL(fileURLWithPath: out))
      print("saved")
    } else {
      print("snapshot failed: \(String(describing: error))")
    }
    exit(0)
  }
}
app.run()
