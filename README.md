# Cat

**[下载 Windows 1.9.7 · EXE x64](https://github.com/mucijinchen/Cat/releases/download/v1.9.7/Cat-Windows-x64-Setup.exe)** · **[下载 macOS 1.9.11 · DMG 通用版](https://github.com/mucijinchen/Cat/releases/download/v1.9.11/Cat.dmg)** · [macOS 1.9.11 发布说明](https://github.com/mucijinchen/Cat/releases/tag/v1.9.11) · [English](#english)

一只跟着鼠标指针走的桌面宠物。移动指针，它会小步跟上或跑来追你。双指滚动，它会顺着你的手势翻滚。停下来一会儿，它就坐下、趴好，最后睡着。

![Cat 的黑猫行走、橘猫翻滚与暹罗猫睡眠动画](Docs/Screenshots/demo.gif)

## macOS 1.9.11 更新

宠物在原地转晕倒地时，macOS 会短暂缓存并播放已绘制的姿势。切换应用或进入全屏时，即使 WebKit 短暂延迟，动作也能继续。恢复绘制后会补齐中间姿势，保持原有动作时长。暂停互动、拖动毛线球或开启「减少动态效果」时会停用缓存。

转晕动作中段的画面最多比音效晚约 145 毫秒。切换到排除的应用会立即隐藏宠物、停止互动。若 100 毫秒内返回同一桌面，宠物可从刚才的转晕姿势继续。

关闭前台应用时，macOS 偶尔会把焦点短暂交给登录进程。Cat 会立即停止接收鼠标输入，20 毫秒后复核焦点，避免在交接期间清空画面。锁屏、休眠、认证界面和用户指定的排除应用仍会立即隐藏宠物。

全屏回归测试改为两路独立采样，分别统计画面停留和采样缺口。采样工具仅用于开发测试，安装包不会录屏。

本次仅更新 macOS 版。Windows 安装版和便携版继续使用 1.9.7。

## 安装

### Windows 10 / 11 · x64

1. 下载 **[Cat-Windows-x64-Setup.exe](https://github.com/mucijinchen/Cat/releases/download/v1.9.7/Cat-Windows-x64-Setup.exe)**。如果旧版正在运行，请先右击任务栏通知区域的猫图标，选择「退出 Cat」。
2. 双击安装包，按向导提示完成安装。默认仅为当前用户安装，可选创建桌面快捷方式。安装后从开始菜单打开 **Cat**。
3. 从便携版切换过来时，若「设置」提示登录启动指向旧目录，请关闭再开启「登录时启动」。要卸载安装版，先退出 Cat，再到 Windows 的「设置 → 应用」中找到 Cat 并卸载。宠物偏好会保留。

如需免安装，请下载 **[ZIP 便携版](https://github.com/mucijinchen/Cat/releases/download/v1.9.7/Cat-Windows-x64.zip)**，将整个压缩包解压到新目录，打开 **Cat** 文件夹并运行 **Cat.exe**。请保留同目录的 `WebView2Loader.dll` 和 `web` 文件夹。找不到托盘图标时，可双击 **Exit Cat.cmd** 退出。若旧版仍无响应，按 `Ctrl + Shift + Esc` 在任务管理器中确认并结束旧版 Cat.exe。

**关闭面板后，宠物会继续在桌面运行。** 左击托盘猫图标可重新打开面板，右击可暂停或退出。要从命令行退出，在 Cat 目录打开 PowerShell，运行 `.\Cat.exe --quit`。

Windows 版使用系统的 WebView2。若提示缺少运行时，请从[微软官网](https://developer.microsoft.com/microsoft-edge/webview2/)安装 Evergreen Runtime，再打开 Cat。无需安装 Node.js。

> Windows 安装包和应用均未签名，系统可能提示未知发布者。请核对下载来源和下方校验值。部分触控板仅向前台应用发送手势，遇到这种情况可在试玩场内滚动。

<details>
<summary>校验 Cat-Windows-x64-Setup.exe · SHA-256</summary>

在下载目录打开 PowerShell，运行

```powershell
Get-FileHash .\Cat-Windows-x64-Setup.exe -Algorithm SHA256
```

`22d2346deff3fa2e151b9b311ad3c2042219b39c46058b2dd9ce34b73d043436`

</details>

<details>
<summary>校验 Cat-Windows-x64.zip · SHA-256</summary>

在压缩包所在目录打开 PowerShell，运行

```powershell
Get-FileHash .\Cat-Windows-x64.zip -Algorithm SHA256
```

`3aff4f6b2a34a3d55951c320d00e1c91de0347adb3c07bbd0b179fab2d375105`

</details>

### macOS 14 及以上 · Apple 芯片和 Intel

1. 下载 **[Cat.dmg](https://github.com/mucijinchen/Cat/releases/download/v1.9.11/Cat.dmg)**。同一安装包支持 Apple 芯片和 Intel Mac，无需登录 GitHub。也可下载 [ZIP 版](https://github.com/mucijinchen/Cat/releases/download/v1.9.11/Cat.zip)。
2. 如果已开启「登录时自动启动」且要更换安装位置，请先在旧版设置中关闭该选项，注销旧版登录项。点击菜单栏猫脸，选择「退出 Cat」。双击 **Cat.dmg**，将左侧的 **Cat** 拖到右侧的「应用程序」文件夹。升级时替换旧版。推出磁盘映像，再从「应用程序」打开 Cat。旧版偏好设置会保留。如需登录时自动启动，可在新版设置中重新开启。
3. 点击菜单栏猫脸，打开「试玩场」。拖一下毛线球，或点「滚动」看看宠物翻滚。关闭窗口后，宠物仍会留在桌面。可以随时从菜单栏暂停或退出。

为让宠物在空间切换时保持可见，Cat 1.9.11 使用 macOS 的非公开 SkyLight 接口创建应用悬浮层。该接口可能随系统更新而变化。接口不可用时，Cat 会自动回退到标准 AppKit 窗口。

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

`98ef3641a3d896e088d167e23b7dbcf543dcfa4c96adc162157c4db6d2a37f0e`

</details>

<details>
<summary>校验 Cat.zip · SHA-256</summary>

```sh
shasum -a 256 ~/Downloads/Cat.zip
```

`371d3b626bc29a9df183e2bf2ce1eebbfec0065fc26862312983f87a4c030509`

</details>

![Cat 1.9.1 试玩场，右上角爪印可切换宠物](Docs/Screenshots/playground.png)

## 和宠物互动

可选 **12 种宠物、66 种外观**。在窗口右上角切换，或从 Windows 托盘、Mac 菜单栏打开「选择宠物」。桌面和试玩场会同步切换。

| 操作 | 宠物反应 |
| --- | --- |
| 缓慢移动或快速移动指针 | 走路或奔跑。可调整体型、跟随距离和速度 |
| 双指上下滑动或转动滚轮 | 连续翻滚，反向滑动时改变方向。可开启「始终完整翻滚」 |
| 左键、右键、中键 | 分别伸出左爪、右爪或双爪 |
| 按住约 0.22 秒或拖动毛线球 | 抓握、拖动，松开后球会滚动 |
| 轻轻来回移动或快速摇晃 | 呼噜转身或转晕 |
| 停下指针 | 默认约 1 秒坐下，2.2 秒趴下，3.7 秒入睡 |
| 调节系统音量 | 根据音量变化发出不同强度的叫声。需要启用音效，且输出设备支持读取音量 |

## 观察每一步

| 动作图鉴 | 动作原理 |
| --- | --- |
| ![黑猫的十六个动作](Docs/Screenshots/actions.png) | ![行走时的关节和接地点](Docs/Screenshots/joints.png) |
| 查看 16 个动作和 8 个方向，以 0.25×、0.5× 或 1× 播放，也可以暂停逐帧查看。 | 打开骨骼、关节和跟随路径，慢放观察四只爪子的抬起与落地。 |

图片由 Cat 1.9.0 界面和动画引擎离屏渲染。[查看双色动作总览](dist/Cat.png)

## 平台差异

| 功能 | Windows | macOS |
| --- | --- | --- |
| 跟随与翻滚 | 通过 Raw Input 接收鼠标移动、按键和滚轮事件。触控板能否在其他应用中触发翻滚取决于驱动 | 跟随显示器刷新，使用系统滚动事件 |
| 声音 | 监听默认输出设备，通知不可用时轮询。WebView2 音频暂停时改用 Windows 原生播放 | 监听 Core Audio 音量和静音通知。试玩场也有模拟音量滑块 |
| 桌面操作 | 托盘菜单，关闭面板后释放面板视图。可在试玩场拖动毛线球 | 菜单栏操作，支持指定应用自动暂停、启动应用时显示加载动作和桌面毛线球拖拽 |
| 试玩场 | 动作按钮、毛线球和模拟音量 | 另有虚拟文件操作演示和骨骼慢走演示 |

两个平台都可设置跟随方式、摇晃灵敏度和「始终完整翻滚」。启用音效后，音量增减会触发不同叫声。连续调节时两次触发通常至少间隔 0.76 秒。切换输出设备后等待 0.45 秒，以免把设备恢复音量误判为手动调整。系统静音时不会听到声音。

## 更新与隐私

- **Windows** 在设置中可关闭每日 GitHub 更新检查，也可从托盘菜单手动检查。自动检查发现新版本时会显示托盘通知。音量互动只读取默认输出设备的音量与静音状态，无需麦克风。
- **macOS** 在菜单栏中可手动检查更新或关闭每日自动检查。GitHub API 不可用时，会检查公开发布页及 Mac 安装包是否可下载。
- 更新请求不上传指针轨迹或设置。发现新版时由你选择是否打开发布页，应用不会自动下载安装。关闭自动检查后仍可离线使用宠物。

## English

Cat is a desktop pet for Windows and macOS that walks, runs, rolls and falls asleep beside your pointer. Choose from 12 pets and 66 appearances. The interface is in Simplified Chinese.

### Windows 10 / 11 x64

[Download the Windows installer](https://github.com/mucijinchen/Cat/releases/download/v1.9.7/Cat-Windows-x64-Setup.exe). Quit the previous version from the system tray, run the installer and launch **Cat** from the Start menu. The installer is for the current user. To uninstall, quit Cat and remove it from **Settings → Apps**. Preferences are kept.

For a [portable copy](https://github.com/mucijinchen/Cat/releases/download/v1.9.7/Cat-Windows-x64.zip), extract the entire archive into a new folder. Open the **Cat** folder and run **Cat.exe**. Keep **WebView2Loader.dll** and **web** beside it. Install the [Microsoft WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) if prompted. This build is unsigned. Check the SHA-256 above before running it. Closing the panel keeps the pet running. Click the tray icon to reopen the playground or right-click to pause or quit.

If the tray icon is missing, double-click **Exit Cat.cmd** in the new folder or run `.\Cat.exe --quit` from PowerShell. If an older build is unresponsive, use Task Manager to end its Cat.exe process. If startup still points to the old folder, switch **登录时启动** off and back on. Some touchpad drivers send scroll events only to the active window. You can still roll the pet inside the playground.

### macOS

1. [Download Cat.dmg 1.9.11](https://github.com/mucijinchen/Cat/releases/download/v1.9.11/Cat.dmg) for macOS 14 or later on Apple silicon or Intel. If you are moving Cat to a different folder, disable any existing login item in the old app first. Quit Cat, open the disk image and drag **Cat** to **Applications**. Eject the disk image and launch Cat from **Applications**. A [ZIP version 1.9.11](https://github.com/mucijinchen/Cat/releases/download/v1.9.11/Cat.zip) is also available.
2. This build is ad hoc signed and has not been notarized by Apple. Check the SHA-256 above before opening it. If you trust the download and macOS blocks it, look for **Open Anyway** under **System Settings → Privacy & Security**.
3. Click the cat icon in the menu bar. Choose **试玩场** to try the playground or **选择宠物** to switch pets. Scroll with two fingers to roll and reverse direction. Use **动作图鉴** to explore 16 animations from eight angles.
4. Disable **每天自动检查更新** to turn off daily GitHub update checks. Updates are never installed automatically.

Version 1.9.11 buffers a few rendered poses during the spin-and-fall animation. The native display clock keeps the sequence moving across brief WebKit delays and intermediate poses are filled in on recovery. The original clip duration is unchanged. Playback can lag the model by up to 145 ms in the middle of a spin. Excluded apps still hide the pet immediately. A return within 100 ms can resume the spin. When quitting an app briefly hands focus to the login process, Cat blocks pointer input and rechecks focus after 20 ms before hiding the overlay. Session locks, sleep, authentication agents and user exclusions still hide it immediately. The dual-stream capture tools are for development tests only and are excluded from the app.

Cat uses a private macOS SkyLight API for its overlay. The API may change in future macOS releases. Cat falls back to standard AppKit windows if the API is unavailable. To use AppKit for one session, quit Cat and run `open -a Cat --args -CatUseAppKitSpaces YES` in Terminal. Launch Cat normally to restore the default.

## 构建与验证

### Windows x64

使用 Zig 0.14.1、Node.js 24、Python 3 和 curl。将环境变量 `ZIG` 设为 `zig.exe` 的完整路径，让构建和音量测试使用同一工具链。构建时会校验 WebView2 SDK 和动画资源。详见 [Windows 构建与自检说明](Windows/README.md)。

```sh
node Windows/test.cjs
node Windows/studio-test.cjs
node Windows/audio-test.cjs
python Windows/volume-test.py
python Windows/native-test.py
node Tests/viewport.js
node Windows/build.mjs
node Windows/engine-test.cjs
```

### macOS

需要支持 macOS 14 的 Xcode 或命令行工具、Node.js 18+ 和 Python 3。运行桌面测试时请保持登录会话可见。

```sh
bash Scripts/test.sh
bash Scripts/build.sh
bash Scripts/check-app.sh
python3 Scripts/source-release.py
shasum -a 256 -c dist/SHA256.txt
open dist/Cat.app
```

使用 `bash Scripts/build.sh --native` 仅构建本机架构。发布者可以同时提供 `CAT_SIGN_ID`（Developer ID Application 身份）和 `CAT_NOTARY_PROFILE`（本机钥匙串中的公证配置名）来签名、送审并装订公证票据。请勿将凭据提交至仓库。

退出日常实例后，可运行 `dist/Cat.app/Contents/MacOS/Cat --measure` 查看每两秒的微移、翻滚和换向统计。每组依次为间隔数、总毫秒、最长毫秒及超过 25 毫秒的次数。

### 应用切换与全屏回归测试

可选的 `bash Tests/Continuity/run-continuity.sh` 在本机解压并重签一份临时测试副本，不会改动发布包。系统可能提示授予屏幕录制权限。它会在两扇测试窗口间切换焦点、进出全屏，运行时请保持桌面可见。测试轨迹与真实鼠标输入隔离，两路采样都只选择该副本的宠物窗口，记录时间、像素计数和画面哈希，不保存屏幕图像。

四组测试分别把原地转晕和跑动与应用激活、全屏切换组合。转晕与激活的组合还会在测试副本中短暂保持旧画面，验证原生播放。可用 `CONTINUITY_CASE=spin+focus`、`spin+full`、`run+focus` 或 `run+full` 单独运行一组。设置 `CONTINUITY_KEEP=1` 可以保留临时副本和日志。

两路按系统时钟对齐。测试副本还会分批报告自身的绘制时间，便于判断漏采期间画布是否仍在更新。绘制记录不能证明画面已显示，不计入采样覆盖率。相同图像的持续时间、两次画面变化的间隔和缺少图像样本的时间分别统计。缺样期间无法判断实际显示内容。空白画面、切换次数不足、两路共同缺样超过 90 毫秒或任一路超过 90 毫秒未检测到画面变化都会导致测试失败。
