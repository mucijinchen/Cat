import AppKit

let args = CommandLine.arguments
let app = NSApplication.shared
if args.count == 3 && args[1] == "--overview" {
    app.setActivationPolicy(.prohibited)
    do { try LabOverview.write(to: URL(fileURLWithPath:args[2])) }
    catch { fputs("导出失败 \(error)\n",stderr); exit(1) }
} else {
    let delegate = MuciApp()
    app.delegate = delegate
    withExtendedLifetime(delegate) { app.run() }
}
