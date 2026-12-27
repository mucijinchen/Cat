# Cat 使用指南

[返回主页](../README.md) · [English](#english)

## 安装

### Windows 10 / 11 · x64

1. 下载 **[Cat-Windows-x64-Setup.exe](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64-Setup.exe)**。如果旧版正在运行，请先右击任务栏通知区域的猫图标，选择「退出 Cat」。
2. 双击安装包，按向导提示完成安装。默认仅为当前用户安装，可选创建桌面快捷方式。安装后从开始菜单打开 **Cat**。
3. 从便携版切换过来时，若「设置」提示登录启动指向旧目录，请关闭再开启「登录时启动」。要卸载安装版，先退出 Cat，再到 Windows 的「设置 → 应用」中找到 Cat 并卸载。宠物偏好会保留。

如需免安装，请下载 **[ZIP 便携版](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64.zip)**，将整个压缩包解压到新目录，打开 **Cat** 文件夹并运行 **Cat.exe**。请保留同目录的 `WebView2Loader.dll` 和 `web` 文件夹。找不到托盘图标时，可双击 **Exit Cat.cmd** 退出。若旧版仍无响应，按 `Ctrl + Shift + Esc` 在任务管理器中确认并结束旧版 Cat.exe。

**关闭面板后，宠物会继续在桌面运行。** 左击托盘猫图标可重新打开面板，右击可暂停或退出。要从命令行退出，在 Cat 目录打开 PowerShell，运行 `.\Cat.exe --quit`。

Windows 版使用系统的 WebView2。若提示缺少运行时，请从[微软官网](https://developer.microsoft.com/microsoft-edge/webview2/)安装 Evergreen Runtime，再打开 Cat。无需安装 Node.js。

> Windows 安装包和应用均未签名，系统可能提示未知发布者。请核对下载来源和下方校验值。部分触控板仅向前台应用发送手势，遇到这种情况可在试玩场内滚动。

<details>
<summary>校验 Cat-Windows-x64-Setup.exe · SHA-256</summary>

在下载目录打开 PowerShell，运行

```powershell
Get-FileHash .\Cat-Windows-x64-Setup.exe -Algorithm SHA256
```

请与[本版 SHA-256 清单](https://github.com/mucijinchen/Cat/releases/latest/download/SHA256SUMS.txt)中同名文件的值核对。

</details>

<details>
<summary>校验 Cat-Windows-x64.zip · SHA-256</summary>

在压缩包所在目录打开 PowerShell，运行

```powershell
Get-FileHash .\Cat-Windows-x64.zip -Algorithm SHA256
```

请与[本版 SHA-256 清单](https://github.com/mucijinchen/Cat/releases/latest/download/SHA256SUMS.txt)中同名文件的值核对。

</details>

### macOS 14 及以上 · Apple 芯片和 Intel

1. 下载 **[Cat.dmg](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.dmg)**。同一安装包支持 Apple 芯片和 Intel Mac，无需登录 GitHub。也可下载 [ZIP 版](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.zip)。
2. 如果已开启「登录时自动启动」且要更换安装位置，请先在旧版设置中关闭该选项，注销旧版登录项。点击菜单栏猫脸，选择「退出 Cat」。双击 **Cat.dmg**，将左侧的 **Cat** 拖到右侧的「应用程序」文件夹。升级时替换旧版。推出磁盘映像，再从「应用程序」打开 Cat。旧版偏好设置会保留。如需登录时自动启动，可在新版设置中重新开启。
3. 点击菜单栏猫脸，打开「试玩场」。拖一下毛线球，或点「滚动」看看宠物翻滚。关闭窗口后，宠物仍会留在桌面。可以随时从菜单栏暂停或退出。

为让宠物在空间切换时保持可见，Cat 使用 macOS 的非公开 SkyLight 接口创建应用悬浮层。该接口可能随系统更新而变化。接口不可用时，Cat 会自动回退到标准 AppKit 窗口。

如遇显示异常，可先从菜单栏退出 Cat，再在「终端」运行以下命令，仅本次启动禁用 SkyLight 悬浮层。下次正常打开 Cat 即可恢复默认行为。

~~~sh
open -a Cat --args -CatUseAppKitSpaces YES
~~~

> macOS 版使用本地临时签名，未经 Apple 公证。如 macOS 阻止打开，请先确认下载来源并核对下方校验值。仅在信任此版本时，前往「系统设置 → 隐私与安全性」查看 Cat 对应的「仍要打开」选项。

<details>
<summary>校验 Cat.dmg · SHA-256</summary>

```sh
shasum -a 256 ~/Downloads/Cat.dmg
```

请与[本版 SHA-256 清单](https://github.com/mucijinchen/Cat/releases/latest/download/SHA256SUMS.txt)中同名文件的值核对。

</details>

<details>
<summary>校验 Cat.zip · SHA-256</summary>

```sh
shasum -a 256 ~/Downloads/Cat.zip
```

请与[本版 SHA-256 清单](https://github.com/mucijinchen/Cat/releases/latest/download/SHA256SUMS.txt)中同名文件的值核对。

</details>

![Cat 1.9.1 试玩场，右上角爪印可切换宠物](Screenshots/playground.png)

## 和宠物互动

可选 **12 种宠物、66 种外观**。在窗口右上角切换，或从 Windows 托盘、Mac 菜单栏打开「选择宠物」。桌面和试玩场会同步切换。

在「经典」里把指针停在卡片上预览动作，点地面让宠物伸爪。可按猫、狗、蜘蛛和小宠挑选外观。选择「原版默认」会切换到黑猫、爪印替代箭头、文字避让和静音。已有用户的默认设置保持不变。系统不支持替换时仍会显示箭头。打开「输入文字时让开」后，宠物在标准文本光标处淡出，离开时追上指针。桌面毛线球显示期间优先保留拖拽。

经典页可以输入三位或六位十六进制颜色、RGB 三个分量或用吸管取色。原版设置可粘贴 cat-cursor 的 JSON 导入。Mac 还能点击「读取本机原版偏好」，从原版 WebKit 本地存储读取该项。确认后才会应用，不改登录、跟随和应用暂停规则。导入不会开启箭头替换。暂停仅在当前会话有效。

每种宠物能记住上次毛色，短毛猫可以单独调整条纹。设置中可选系统指针、爪印或圆点。后两种默认叠加标记，也能选择用标记替换普通箭头。暂停、切换到其他类型的系统指针或标记停止绘制时，Cat 会恢复系统指针。点击、拖动、滚动、猛摇、轻摇、休息和音量反应可以分别开关。

| 操作 | 宠物反应 |
| --- | --- |
| 缓慢移动或快速移动指针 | 走路或奔跑。可调整体型、跟随距离和速度 |
| 双指上下滑动或转动滚轮 | 连续翻滚，反向滑动时改变方向。可开启「始终完整翻滚」 |
| 主键、副键、中键 | 分别伸出左爪、右爪或双爪 |
| 在桌面上按住主键约 0.22 秒或移动超过 4 个逻辑点 | 普通抓握，松手时放开。拖动文件经过毛线球时仍保持原来的目标 |
| 在已放出的球上按下并拖动 | 抓球，松开时按移动速度抛出。桌面也可以拖线头 |
| 轻轻来回移动或快速摇晃 | 呼噜转身或转晕 |
| 停下指针 | 默认约 1 秒坐下，2.2 秒趴下，3.7 秒入睡 |
| 调节系统音量 | 输出设备支持音量读取时可触发口型。开启音效后根据音量变化发出不同强度的叫声 |

**普通拖动带出临时毛线球** 可在设置中开关。新用户默认使用普通抓握，从仅有抚摸开关的旧版升级时保留拖出临时毛线球的操作。已放出的球和线头仍可单独拖动。「恢复互动默认值」保留毛色、条纹、标记、声音和启动偏好。

## 观察每一步

| 动作图鉴 | 动作原理 |
| --- | --- |
| ![黑猫的十六个动作](Screenshots/actions.png) | ![行走时的关节和接地点](Screenshots/joints.png) |
| 查看 16 个动作和 8 个方向，以 0.25×、0.5× 或 1× 播放，也可以暂停逐帧查看。 | 打开骨骼、关节和跟随路径，慢放观察四只爪子的抬起与落地。 |

图片由 Cat 1.9.0 界面和动画引擎离屏渲染。[查看双色动作总览](../dist/Cat.png)

## 平台差异

| 功能 | Windows | macOS |
| --- | --- | --- |
| 跟随与翻滚 | 通过 Raw Input 接收鼠标移动、按键和滚轮事件。触控板能否在其他应用中触发翻滚取决于驱动 | 跟随显示器刷新，使用系统滚动事件 |
| 声音 | 监听默认输出设备，通知不可用时轮询。WebView2 音频暂停时改用 Windows 原生播放 | 监听 Core Audio 音量和静音通知。试玩场也有模拟音量滑块 |
| 桌面操作 | 托盘菜单，标准忙碌指针触发加载动作。可在试玩场拖动毛线球 | 菜单栏操作，支持指定应用自动暂停、启动应用时显示加载动作和桌面毛线球拖拽 |
| 试玩场 | 动作按钮、毛线球和模拟音量 | 另有虚拟文件操作演示和骨骼慢走演示 |

两个平台都可设置跟随方式、摇晃灵敏度和「始终完整翻滚」。启用音效后，音量增减会触发不同叫声。连续调节时两次触发通常至少间隔 0.76 秒。切换输出设备后等待 0.45 秒，以免把设备恢复音量误判为手动调整。系统静音时不会听到声音。

## 更新与隐私

- **Windows** 在设置中可关闭每日 GitHub 更新检查，也可从托盘菜单手动检查。自动检查发现新版本时会显示托盘通知。音量互动只读取默认输出设备的音量与静音状态，无需麦克风。
- **macOS** 在菜单栏中可手动检查更新或关闭每日自动检查。GitHub API 不可用时，会检查公开发布页及 Mac 安装包是否可下载。
- 更新请求不上传指针轨迹或设置。发现新版时由你选择是否打开发布页，应用不会自动下载安装。关闭自动检查后仍可离线使用宠物。

## English

The 经典 tab adds hover demos, editable RGB and hex colours, a Cat Cursor preferences importer and an optional classic preset. Arrow replacement and text cursor avoidance are opt-in.

Cat remembers a coat for each animal. Settings include seven independent reactions, per-coat stripes and optional pointer markers. New profiles grip on a regular drag. Upgrades retain the previous temporary yarn ball behavior, which you can turn off in Settings.

Cat is a desktop pet for Windows and macOS that walks, runs, rolls and falls asleep beside your pointer. Choose from 12 pets and 66 appearances. The interface is in Simplified Chinese.

### Windows 10 / 11 x64

[Download the Windows installer](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64-Setup.exe). Quit the previous version from the system tray, run the installer and launch **Cat** from the Start menu. The installer is for the current user. To uninstall, quit Cat and remove it from **Settings → Apps**. Preferences are kept.

For a [portable copy](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64.zip), extract the entire archive into a new folder. Open the **Cat** folder and run **Cat.exe**. Keep **WebView2Loader.dll** and **web** beside it. Install the [Microsoft WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) if prompted. This build is unsigned. Check the SHA-256 in the [release manifest](https://github.com/mucijinchen/Cat/releases/latest/download/SHA256SUMS.txt) before running it. Closing the panel keeps the pet running. Click the tray icon to reopen the playground or right-click to pause or quit.

If the tray icon is missing, double-click **Exit Cat.cmd** in the new folder or run `.\Cat.exe --quit` from PowerShell. If an older build is unresponsive, use Task Manager to end its Cat.exe process. If startup still points to the old folder, switch **登录时启动** off and back on. Some touchpad drivers send scroll events only to the active window. You can still roll the pet inside the playground.

### macOS

1. [Download Cat.dmg](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.dmg) for macOS 14 or later on Apple silicon or Intel. If you are moving Cat to a different folder, disable any existing login item in the old app first. Quit Cat, open the disk image and drag **Cat** to **Applications**. Eject the disk image and launch Cat from **Applications**. A [ZIP version](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.zip) is also available.
2. This build is ad hoc signed and has not been notarized by Apple. Check the SHA-256 in the [release manifest](https://github.com/mucijinchen/Cat/releases/latest/download/SHA256SUMS.txt) before opening it. If you trust the download and macOS blocks it, look for **Open Anyway** under **System Settings → Privacy & Security**.
3. Click the cat icon in the menu bar. Choose **试玩场** to try the playground or **选择宠物** to switch pets. Scroll with two fingers to roll and reverse direction. Use **动作图鉴** to explore 16 animations from eight angles.
4. Disable **每天自动检查更新** to turn off daily GitHub update checks. Updates are never installed automatically.

Cat uses a private macOS SkyLight API for its overlay. The API may change in future macOS releases. Cat falls back to standard AppKit windows if the API is unavailable. To use AppKit for one session, quit Cat and run `open -a Cat --args -CatUseAppKitSpaces YES` in Terminal. Launch Cat normally to restore the default.
