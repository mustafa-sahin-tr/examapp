import UIKit
import Capacitor

/// Issue #1452: registers the app's own plugins (the widget bridge) on the Capacitor bridge.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(WidgetBridgePlugin())
    }
}
