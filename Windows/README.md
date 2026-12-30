# Cat · Windows x64

Cat 会跟着鼠标走，滚动时翻身，停下来就打盹。支持 Windows 10 和 11 的 x64 版本。

[下载安装包](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64-Setup.exe) · [下载便携版](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64.zip) · [图文指南](https://github.com/mucijinchen/Cat/blob/main/Docs/Guide.md) · [English](https://github.com/mucijinchen/Cat/blob/main/Docs/English.md)

## 第一次运行

如果旧版已打开，先右击任务栏通知区域的猫脸，选择「退出 Cat」。

| 版本 | 启动方式 |
| --- | --- |
| 安装版 | 运行 `Cat-Windows-x64-Setup.exe`。向导会为当前用户安装，可选桌面快捷方式。完成后从开始菜单打开 Cat。 |
| 便携版 | 将整个 ZIP 解压到新文件夹，打开 `Cat` 目录，运行 `Cat.exe`。保留旁边的 `WebView2Loader.dll` 和 `web` 文件夹。 |

安装包与应用均未签名，Windows 可能提示未知发布者。提示缺少 WebView2 时，请安装 [Microsoft WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/)。

## 使用

**左击托盘猫脸打开试玩场，右击打开菜单。** 关掉面板会释放相应的网页视图，宠物继续在桌面活动。右击菜单里可以选择宠物、放出毛线球、静音、暂停或退出。

| 想做什么 | 怎么操作 |
| --- | --- |
| 换宠物 | 点击主页右上角的「设置」，选择宠物和毛色。每种宠物记住上次外观，每种外观单独保存条纹和描边。 |
| 逗它玩 | 移动鼠标让它跟随，滚动让它翻滚。主键、副键和中键分别对应左爪、右爪和双爪，支持系统左右键交换。 |
| 抓握和抛球 | 按住主键或拖动时抓握。菜单中选「放出毛线球」后可以拖球和线头。旧版升级后若拖动仍会带球，可关闭「普通拖动带出临时毛线球」。 |
| 看清每个动作 | 在试玩场下方双指左右滑动或点击箭头翻看 16 个动作，点击卡片播放，再点一次重播。在「设置」的「画面与播放」中开启播放控制即可慢放和逐帧查看。「动作原理」直接在当前宠物上显示落爪点和路径。 |
| 不挡文字 | 在设置中打开「输入文字时让开」。默认只显示系统指针，也可用爪印或圆点替换普通箭头，选择颜色并在深浅背景上预览。 |
| 试玩场 | 所有宠物都能在右栏开关条纹和描边。「恢复默认」上方显示当前配置。默认打开「互动特写」，宠物在黄色底垫中央原地展示动作。切到「自由试玩」可让宠物跟随指针，或调节模拟音量。两种布局都可以拖动毛线球，点击回转箭头复位。暂停、退出或系统不支持替换时显示系统指针。 |

设置里可以逐项开关点击、拖动、滚动、猛摇、轻摇、自动休息和音量键反应。关闭相应互动后，动作卡片仍可播放和逐帧查看。「恢复互动默认值」会重置动作开关和跟随参数，保留外观、声音和启动设置。

### 显示器和刷新率

主页和桌面跟随各自使用所在屏幕的刷新回调。跨屏或更改显示模式时会重新读取显示器信息。移动、拖动和播放动作时按收到的刷新回调绘制，静止和熟睡后减少绘制。程序不会更改 Windows 的显示设置。请在系统中选择需要的刷新率，实际帧率还受 WebView2 和系统负载影响。

## 后台退出

右击托盘猫脸，选择「退出 Cat」。若找不到图标，可双击应用目录中的 **Exit Cat.cmd**，或在同一目录打开 PowerShell 并运行

```powershell
.\Cat.exe --quit
```

命令会等待当前会话的 Cat 退出，包括刚启动的实例。对没有独立退出入口的旧版，命令会尝试通知桌面窗口关闭。若旧版无响应，按 `Ctrl + Shift + Esc`，在任务管理器里确认并结束旧版 Cat.exe。

## 更新和卸载

- **检查更新**　后台发现新版本时会发出托盘通知。右击猫脸选「检查更新」可以手动查看。设置中可以关闭「每天自动检查更新」。
- **更换目录**　先在旧目录的 Cat 中关闭「登录时启动」，再从新目录开启。遇到同名项冲突或写入失败时，请检查 Windows 的启动应用设置。Cat 不会替换其他程序的记录。
- **卸载安装版**　先退出 Cat，再到 Windows「设置 → 应用」中卸载。偏好会保留，卸载程序只清理指向安装版的登录启动项。
- **移除便携版**　关闭该版本的登录启动，退出 Cat，再移除解压目录。

## 常见问题

| 现象 | 处理方法 |
| --- | --- |
| 旧版提示缺少 `web\icon.png` | 退出旧版，重新下载并安装，或把新版便携包完整解压到新文件夹。新版已内置图标，无需单独补图。 |
| 提示其他运行文件缺失或大小不符 | 安装版可重新运行安装程序修复。便携版请完整解压到新文件夹，避免混用不同版本的文件。 |
| 双指滑动没有反应 | 部分触控板只向前台窗口发送手势。在试玩场内滚动，或用鼠标滚轮。 |
| 调节音量时只张嘴 | 检查系统静音、音效、音效音量和音量键反应。默认输出设备需要支持音量查询。关闭音效仍可触发无声动作。 |
| 没有加载动作 | 该动作依赖标准忙碌指针。应用自己绘制的指针可能无法触发。 |
| 画面未恢复 | 在托盘中选择「重新加载出错的页面」。若初始化失败，请先检查 WebView2 和便携包是否完整。 |
| 刚解锁或唤醒时拖动中断 | 锁屏和挂起会隐藏宠物并清除拖动状态。松开鼠标后重新拖动。 |

<details>
<summary>本地数据和自动恢复</summary>

Cat 用 Windows Raw Input 接收鼠标事件，不安装全局鼠标钩子，也不注册键盘。音量功能只查询默认输出设备的状态，无需麦克风。偏好保存在 `%LOCALAPPDATA%\Cat\WebView2`，损坏记录会在下次保存前备份。

托盘图标注册失败后每 5 秒重试。WebView2 页面加载失败、渲染进程异常退出或持续无响应时，Cat 会暂停相应页面，在一分钟内最多自动重试两次。若主线程持续约 8 秒无响应，独立线程会请求退出。再等 3 秒仍无响应时，程序会结束自身。

</details>

## 构建和验证

从项目根目录执行。需要 Zig 0.14.1、Node.js 24、Python 3.9+ 和 curl。将 zig 加入 PATH 或设置 ZIG 为编译器的绝对路径。首次构建需联网下载微软 WebView2 SDK 1.0.3537.50。

```sh
node Windows/test.cjs
node Windows/reliability-test.cjs
node Windows/studio-test.cjs
node Windows/audio-test.cjs
python Windows/volume-test.py
python Windows/native-test.py
node Tests/viewport.js
node Windows/build.mjs
node Windows/engine-test.cjs
```

输出在 dist/Cat-Windows-x64.zip。为避免误用旧版脚本，升级时请解压到新目录。程序会在打开桌面层前检查运行文件是否齐全、大小是否与构建时一致。

可在解压后的 Cat 目录用 PowerShell 运行静音自检。自检使用临时偏好，检查原生鼠标注册、画布、界面同步及音频解码。自检无法替代真实触控板和音量设备测试。

```powershell
Start-Process -FilePath .\Cat.exe -ArgumentList '--self-check' -Wait
Get-Content .\selfcheck.txt
```

自检日志中，`studio` 代表主页，`desktop` 代表桌面跟随。`modeHz` 是 Windows 报告的当前刷新率，0 表示驱动未提供数值。`callbackHz` 是 WebView2 的实际回调频率，`bodyHz` 是身体绘制频率。`pixels` 单独检查宠物画布画面变化。这些数据不能代替物理屏幕逐帧观测。

程序使用 Win32、DirectComposition、WebView2 和 Cat 共用的本地动画资源。安装包包含 WebView2 加载器，浏览器内核由系统提供。

## Windows 安装包

在 Windows x64 上安装 Inno Setup 7.1.1 后，使用 PowerShell 7 从仓库根目录打包。输入为已生成或已验证的 `dist/Cat-Windows-x64.zip`。请从没有 `.build/installer` 暂存目录的工作区开始，以免混入旧文件。

```powershell
./Windows/build-installer.ps1 -Compiler "C:\Program Files\Inno Setup 7\ISCC.exe"
```

输出为 `dist/Cat-Windows-x64-Setup.exe`。安装目录为 `%LOCALAPPDATA%\Programs\Cat`。安装程序不写入开机启动项，桌面快捷方式可选。

[GitHub Actions](https://github.com/mucijinchen/Cat/actions/workflows/windows-test.yml) 在临时 Windows 环境编译并验证便携版，再用通过测试的 ZIP 生成安装包。安装、自检、运行时阻止覆盖、重装修复、卸载及偏好保留测试通过后，工作流提供同一提交的安装包和便携版。
