import Foundation
import Security

/// Issue #1452: the widgets' JSON snapshot, shared between the app and the widget extension through a keychain access group
/// (`$(AppIdentifierPrefix)com.mtafasahin.hedefokul.widgetshare`, Info.plist key `WidgetKeychainGroup`). A keychain group needs
/// no portal registration, unlike an App Group. Readable after the first unlock so the widget can refresh on a locked device.
enum WidgetSnapshotStore {
    private static let service = "com.mtafasahin.hedefokul.widget"
    private static let account = "snapshot"

    private static var group: String? {
        Bundle.main.object(forInfoDictionaryKey: "WidgetKeychainGroup") as? String
    }

    private static func baseQuery() -> [String: Any] {
        var query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
        if let group { query[kSecAttrAccessGroup as String] = group }
        return query
    }

    static func save(_ json: String?) {
        SecItemDelete(baseQuery() as CFDictionary)
        guard let json, let data = json.data(using: .utf8) else { return }
        var item = baseQuery()
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(item as CFDictionary, nil)
    }

    static func load() -> String? {
        var query = baseQuery()
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess, let data = result as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }
}
