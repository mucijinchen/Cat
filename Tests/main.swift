import AppKit
var count = 0
var failed = 0
func check(_ passed: Bool, _ label: String) {
    count += 1
    if !passed { failed += 1 }
    print(passed ? "✓" : "✕",label)
}
for (tag,expected) in [("v1.10.0",true),("1.9.0",false),("v1.8.2",false),("2.0.0",true),("v1.9.1-beta",false),("1..10.2",false)] {
    check(CatRelease(tag_name:tag,draft:false,prerelease:false,assets:[.init(name:"Cat.zip")]).newer(than:"1.9.0")==expected,"更新比较 "+tag)
}
check(!CatRelease(tag_name:"2.0.0",draft:false,prerelease:false,assets:[]).newer(than:"1.9.0"),"缺少安装包时不推荐升级")
check(!CatRelease(tag_name:"2.0.0",draft:false,prerelease:true,assets:[.init(name:"Cat.zip")]).newer(than:"1.9.0"),"跳过预发布")
check(CatRelease.publicTag(URL(string:"https://github.com/mucijinchen/Cat/releases/tag/v1.9.1"))=="v1.9.1","公开发布页版本")
for bad in ["https://example.com/mucijinchen/Cat/releases/tag/v2.0.0","https://github.com/mucijinchen/Cat/releases/tag/v1.9.2-beta","https://github.com/mucijinchen/Other/releases/tag/v2.0.0"] {
    check(CatRelease.publicTag(URL(string:bad))==nil,"忽略非目标发布页")
}
let presentationTimes = (0...216).map { i in
    SpinPlayback.frameTime(start:0,clipTime:Double(i)/60)
}
check(presentationTimes.first == 0 && presentationTimes.last == 3.6, "转晕启停时间不变")
check(zip(presentationTimes,presentationTimes.dropFirst()).allSatisfy {
    $1 > $0 && $1-$0 < 0.020
}, "转晕播放时钟单调且平滑")
check(zip(0...216,presentationTimes).allSatisfy { abs(Double($0)/60 - $1) < 1e-8 },
      "转晕预绘不增加显示延迟")
check(abs(SpinPlayback.frameTime(start:123,clipTime:3.6*0.57) - 125.052) < 0.000001,
      "转晕着地时间与原动作一致")
// Drive a real, detached Core Animation layer on a deterministic clock.
// No screen or audio resources are needed for this test.
do {
    let host = NSView(frame:NSRect(x:0,y:0,width:64,height:64))
    let web = NSView(frame:host.bounds)
    host.wantsLayer = true
    web.wantsLayer = true
    host.addSubview(web)
    let bitmap = NSBitmapImageRep(bitmapDataPlanes:nil, pixelsWide:2,pixelsHigh:2,
        bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,
        bytesPerRow:0,bitsPerPixel:0)!
    bitmap.setColor(.red,atX:0,y:0)
    let png = bitmap.representation(using:.png,properties:[:])!.base64EncodedString()
    let now = CACurrentMediaTime()
    let spin = SpinPlayback(clock:{now})
    spin.accept("spin begin",in:web)
    for i in 0...10 {
        spin.accept("spin \(Double(i)/60) 10 20 1 \(png)",in:web)
    }
    spin.display(web,now:now+0.0167)
    let surface = host.layer?.sublayers?.first { $0 !== web.layer }
    let motion = surface?.animation(forKey:"Cat.spin.poses") as? CAKeyframeAnimation
    check(motion?.calculationMode == .discrete && motion?.fillMode == .forwards &&
          motion?.isRemovedOnCompletion == false && web.layer?.opacity == 0,
          "预绘结束后保持末帧，避免恢复旧图")
    spin.display(web,now:now+0.19)
    check(surface?.contents != nil && surface?.animation(forKey:"Cat.spin.poses") == nil &&
          web.layer?.opacity == 0, "主线程恢复即取最新姿势并清除已播放动画")
    spin.display(web,now:now+0.31)
    check(web.layer?.opacity == 1 && surface?.superlayer == nil && surface?.contents == nil,
          "预绘超时恢复实时画布并释放图像")
}
testSound(check)
testSheetStep(check)
let c = CatConfig()
check(abs(c.cursorScale - 0.64) < 0.0001, "默认尺寸与 CatCursor 一致")
check(abs(c.sitDelay-1) < 0.001 && abs(c.lieDelay-2.2) < 0.001 && abs(c.sleepDelay-3.71725) < 0.001, "设置页反映上游休息时间")
let a = CGRect(x:0,y:0,width:1440,height:900)
let b = CGRect(x:-1280,y:120,width:1280,height:800)
check(ScreenMap.frame(for:CGPoint(x:-3,y:680),in:[a,b]) == b, "负原点外接屏")
check(ScreenMap.frame(for:CGPoint(x:0,y:680),in:[a,b]) == a, "主屏边缘")
check(ScreenMap.frame(for:CGPoint(x:-40,y:8),in:[a,b]) == a, "屏幕缝隙选择最近一侧")
check(ScreenMap.frame(for:.zero,in:[]) == nil, "无屏幕")
let invalid = [CGRect.zero, CGRect(x:10,y:10,width:-10,height:11)]
check(ScreenMap.frame(for:.zero,in:invalid) == nil &&
      ScreenMap.frame(for:CGPoint(x:-10,y:0),in:invalid+[a]) == a, "切屏时跳过无效区域")
let above = a.offsetBy(dx:0,dy:a.height)
let seam = CGPoint(x:120,y:a.maxY)
check(ScreenMap.contains(seam,in:a) && !ScreenMap.contains(seam,in:above) &&
      ScreenMap.frame(for:seam,in:[above,a]) == a, "纵向接缝的缓存与实际屏幕一致")
var wheel = ScrollBatch()
let packets = (0..<1000).map { "input(32,88,'black',0.64,'scroll',\($0),\(10-$0%20))" }
var batches = packets.compactMap { wheel.append($0) }
if let remainder = wheel.drain() { batches.append(remainder) }
check(batches.first == packets[0] && batches.count < 70 &&
      batches.joined(separator:";") == packets.joined(separator:";"), "千次滚轮输入保持首包即时且顺序、幅度和方向完整")
check(wheel.drain() == nil && wheel.append("next") == "next", "下一帧无残留滚轮输入")
var settings = CatConfig(black:true,variant:"dog",speed:1.8,soundEnabled:false,volume:0.23,excluded:["test":"App"])
settings.resetInteraction()
check(settings.speed == 1 && settings.black && settings.variant == "dog" &&
      !settings.soundEnabled && settings.volume == 0.23 && settings.excluded["test"] == "App",
      "恢复互动默认值保留当前宠物、声音与排除列表")
check(ScreenMap.cocoaPoint(CGPoint(x:-620,y:80),primary:a) == CGPoint(x:-620,y:820), "跨屏按下时取事件热点")
let user = AppModel(defaults:nil)
user.config.black = true
user.config.volume = 0.33
user.config.fullRoll = true
let roundTrip = try JSONDecoder().decode(CatConfig.self,from:JSONEncoder().encode(user.config))
check(roundTrip == user.config && roundTrip.volume == 0.33, "保留现有设置和声音参数")
print("Swift",count-failed,"/",count)
exit(failed == 0 ? 0 : 1)
