import SwiftUI
import AppKit

/// 2/12 (the owner: Emergency STOP could only be seen after a click in the window, and «Godkend» showed Touch ID only once the
/// app was active). `.borderedProminent` draws its colour only while the window is the KEY window. When the panel stands in
/// front without being active - macOS 14 brings it forward without activating it (Opener.show, NSApp.activate() is
/// cooperative) - the bezel turns light grey under the white label, and STOP and the approve buttons were nearly invisible.
/// This style draws the same solid colour in every window state; only «disabled» dims it.
struct SolidButtonStyle: ButtonStyle {
    var color: Color
    var large = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: large ? 8 : 6, style: .continuous)
        return configuration.label
            .foregroundStyle(Color.white)
            .padding(.horizontal, large ? 16 : 10).padding(.vertical, large ? 8 : 4)
            .background(shape.fill(color.opacity(configuration.isPressed ? 0.75 : 1)))
            .contentShape(shape)
            .opacity(enabled ? 1 : 0.45)
    }
}

extension ButtonStyle where Self == SolidButtonStyle {
    /// A button that stays visible whether or not the panel's window is active (STOP red, approve blue).
    static func solid(_ color: Color, large: Bool = false) -> SolidButtonStyle { SolidButtonStyle(color: color, large: large) }
}

/// The STOP red and the approve blue, fixed sRGB values: the system's accent colour can follow the window's state.
let stopRed = Color(.sRGB, red: 0.84, green: 0.11, blue: 0.11, opacity: 1)
let approveBlue = Color(.sRGB, red: 0.05, green: 0.40, blue: 0.85, opacity: 1)
