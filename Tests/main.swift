import AppKit
var count = 0
var failed = 0
func check(_ passed: Bool, _ label: String) {
    count += 1
    if !passed { failed += 1 }
    print(passed ? "✓" : "✕",label)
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
check(ScreenMap.cocoaPoint(CGPoint(x:-620,y:80),primary:a) == CGPoint(x:-620,y:820), "跨屏按下时取事件热点")
let user = AppModel(defaults:nil)
user.config.black = true
user.config.volume = 0.33
user.config.fullRoll = true
let roundTrip = try JSONDecoder().decode(CatConfig.self,from:JSONEncoder().encode(user.config))
check(roundTrip == user.config && roundTrip.volume == 0.33, "保留现有设置和声音参数")
print("Swift",count-failed,"/",count)
exit(failed == 0 ? 0 : 1)
