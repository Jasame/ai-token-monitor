// Menu bar helper. Shows today's usage from the local monitor and nothing else.
// The server starts it with its port and it ends together with the server.
import AppKit
import SwiftUI

struct Settings: Decodable { var show: String; var menubar: Bool }
struct Budget: Decodable { var today, month, forecast, daily, monthly: Double }
struct Day: Decodable {
    var stamp: String
    var tokens, cache, usd, priorTokens, priorUsd: Double
    var hours: [[Double]]
    var before: [[Double]]
    var models: [Model]
    var budget: Budget
}
struct Model: Decodable, Identifiable {
    var id: String
    var tokens, usd: Double
    init(from decoder: Decoder) throws {
        var list = try decoder.unkeyedContainer()
        id = try list.decode(String.self); tokens = try list.decode(Double.self); usd = try list.decode(Double.self)
    }
}
struct Glance: Decodable { var phase: String; var settings: Settings; var lang: String; var day: Day? }

let port = CommandLine.arguments.dropFirst().first.flatMap { Int($0) } ?? 8765
let site = "http://127.0.0.1:\(port)"

@MainActor final class Store: ObservableObject {
    @Published var data: Glance?
    @Published var offline = false
    var usd: Bool { data?.settings.show == "usd" }
    var english: Bool { data?.lang == "en" }
    func say(_ zh: String, _ en: String) -> String { english ? en : zh }

    func amount(_ n: Double) -> (String, String) {
        let steps: [(Double, String)] = english ? [(1e9, "B"), (1e6, "M"), (1e3, "K")] : [(1e8, "亿"), (1e4, "万")]
        guard let (size, unit) = steps.first(where: { n >= $0.0 }) else { return (String(Int(n)), "") }
        let v = n / size
        return (v >= 100 ? v.formatted(.number.precision(.fractionLength(0))) : String(format: v >= 10 ? "%.1f" : "%.2f", v), unit)
    }
    func short(_ n: Double) -> String { let (a, b) = amount(n); return b.isEmpty ? a : a + (english ? "" : " ") + b }
    func money(_ n: Double) -> String { n > 0 && n < 0.01 ? "< $0.01" : "$" + n.formatted(.number.precision(.fractionLength(2)).locale(Locale(identifier: "en_US"))) }
    func value(_ tokens: Double, _ cost: Double) -> String { usd ? money(cost) : short(tokens) }

    func load() async {
        var request = URLRequest(url: URL(string: site + "/api/glance")!)
        request.timeoutInterval = 10
        do {
            let (body, _) = try await URLSession.shared.data(for: request)
            let fresh = try JSONDecoder().decode(Glance.self, from: body)
            offline = false
            data = fresh
        } catch { offline = true }
    }
    func set(_ values: [String: Any]) {
        var request = URLRequest(url: URL(string: site + "/api/settings")!)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: values)
        Task { _ = try? await URLSession.shared.data(for: request); await load() }
    }
}

extension Color {
    init(light: UInt32, dark: UInt32) {
        self.init(nsColor: NSColor(name: nil) { look in
            let v = look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
            return NSColor(srgbRed: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
        })
    }
    static let cache = Color(light: 0x7ccbb0, dark: 0x2f8a70)
    static let rest = Color(light: 0x0f5f4d, dark: 0xc9f7e3)
    static let over = Color(light: 0xb4551d, dark: 0xffae7a)
}

struct Chart: View {
    var day: Day
    var usd: Bool
    @State private var grown = false
    @Environment(\.accessibilityReduceMotion) private var calm
    var body: some View {
        let now = day.hours.map { usd ? [$0[2], 0] : [$0[0], $0[1]] }
        let past = day.before.map { $0[usd ? 1 : 0] }
        let peak = max(now.map { $0[0] + $0[1] }.max() ?? 0, past.max() ?? 0, 0.000001)
        GeometryReader { box in
            let slot = box.size.width / 24, h = box.size.height
            ZStack(alignment: .bottomLeading) {
                ForEach(0..<24, id: \.self) { i in
                    VStack(spacing: 0) {
                        Rectangle().fill(Color.rest).frame(height: h * now[i][1] / peak)
                        Rectangle().fill(usd ? Color.rest : Color.cache).frame(height: h * now[i][0] / peak)
                    }
                    .frame(width: slot * 0.72)
                    .scaleEffect(y: grown ? 1 : 0, anchor: .bottom)
                    .animation(calm ? nil : .spring(response: 0.55, dampingFraction: 0.82).delay(Double(i) * 0.012), value: grown)
                    .offset(x: slot * (Double(i) + 0.14))
                }
                Path { p in
                    for (i, v) in past.enumerated() {
                        let y = h - h * v / peak
                        if i == 0 { p.move(to: CGPoint(x: 0, y: y)) } else { p.addLine(to: CGPoint(x: slot * Double(i), y: y)) }
                        p.addLine(to: CGPoint(x: slot * Double(i + 1), y: y))
                    }
                }.stroke(Color.secondary.opacity(0.7), lineWidth: 1)
            }
        }
        .onAppear { grown = true }
    }
}

struct Meter: View {
    var title: String
    var spent, limit: Double
    @ObservedObject var store: Store
    var body: some View {
        let share = limit > 0 ? spent / limit : 0
        VStack(alignment: .leading, spacing: 5) {
            HStack { Text(title).foregroundStyle(.secondary); Spacer(); Text(store.money(spent) + (limit > 0 ? " / " + store.money(limit) : "")).monospacedDigit() }
            if limit > 0 {
                GeometryReader { box in
                    ZStack(alignment: .leading) {
                        Rectangle().fill(Color.primary.opacity(0.08))
                        Rectangle().fill(share >= 1 ? Color.over : Color.rest).frame(width: box.size.width * min(1, share))
                    }
                }.frame(height: 5)
            }
        }.font(.system(size: 12))
    }
}

struct Panel: View {
    @ObservedObject var store: Store
    var open: () -> Void
    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if let day = store.data?.day {
                let parts = store.usd ? (store.money(day.usd), "") : store.amount(day.tokens)
                VStack(alignment: .leading, spacing: 1) {
                    HStack {
                        Text(store.say("今天", "Today")).font(.system(size: 13, weight: .semibold))
                        Spacer()
                        Text(store.offline ? store.say("连接中断", "Offline") : String(day.stamp.dropFirst(11).prefix(5))).font(.system(size: 12)).foregroundStyle(.secondary).monospacedDigit()
                    }
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(parts.0).font(.system(size: 44, weight: .semibold)).tracking(-1.6).monospacedDigit()
                        Text(store.usd ? "" : (parts.1.isEmpty ? "" : parts.1 + " ") + "tokens").font(.system(size: 14)).foregroundStyle(.secondary)
                    }
                    Text(change(day)).font(.system(size: 13)).foregroundStyle(.secondary)
                }
                VStack(spacing: 4) {
                    Chart(day: day, usd: store.usd).frame(height: 74).accessibilityHidden(true)
                    HStack { ForEach(["00", "06", "12", "18"], id: \.self) { Text($0); Spacer() } }.font(.system(size: 10)).foregroundStyle(.secondary)
                }
                if !day.models.isEmpty {
                    VStack(spacing: 5) {
                        ForEach(day.models.prefix(3)) { m in
                            HStack { Text(m.id).lineLimit(1); Spacer(); Text(store.value(m.tokens, m.usd)).monospacedDigit().fontWeight(.medium) }
                        }
                    }.font(.system(size: 13))
                }
                Divider()
                if day.budget.daily > 0 { Meter(title: store.say("今天预算", "Today"), spent: day.budget.today, limit: day.budget.daily, store: store) }
                Meter(title: store.say("本月", "This month"), spent: day.budget.month, limit: day.budget.monthly, store: store)
                HStack { Text(store.say("本月预计", "Month-end forecast")).foregroundStyle(.secondary); Spacer(); Text(store.money(day.budget.forecast)).monospacedDigit() }.font(.system(size: 12))
            } else {
                Text(store.offline ? store.say("监测服务没有响应", "The monitor is not responding") : store.say("正在读取本机日志", "Reading local logs")).font(.system(size: 13)).foregroundStyle(.secondary).padding(.vertical, 24)
            }
            HStack(spacing: 8) {
                Button(store.say("打开监测", "Open monitor"), action: open).keyboardShortcut(.defaultAction)
                Spacer()
                Picker("", selection: Binding(get: { store.usd }, set: { store.set(["show": $0 ? "usd" : "tokens"]) })) {
                    Text(store.say("用量", "Usage")).tag(false); Text(store.say("费用", "Cost")).tag(true)
                }.pickerStyle(.segmented).labelsHidden().frame(width: 116)
            }
        }
        .padding(18).frame(width: 316)
    }
    func change(_ day: Day) -> String {
        let a = store.usd ? day.usd : day.tokens, b = store.usd ? day.priorUsd : day.priorTokens
        if b <= 0 { return store.say("昨天此刻没有记录", "Nothing logged by this time yesterday") }
        let r = (a - b) / b, p = abs(r).formatted(.percent.precision(.fractionLength(0)))
        if abs(r) < 0.005 { return store.say("与昨天此刻持平", "Level with yesterday at this time") }
        if r > 9 { return store.say("是昨天此刻的 \(Int((r + 1).rounded())) 倍", "\(Int((r + 1).rounded())) times yesterday at this time") }
        return r > 0 ? store.say("比昨天此刻多 \(p)", "\(p) more than yesterday at this time") : store.say("比昨天此刻少 \(p)", "\(p) less than yesterday at this time")
    }
}

@MainActor final class App: NSObject, NSApplicationDelegate {
    let store = Store(), popover = NSPopover()
    var item: NSStatusItem!
    let parent = getppid()

    func applicationDidFinishLaunching(_ note: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        item.button?.image = NSImage(size: NSSize(width: 13, height: 13), flipped: false) { _ in
            NSColor.black.setFill()
            for (x, h) in [(0.5, 6.5), (5.0, 12.5), (9.5, 9.0)] { NSBezierPath(rect: NSRect(x: x, y: 0, width: 3, height: h)).fill() }
            return true
        }
        item.button?.image?.isTemplate = true
        item.button?.imagePosition = .imageLeading
        item.button?.font = .monospacedDigitSystemFont(ofSize: 13, weight: .regular)
        item.button?.target = self
        item.button?.action = #selector(press)
        item.button?.sendAction(on: [.leftMouseUp, .rightMouseUp])
        popover.behavior = .transient
        Task { await refresh() }
        Timer.scheduledTimer(withTimeInterval: 20, repeats: true) { [weak self] _ in Task { @MainActor in await self?.refresh() } }
        Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in Task { @MainActor in if let self, getppid() != self.parent { NSApp.terminate(nil) } } }
    }
    func refresh() async {
        await store.load()
        let day = store.data?.day
        item.button?.title = day.map { " " + store.value($0.tokens, $0.usd) } ?? ""
        item.button?.appearsDisabled = store.offline
        item.button?.setAccessibilityLabel("AI Token Monitor" + (item.button?.title ?? ""))
        if let day { item.button?.toolTip = store.short(day.tokens) + " tokens · " + store.money(day.usd) }
    }
    @objc func press() {
        if NSApp.currentEvent?.type == .rightMouseUp { return menu() }
        if popover.isShown { return popover.performClose(nil) }
        guard let button = item.button else { return }
        let host = NSHostingController(rootView: Panel(store: store) { [weak self] in self?.open() })
        if #available(macOS 13, *) { host.sizingOptions = .preferredContentSize }
        popover.contentViewController = host
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        NSApp.activate(ignoringOtherApps: true)
        Task { await refresh() }
    }
    func menu() {
        let menu = NSMenu()
        menu.addItem(withTitle: store.say("打开监测", "Open Monitor"), action: #selector(open), keyEquivalent: "").target = self
        menu.addItem(.separator())
        menu.addItem(withTitle: store.say("隐藏菜单栏图标", "Hide Menu Bar Icon"), action: #selector(hide), keyEquivalent: "").target = self
        item.menu = menu
        item.button?.performClick(nil)
        item.menu = nil
    }
    @objc func open() { popover.performClose(nil); NSWorkspace.shared.open(URL(string: site + "/")!) }
    /* The server stops this process when the setting is off. It can be switched on again on the page. */
    @objc func hide() { store.set(["menubar": false]) }
}

// "--picture file" draws the panel into an image. Used to check the design without a screen.
@MainActor func picture(_ store: Store, _ path: String) async {
    await store.load()
    let view = NSHostingView(rootView: Panel(store: store) {}.background(Color(nsColor: .windowBackgroundColor)))
    let window = NSWindow(contentRect: NSRect(origin: .zero, size: view.fittingSize), styleMask: .borderless, backing: .buffered, defer: false)
    if CommandLine.arguments.contains("--dark") { window.appearance = NSAppearance(named: .darkAqua) }
    window.contentView = view
    window.setFrameOrigin(NSPoint(x: -4000, y: -4000))
    window.orderFront(nil)
    try? await Task.sleep(nanoseconds: 1_500_000_000)
    if let image = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
        view.cacheDisplay(in: view.bounds, to: image)
        try? image.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }
    exit(0)
}
@MainActor enum Run {
    static let delegate = App()
    static func start() {
        let app = NSApplication.shared
        if let i = CommandLine.arguments.firstIndex(of: "--picture"), CommandLine.arguments.count > i + 1 {
            Task { await picture(delegate.store, CommandLine.arguments[i + 1]) }
        } else { app.delegate = delegate }
        app.setActivationPolicy(.accessory)
        app.run()
    }
}
MainActor.assumeIsolated { Run.start() }
