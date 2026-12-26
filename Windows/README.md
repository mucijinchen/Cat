# Cat · Windows x64

## 使用

1. 适用于 Windows 10/11 x64。使用系统的 Microsoft Edge WebView2 Runtime。缺少运行时可从[微软官方下载页](https://developer.microsoft.com/microsoft-edge/webview2/)安装 Evergreen Runtime。
2. 完整解压 Cat-Windows-x64.zip。双击 Cat.exe，保留同目录的 WebView2Loader.dll 和 web 文件夹。预览包未签名，Windows 可能提示未知发布者。
3. 右上角选择宠物和外观。切换试玩场、动作图鉴、动作原理和设置。关闭面板会释放对应的网页视图，宠物留在桌面。左击托盘图标重新打开面板，右击可暂停、放出毛线球或退出。

移动鼠标跟随，左、右、中键对应左右爪和双爪。按住左键或拖动触发抓握。滚轮和报告滚轮事件的触控板可触发翻滚。部分精确式触控板只向前台窗口提供手势，此时可在试玩场内滚动。默认输出设备支持音量查询时，调节音量可触发叫声。

使用 Windows Raw Input 注册鼠标，并通过只读鼠标钩子补收系统滚轮事件，不注册键盘。系统音量功能只查询默认输出设备，无需麦克风。偏好保存在 %LOCALAPPDATA%\Cat\WebView2。可在设置中关闭每日 GitHub 版本检查。卸载前请先关闭登录启动，退出应用后删除解压目录。

## 构建和验证

从项目根目录执行。需要 Zig 0.14.1、Node.js 24、Python 3 和 curl。将 zig 加入 PATH 或设置 ZIG 为编译器的绝对路径。首次构建需联网下载微软 WebView2 SDK 1.0.3537.50，构建脚本校验 SDK 和原版动画文件。

```sh
node Windows/test.cjs
node Windows/build.mjs
node Windows/engine-test.cjs
```

输出在 dist/Cat-Windows-x64.zip。可在解压后的 Cat 目录用 PowerShell 运行静音自检。自检使用临时偏好，检查原生鼠标注册、画布、界面同步及音频解码。自检无法替代真实触控板和音量设备测试。

```powershell
Start-Process -FilePath .\Cat.exe -ArgumentList '--self-check' -Wait
Get-Content .\selfcheck.txt
```

程序使用 Win32、DirectComposition、WebView2 和 Cat 共用的本地动画资源。仅随包提供 WebView2 加载器和相关许可，不包含浏览器内核。
