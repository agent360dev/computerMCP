import Foundation
import Security

// review r1 lav 4: who is pressing «Ret»? The designated requirement (the rule macOS stores with a permission, and checks
// every later build against) of the running panel and of build.sh's build in the live folder, read with Security.framework.
// Foundation + Security only, so test/remote-panel-tilladelser-knapper.mjs compiles THIS file and measures it against
// `codesign -d -r-` on temp bundles. nil = not validly signed (or unreadable) - never a guess.

/// The designated requirement of signed code, as text («identifier "…" and certificate root = H"…"», or «cdhash H"…"» for
/// ad hoc) - only when the code on disk is valid (strict, nested code too). nil otherwise.
func designatedRequirementString(_ code: SecStaticCode) -> String? {
    let flags = SecCSFlags(rawValue: kSecCSStrictValidate | kSecCSCheckNestedCode | kSecCSCheckAllArchitectures)
    guard SecStaticCodeCheckValidity(code, flags, nil) == errSecSuccess else { return nil }
    var req: SecRequirement?
    guard SecCodeCopyDesignatedRequirement(code, [], &req) == errSecSuccess, let req else { return nil }
    var text: CFString?
    guard SecRequirementCopyString(req, [], &text) == errSecSuccess, let text else { return nil }
    return text as String
}

/// The bundle (or binary) at `path`.
func designatedRequirementAt(_ path: String) -> String? {
    var code: SecStaticCode?
    guard SecStaticCodeCreateWithPath(URL(fileURLWithPath: path) as CFURL, [], &code) == errSecSuccess, let code else { return nil }
    return designatedRequirementString(code)
}

/// The code that runs this process: valid as it runs, and its code on disk.
func ownDesignatedRequirementNow() -> String? {
    var me: SecCode?
    guard SecCodeCopySelf([], &me) == errSecSuccess, let me, SecCodeCheckValidity(me, [], nil) == errSecSuccess else { return nil }
    var onDisk: SecStaticCode?
    guard SecCodeCopyStaticCode(me, [], &onDisk) == errSecSuccess, let onDisk else { return nil }
    return designatedRequirementString(onDisk)
}
