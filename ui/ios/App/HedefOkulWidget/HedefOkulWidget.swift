import SwiftUI
import WidgetKit

// Issue #1452: home screen widgets of the student app. The app writes a JSON snapshot into the shared App Group
// (`WidgetBridgePlugin`); the widgets only read it. Tapping opens the app on the matching screen.

private let appGroup = "group.com.mtafasahin.hedefokul"
private let snapshotKey = "widgetSnapshot"
private let linkBase = "com.mtafasahin.hedefokul://open/"

// MARK: - Snapshot (same shape as `WidgetSnapshot` in the web app)

struct WidgetSnapshot: Codable {
    struct NextItem: Codable { let kind: String; let title: String; let detail: String }
    struct Today: Codable { let open: Int; let done: Int; let minutes: Int; let next: NextItem? }
    struct Streak: Codable { let weeks: Int; let studied: Int; let goal: Int; let days: [Bool]; let todayIndex: Int; let freezes: Int }
    struct Topic: Codable { let name: String; let level: String; let trend: String }
    struct Focus: Codable { let topic: String; let subject: String }
    struct Progress: Codable { let movedUp: Int; let topics: [Topic]; let focus: Focus? }

    let v: Int
    let updatedAt: String
    let lang: String
    let today: Today?
    let streak: Streak?
    let progress: Progress?

    static func load() -> WidgetSnapshot? {
        guard let json = UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey), let data = json.data(using: .utf8) else { return nil }
        return try? JSONDecoder().decode(WidgetSnapshot.self, from: data)
    }

    static let sample = WidgetSnapshot(
        v: 1, updatedAt: "", lang: "tr",
        today: Today(open: 2, done: 2, minutes: 35, next: NextItem(kind: "Ödev · yarın bitiyor", title: "Kesirler deneme testi", detail: "20 soru · yaklaşık 25 dk")),
        streak: Streak(weeks: 7, studied: 2, goal: 4, days: [true, true, false, false, false, false, false], todayIndex: 1, freezes: 1),
        progress: Progress(movedUp: 2, topics: [
            Topic(name: "Çokgenler", level: "Mastered", trend: "up"),
            Topic(name: "Doğal Sayılarda İşlemler", level: "Proficient", trend: "up"),
            Topic(name: "Açıların Ölçüsü", level: "Familiar", trend: "down"),
        ], focus: Focus(topic: "Kesirler", subject: "Matematik"))
    )
}

// MARK: - Text (Turkish first, English when the app language is English)

private struct Words {
    let en: Bool
    var today: String { en ? "Today" : "Bugün" }
    var streak: String { en ? "Streak" : "Seri" }
    var weeks: String { en ? "weeks" : "hafta" }
    var progress: String { en ? "My progress" : "Gelişimim" }
    var nextStep: String { en ? "Next step" : "Sıradaki adım" }
    var allDone: String { en ? "All done for today" : "Bugünün işleri bitti" }
    var nothing: String { en ? "Nothing planned today" : "Bugün planlı iş yok" }
    var openApp: String { en ? "Open the app to see your day" : "Gününü görmek için uygulamayı aç" }
    func thisWeek(_ s: Int, _ g: Int) -> String { en ? "This week \(s) / \(g) days" : "Bu hafta \(s) / \(g) gün" }
    func movedUp(_ n: Int) -> String {
        if n == 0 { return en ? "Every correct answer counts" : "Her doğru cevap seviyeni yükseltir" }
        return en ? "\(n) topics moved up this week" : "Bu hafta \(n) konu seviye atladı"
    }
    func level(_ l: String) -> String {
        switch l {
        case "Mastered": return en ? "Mastered" : "Usta"
        case "Proficient": return en ? "Proficient" : "Yetkin"
        case "Familiar": return en ? "Familiar" : "Tanıdık"
        case "Attempted": return en ? "Attempted" : "Denedi"
        default: return en ? "Not started" : "Başlamadın"
        }
    }
}

// MARK: - Colors (the app's light theme tokens)

private extension Color {
    init(hex: UInt32) {
        self.init(red: Double((hex >> 16) & 0xFF) / 255, green: Double((hex >> 8) & 0xFF) / 255, blue: Double(hex & 0xFF) / 255)
    }
    static let action = Color(hex: 0x4A33D1)
    static let ink = Color(hex: 0x211D3A)
    static let inkWeak = Color(hex: 0x5C5A78)
    static let track = Color(hex: 0xE1DEF3)
    static let success = Color(hex: 0x009E52)
    static let danger = Color(hex: 0xB9004B)
    static let warning = Color(hex: 0x8A6100)
}

private func levelColors(_ level: String) -> (Color, Color) {
    switch level {
    case "Mastered": return (Color(hex: 0xD3F7E6), Color(hex: 0x014B2D))
    case "Proficient": return (Color(hex: 0xD9F0FF), Color(hex: 0x003655))
    case "Familiar": return (Color(hex: 0xFFEDBF), Color(hex: 0x4A3400))
    case "Attempted": return (Color(hex: 0xFFE4EF), Color(hex: 0x7A0031))
    default: return (Color(hex: 0xECEAF8), Color(hex: 0x5C5A78))
    }
}

// MARK: - Timeline

struct SnapshotEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot?
}

struct SnapshotProvider: TimelineProvider {
    func placeholder(in context: Context) -> SnapshotEntry { SnapshotEntry(date: .now, snapshot: .sample) }

    func getSnapshot(in context: Context, completion: @escaping (SnapshotEntry) -> Void) {
        completion(SnapshotEntry(date: .now, snapshot: context.isPreview ? (WidgetSnapshot.load() ?? .sample) : WidgetSnapshot.load()))
    }

    /// The app reloads the widgets when it writes a new snapshot; this refresh only keeps the date-based parts current.
    func getTimeline(in context: Context, completion: @escaping (Timeline<SnapshotEntry>) -> Void) {
        let entry = SnapshotEntry(date: .now, snapshot: WidgetSnapshot.load())
        completion(Timeline(entries: [entry], policy: .after(.now.addingTimeInterval(30 * 60))))
    }
}

// MARK: - Shared pieces

private struct Header: View {
    let title: String
    var trailing: String? = nil
    var body: some View {
        HStack(spacing: 6) {
            Image(systemName: "graduationcap.fill")
                .font(.system(size: 11, weight: .bold))
                .foregroundStyle(.white)
                .frame(width: 20, height: 20)
                .background(RoundedRectangle(cornerRadius: 6).fill(LinearGradient(colors: [Color(hex: 0x667EEA), Color(hex: 0x764BA2)], startPoint: .topLeading, endPoint: .bottomTrailing)))
            Text(title).font(.system(size: 14, weight: .bold)).foregroundStyle(Color.ink)
            Spacer(minLength: 4)
            if let trailing { Text(trailing).font(.system(size: 12, weight: .bold)).foregroundStyle(Color.action) }
        }
    }
}

private struct EmptyState: View {
    let text: String
    var body: some View {
        Text(text).font(.system(size: 13, weight: .medium)).foregroundStyle(Color.inkWeak).frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .leading)
    }
}

private extension View {
    /// iOS 17 needs the background through `containerBackground`; older systems paint it in the view.
    @ViewBuilder func widgetSurface() -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            self.containerBackground(Color.white, for: .widget)
        } else {
            self.padding(14).background(Color.white)
        }
    }
}

// MARK: - Today (small + medium)

struct TodayView: View {
    let entry: SnapshotEntry
    @Environment(\.widgetFamily) private var family
    var body: some View {
        let w = Words(en: entry.snapshot?.lang == "en")
        VStack(alignment: .leading, spacing: 8) {
            if let today = entry.snapshot?.today {
                let total = today.open + today.done
                Header(title: w.today, trailing: total > 0 ? "\(today.done) / \(total)" : nil)
                if total > 0 {
                    HStack(spacing: 4) {
                        ForEach(0..<min(total, 8), id: \.self) { i in
                            Capsule().fill(i < today.done ? Color.success : Color.track).frame(height: 6)
                        }
                    }
                }
                if let next = today.next {
                    Text(next.kind.uppercased()).font(.system(size: 10, weight: .bold)).foregroundStyle(Color.danger).lineLimit(1)
                    Text(next.title).font(.system(size: family == .systemSmall ? 14 : 16, weight: .bold)).foregroundStyle(Color.ink).lineLimit(2)
                    if family != .systemSmall {
                        Text(next.detail).font(.system(size: 12)).foregroundStyle(Color.inkWeak).lineLimit(1)
                    }
                } else {
                    EmptyState(text: total > 0 ? w.allDone : w.nothing)
                }
                Spacer(minLength: 0)
            } else {
                Header(title: w.today)
                EmptyState(text: w.openApp)
            }
        }
        .widgetURL(URL(string: linkBase + "today"))
        .widgetSurface()
    }
}

struct TodayWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "HedefOkulToday", provider: SnapshotProvider()) { TodayView(entry: $0) }
            .configurationDisplayName("Bugün")
            .description("Bugünün işleri ve sıradaki iş.")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}

// MARK: - Streak (small)

struct StreakView: View {
    let entry: SnapshotEntry
    var body: some View {
        let w = Words(en: entry.snapshot?.lang == "en")
        VStack(alignment: .leading, spacing: 6) {
            Label(w.streak, systemImage: "flame.fill").font(.system(size: 13, weight: .bold)).foregroundStyle(Color.warning)
            if let s = entry.snapshot?.streak {
                HStack(alignment: .firstTextBaseline, spacing: 4) {
                    Text("\(s.weeks)").font(.system(size: 44, weight: .heavy)).foregroundStyle(Color.ink)
                    Text(w.weeks).font(.system(size: 14, weight: .semibold)).foregroundStyle(Color.ink)
                }
                Spacer(minLength: 0)
                HStack(spacing: 4) {
                    ForEach(0..<7, id: \.self) { i in
                        Circle()
                            .fill(i < s.days.count && s.days[i] ? Color.success : Color.track)
                            .overlay(Circle().stroke(i == s.todayIndex ? Color.action : .clear, lineWidth: 2))
                            .frame(width: 12, height: 12)
                    }
                }
                Text(w.thisWeek(s.studied, s.goal)).font(.system(size: 11)).foregroundStyle(Color.inkWeak)
            } else {
                EmptyState(text: w.openApp)
            }
        }
        .widgetURL(URL(string: linkBase + "today"))
        .widgetSurface()
    }
}

struct StreakWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "HedefOkulStreak", provider: SnapshotProvider()) { StreakView(entry: $0) }
            .configurationDisplayName("Seri")
            .description("Haftalık serin ve bu haftanın günleri.")
            .supportedFamilies([.systemSmall])
    }
}

// MARK: - Progress (medium + large)

struct ProgressMapWidgetView: View {
    let entry: SnapshotEntry
    @Environment(\.widgetFamily) private var family
    var body: some View {
        let w = Words(en: entry.snapshot?.lang == "en")
        VStack(alignment: .leading, spacing: 10) {
            Header(title: w.progress)
            if let p = entry.snapshot?.progress {
                Text(w.movedUp(p.movedUp)).font(.system(size: family == .systemLarge ? 20 : 15, weight: .heavy)).foregroundStyle(Color.ink).lineLimit(2)
                ForEach(Array(p.topics.prefix(family == .systemLarge ? 4 : 2).enumerated()), id: \.offset) { _, topic in
                    let (bg, fg) = levelColors(topic.level)
                    HStack(spacing: 8) {
                        Text(topic.name).font(.system(size: 13)).foregroundStyle(Color.ink).lineLimit(1)
                        Spacer(minLength: 4)
                        Text(w.level(topic.level)).font(.system(size: 11, weight: .bold)).foregroundStyle(fg)
                            .padding(.horizontal, 8).padding(.vertical, 3).background(Capsule().fill(bg))
                        if topic.trend == "up" { Image(systemName: "arrow.up").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.success) }
                        if topic.trend == "down" { Image(systemName: "arrow.down").font(.system(size: 11, weight: .bold)).foregroundStyle(Color.danger) }
                    }
                }
                Spacer(minLength: 0)
                if family == .systemLarge, let focus = p.focus {
                    VStack(alignment: .leading, spacing: 2) {
                        Text(w.nextStep.uppercased()).font(.system(size: 10, weight: .bold)).foregroundStyle(.white.opacity(0.85))
                        Text("\(focus.topic) · \(focus.subject)").font(.system(size: 14, weight: .bold)).foregroundStyle(.white)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(RoundedRectangle(cornerRadius: 14).fill(Color.action))
                }
            } else {
                EmptyState(text: w.openApp)
            }
        }
        .widgetURL(URL(string: linkBase + "progress"))
        .widgetSurface()
    }
}

struct ProgressWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "HedefOkulProgress", provider: SnapshotProvider()) { ProgressMapWidgetView(entry: $0) }
            .configurationDisplayName("Gelişimim")
            .description("Bu hafta seviye atlayan konular ve sıradaki adım.")
            .supportedFamilies([.systemMedium, .systemLarge])
    }
}

@main
struct HedefOkulWidgets: WidgetBundle {
    var body: some Widget {
        TodayWidget()
        StreakWidget()
        ProgressWidget()
    }
}
