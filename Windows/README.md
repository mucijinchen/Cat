# Cat · Windows x64

## 使用

1. 适用于 Windows 10/11 x64。使用系统的 Microsoft Edge WebView2 Runtime。缺少运行时可从[微软官方下载页](https://developer.microsoft.com/microsoft-edge/webview2/)安装 Evergreen Runtime。
2. 从 [GitHub Releases](https://github.com/mucijinchen/Cat/releases) 下载 **Cat-Windows-x64-Setup.exe**，先退出旧版，再运行安装向导。安装后可从开始菜单打开 Cat。使用 ZIP 便携版时，请完整解压到新目录再运行 Cat.exe，保留同目录的 WebView2Loader.dll 和 web 文件夹。安装包和应用均未签名，Windows 可能提示未知发布者。
3. 右上角选择宠物和外观。切换试玩场、动作图鉴、动作原理和设置。关闭面板会释放对应的网页视图，宠物留在桌面。左击托盘图标重新打开面板，右击可暂停、放出毛线球或退出。

移动鼠标跟随，主键、副键、中键对应左右爪和双爪，支持系统左右键交换。按住主键或拖动触发抓握。滚轮和报告滚轮事件的触控板可触发翻滚。部分精确式触控板只向前台窗口提供手势，此时可在试玩场内滚动。默认输出设备支持音量查询时，调节音量可触发叫声。

在「设置」里可以单独开启或关闭点击、拖动、滚动、猛摇、轻摇、自动休息和音量键反应。关闭一项互动后，试玩场对应的演示按钮也会停用，动作图鉴仍可逐帧查看。关闭音效后，音量键仍可触发无声动作。Windows 显示标准忙碌指针时，宠物会进入加载动作，使用自绘指针的应用可能无法触发。

每种宠物分别记住上次外观。选择短毛猫后可为 6 种毛色分别设置条纹。爪印和圆点也可以分别选择预设色、自选颜色或跟随毛色。设置里会按当前屏幕倍率在深浅两种背景上预览标记。默认只显示系统指针。可在「经典」中预览动作、按色值取色、导入原版偏好，或选择用爪印和圆点替换普通箭头。系统不支持时仍显示箭头。「恢复互动默认值」会重置动作开关和跟随参数，保留外观、声音和启动设置。

新用户在桌面拖动时默认抓握。旧版用户仍可拖出临时毛线球，可在设置中关闭「普通拖动带出临时毛线球」。拖动已放出的球和线头不受此项影响。

使用 Windows Raw Input 接收鼠标事件，不安装全局鼠标钩子，不注册键盘。系统音量功能只查询默认输出设备，无需麦克风。偏好保存在 %LOCALAPPDATA%\Cat\WebView2。损坏的记录会在下次保存前备份。可在设置中关闭每日 GitHub 版本检查。安装版请先退出 Cat，再到 Windows「设置 → 应用」中卸载。卸载会保留偏好，只清理指向安装版的登录启动项。移除便携版时，请先关闭该版本的登录启动，退出应用后删除解压目录。

## 后台退出

关闭面板后宠物继续运行。要完全退出，右击托盘猫图标选择「退出 Cat」，或双击同目录的 **Exit Cat.cmd**。也可从 Cat.exe 所在目录运行 `Cat.exe --quit`。退出命令会等待当前会话中的 Cat 结束，包括刚开始启动的实例。遇到没有独立退出入口的旧版时，会尝试通知旧版桌面窗口正常关闭。若旧版卡死无法响应，请按 Ctrl + Shift + Esc，在任务管理器中确认并结束旧版 Cat.exe。

升级前请退出旧版 Cat，再运行安装包或启动新目录中的 Cat.exe。若设置提示登录启动仍指向其他目录，请先关闭再打开「登录时启动」，将路径切换到本版。

若主线程持续约 8 秒没有响应，独立线程会请求退出。再等待 3 秒仍无响应时，程序会结束自身。

托盘图标注册失败后每 5 秒重试。锁屏或挂起会隐藏桌面宠物并清除拖动状态。WebView2 渲染进程异常退出、持续无响应或页面加载失败时，Cat 会暂停出错的页面，并在一分钟内最多自动重试两次。若页面仍未恢复，可右击托盘选择「重新加载出错的页面」。若运行时初始化失败，请检查 WebView2 后重新启动。

后台检查发现可用版本时，Cat 会通过托盘通知提醒。手动选择「检查更新」才会弹出询问是否打开发布页的窗口。

## 构建和验证

从项目根目录执行。需要 Zig 0.14.1、Node.js 24、Python 3 和 curl。将 zig 加入 PATH 或设置 ZIG 为编译器的绝对路径。首次构建需联网下载微软 WebView2 SDK 1.0.3537.50，构建脚本校验 SDK 和原版动画文件。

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

程序使用 Win32、DirectComposition、WebView2 和 Cat 共用的本地动画资源。安装包包含 WebView2 加载器，浏览器内核由系统提供。

## Windows 安装包

在 Windows x64 上安装 Inno Setup 7.1.1 后，使用 PowerShell 7 从仓库根目录打包。输入为已生成或已验证的 `dist/Cat-Windows-x64.zip`。请从没有 `.build/installer` 暂存目录的工作区开始，以免混入旧文件。

```powershell
./Windows/build-installer.ps1 -Compiler "C:\Program Files\Inno Setup 7\ISCC.exe"
```

输出为 `dist/Cat-Windows-x64-Setup.exe`。安装目录为 `%LOCALAPPDATA%\Programs\Cat`。安装程序不写入开机启动项，桌面快捷方式可选。

[GitHub Actions](https://github.com/mucijinchen/Cat/actions/workflows/windows-test.yml) 在临时 Windows 环境编译并验证便携版，校验 Inno Setup 编译器后用刚刚测试的 ZIP 生成安装包。安装、自检、运行时阻止覆盖、重装修复、卸载及偏好保留测试通过后，工作流提供同一提交的安装包和便携版。
