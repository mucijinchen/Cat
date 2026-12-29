import AppKit

/// A local, simulated volume key. No system volume or sound preferences are read or set.
final class VolumeDemoControl: NSView {
    static let defaultPercent = 50
    static var defaultLevel: CGFloat { CGFloat(defaultPercent) / 100 }
    let button = NSButton()
    let slider = NSSlider(value:Double(VolumeDemoControl.defaultPercent), minValue:0, maxValue:100, target:nil, action:nil)
    private let caption = NSTextField(labelWithString:"音量键演示")
    private let number = NSTextField(labelWithString:"")
    private(set) var expanded = false
    var onChange: ((Int) -> Void)?
    var onExpand: ((Bool) -> Void)?
    private static let edge: CGFloat = 36
    private static let openWidth: CGFloat = 288

    init() {
        super.init(frame:CGRect(x:16,y:16,width:Self.edge,height:Self.edge))
        button.frame = bounds
        button.isBordered = false
        button.imagePosition = .imageOnly
        button.target = self
        button.action = #selector(toggle)
        button.setAccessibilityIdentifier("volumeDemoToggle")
        addSubview(button)
        caption.font = .systemFont(ofSize:12,weight:.medium)
        caption.frame = CGRect(x:38,y:9,width:68,height:18)
        addSubview(caption)
        slider.isContinuous = true
        slider.controlSize = .small
        slider.trackFillColor = LabInk.orange
        slider.frame = CGRect(x:111,y:7,width:122,height:22)
        slider.target = self
        slider.action = #selector(adjust)
        slider.setAccessibilityLabel("模拟音量")
        slider.toolTip = "只模拟音量键，不改变系统音量"
        addSubview(slider)
        number.font = .monospacedDigitSystemFont(ofSize:11.5, weight:.medium)
        number.alignment = .right
        number.textColor = .secondaryLabelColor
        number.frame = CGRect(x:234,y:10,width:42,height:16)
        addSubview(number)
        setLevel(Self.defaultPercent)
        refresh()
    }
    required init?(coder:NSCoder) { nil }

    func setLevel(_ percent: Int) {
        let value = min(100,max(0,percent))
        slider.integerValue = value
        number.stringValue = "\(value)%"
        slider.setAccessibilityValueDescription(number.stringValue)
    }
    func collapse() {
        guard expanded else { return }
        expanded = false
        refresh()
    }
    @objc private func toggle() {
        expanded.toggle()
        refresh()
    }
    @objc private func adjust() {
        let value = Int(slider.doubleValue.rounded())
        setLevel(value)
        onChange?(value)
    }
    override func cancelOperation(_ sender:Any?) {
        if expanded { collapse() } else { super.cancelOperation(sender) }
    }
    private func refresh() {
        let previous = frame
        onExpand?(expanded)
        setFrameSize(NSSize(width:expanded ? Self.openWidth : Self.edge,height:Self.edge))
        slider.isHidden = !expanded
        number.isHidden = !expanded
        caption.isHidden = !expanded
        let hint = expanded ? "收起音量键演示" : "展开音量键演示"
        button.image = NSImage(systemSymbolName:expanded ? "chevron.left" : "speaker.wave.2.fill",
                               accessibilityDescription:hint)
        button.symbolConfiguration = NSImage.SymbolConfiguration(pointSize:14,weight:.medium)
        button.contentTintColor = expanded ? LabInk.orange : .secondaryLabelColor
        button.toolTip = hint
        button.setAccessibilityLabel(hint)
        button.setAccessibilityExpanded(expanded)
        superview?.setNeedsDisplay(previous.union(frame).insetBy(dx:-1,dy:-1))
        needsDisplay = true
    }
    override func resetCursorRects() {
        super.resetCursorRects()
        addCursorRect(bounds,cursor:.arrow)
        addCursorRect(button.frame,cursor:.pointingHand)
    }
    override func draw(_ dirtyRect:NSRect) {
        let dark = effectiveAppearance.bestMatch(from:[.darkAqua,.aqua]) == .darkAqua
        LabInk.plate(bounds.insetBy(dx:0.5,dy:0.5),radius:expanded ? 13:18,
                     fill:NSColor(white:dark ? 0.23 : 1,alpha:0.98),
                     stroke:NSColor.labelColor.withAlphaComponent(0.095))
    }
}
