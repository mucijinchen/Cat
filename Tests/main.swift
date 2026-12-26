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
