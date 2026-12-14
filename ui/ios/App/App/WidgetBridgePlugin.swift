import Foundation
import Capacitor
import WidgetKit

/// Issue #1452: the web app hands the home screen widgets a small JSON snapshot (today's work, streak, progress).
/// It is stored in the shared keychain group (`WidgetSnapshotStore`) so the widget extension can read it, then the widgets are reloaded.
@objc(WidgetBridgePlugin)
public class WidgetBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "WidgetBridgePlugin"
    public let jsName = "WidgetBridge"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clear", returnType: CAPPluginReturnPromise),
    ]

    @objc func update(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("json is required")
            return
        }
        WidgetSnapshotStore.save(json)
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }

    /// Sign-out: the widgets go back to the "open the app" state.
    @objc func clear(_ call: CAPPluginCall) {
        WidgetSnapshotStore.save(nil)
        WidgetCenter.shared.reloadAllTimelines()
        call.resolve()
    }
}
