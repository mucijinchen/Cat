# Cat

**[下载 Windows 1.10.3 · EXE x64](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat-Windows-x64-Setup.exe)** · **[下载 macOS 1.10.3 · DMG 通用版](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat.dmg)** · [1.10.3 发布说明](https://github.com/mucijinchen/Cat/releases/tag/v1.10.3) · [English](#english)

一只跟着鼠标指针走的桌面宠物。移动指针，它会小步跟上或跑来追你。双指滚动，它会顺着你的手势翻滚。停下来一会儿，它就坐下、趴好，最后睡着。

![Cat 的黑猫行走、橘猫翻滚与暹罗猫睡眠动画](Docs/Screenshots/demo.gif)

## 1.10.3 更新

改进了 macOS 测试器首次取图、启动底板和退出时的时序。冷启动检查的上限从 40 毫秒降到 30 毫秒，分别检查独立窗口和底板的全部图像。透明区域预检单独计时，不计入猫猫画面。

两端应用重新打包。桌面宠物的动作、音效和设置与 1.10.2 一致。

### 1.10.2 的改进

修复了 macOS 测试器启动时偶发的 51 毫秒取样间隔。独立窗口先按显示器原生刷新率取图，确认底板画面开始变化后再调整双路采样频率。现在从第一张到最后一张画面逐路检查，也可单独复测启动过程，无需切换桌面。测试工具不随应用发布。

### 1.10.1 的改进

- **macOS** 在启动台、调度中心或桌面切换后重新显示时，猫猫会主动请求绘制。首帧和窗口尺寸尚未就绪时也有重试机制。短暂遮挡期间保留转晕动作已交给系统播放的姿势。切到排除列表中的应用时立即隐藏并停止声音，100 毫秒内切回同一视图可接上转晕进度。转晕开头会从当前步态提前绘制，并在启动时用离屏画布预热图片编码器。默认大小在支持的高刷屏上可预绘每秒最多 120 个姿势。大尺寸或低电量模式下维持 60 帧的预绘节奏。常用尺寸最多提前准备 0.4 秒的姿势，音效和动作仍一起开始。高刷时保留原来第一次侧身落地的显示时间，动作起止时间不变。
- **Windows** 收到重复的显示设置通知时，保留当前动作、拖动和声音。切换屏幕或修改缩放比例时重新校准指针和画布。
- **两端** 的转晕动作都从音效触发时开始计时。绘制中断后，猫猫会追上动作进度，不会重新播放音效。声音的速度和音高保持不变。设备和蓝牙耳机的输出延迟仍可能影响听感。

1.10 系列保留了每个物种的外观记忆、短毛猫的独立条纹、爪印和圆点指针标记、七项互动开关、动作图鉴末帧和 Windows 忙碌指针反应。

全屏测试分别检查显示画面和独立窗口的取样间隔。图层记录只用于排查原因。日常使用不会启动采样器，安装包不包含录屏工具。

## 安装

### Windows 10 / 11 · x64

1. 下载 **[Cat-Windows-x64-Setup.exe](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat-Windows-x64-Setup.exe)**。如果旧版正在运行，请先右击任务栏通知区域的猫图标，选择「退出 Cat」。
2. 双击安装包，按向导提示完成安装。默认仅为当前用户安装，可选创建桌面快捷方式。安装后从开始菜单打开 **Cat**。
3. 从便携版切换过来时，若「设置」提示登录启动指向旧目录，请关闭再开启「登录时启动」。要卸载安装版，先退出 Cat，再到 Windows 的「设置 → 应用」中找到 Cat 并卸载。宠物偏好会保留。

如需免安装，请下载 **[ZIP 便携版](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat-Windows-x64.zip)**，将整个压缩包解压到新目录，打开 **Cat** 文件夹并运行 **Cat.exe**。请保留同目录的 `WebView2Loader.dll` 和 `web` 文件夹。找不到托盘图标时，可双击 **Exit Cat.cmd** 退出。若旧版仍无响应，按 `Ctrl + Shift + Esc` 在任务管理器中确认并结束旧版 Cat.exe。

**关闭面板后，宠物会继续在桌面运行。** 左击托盘猫图标可重新打开面板，右击可暂停或退出。要从命令行退出，在 Cat 目录打开 PowerShell，运行 `.\Cat.exe --quit`。

Windows 版使用系统的 WebView2。若提示缺少运行时，请从[微软官网](https://developer.microsoft.com/microsoft-edge/webview2/)安装 Evergreen Runtime，再打开 Cat。无需安装 Node.js。

> Windows 安装包和应用均未签名，系统可能提示未知发布者。请核对下载来源和下方校验值。部分触控板仅向前台应用发送手势，遇到这种情况可在试玩场内滚动。

<details>
<summary>校验 Cat-Windows-x64-Setup.exe · SHA-256</summary>

在下载目录打开 PowerShell，运行

```powershell
Get-FileHash .\Cat-Windows-x64-Setup.exe -Algorithm SHA256
```

请与[本版 SHA-256 清单](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/SHA256SUMS.txt)中同名文件的值核对。

</details>

<details>
<summary>校验 Cat-Windows-x64.zip · SHA-256</summary>

在压缩包所在目录打开 PowerShell，运行

```powershell
Get-FileHash .\Cat-Windows-x64.zip -Algorithm SHA256
```

请与[本版 SHA-256 清单](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/SHA256SUMS.txt)中同名文件的值核对。

</details>

### macOS 14 及以上 · Apple 芯片和 Intel

1. 下载 **[Cat.dmg](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat.dmg)**。同一安装包支持 Apple 芯片和 Intel Mac，无需登录 GitHub。也可下载 [ZIP 版](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat.zip)。
2. 如果已开启「登录时自动启动」且要更换安装位置，请先在旧版设置中关闭该选项，注销旧版登录项。点击菜单栏猫脸，选择「退出 Cat」。双击 **Cat.dmg**，将左侧的 **Cat** 拖到右侧的「应用程序」文件夹。升级时替换旧版。推出磁盘映像，再从「应用程序」打开 Cat。旧版偏好设置会保留。如需登录时自动启动，可在新版设置中重新开启。
3. 点击菜单栏猫脸，打开「试玩场」。拖一下毛线球，或点「滚动」看看宠物翻滚。关闭窗口后，宠物仍会留在桌面。可以随时从菜单栏暂停或退出。

为让宠物在空间切换时保持可见，Cat 1.10.3 使用 macOS 的非公开 SkyLight 接口创建应用悬浮层。该接口可能随系统更新而变化。接口不可用时，Cat 会自动回退到标准 AppKit 窗口。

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

请与[本版 SHA-256 清单](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/SHA256SUMS.txt)中同名文件的值核对。

</details>

<details>
<summary>校验 Cat.zip · SHA-256</summary>

```sh
shasum -a 256 ~/Downloads/Cat.zip
```

请与[本版 SHA-256 清单](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/SHA256SUMS.txt)中同名文件的值核对。

</details>

![Cat 1.9.1 试玩场，右上角爪印可切换宠物](Docs/Screenshots/playground.png)

## 和宠物互动

可选 **12 种宠物、66 种外观**。在窗口右上角切换，或从 Windows 托盘、Mac 菜单栏打开「选择宠物」。桌面和试玩场会同步切换。

每种宠物能记住上次毛色，短毛猫可以单独调整条纹。设置中可选系统指针、爪印或圆点。后两种会在系统指针位置添加标记，保留系统指针。点击、拖动、滚动、猛摇、轻摇、休息和音量反应可以分别开关。

对照黑色短毛猫的轮廓时，可先选大小 48、开启浅色描边并关闭条纹，再在相同的显示倍率下比较。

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
| ![黑猫的十六个动作](Docs/Screenshots/actions.png) | ![行走时的关节和接地点](Docs/Screenshots/joints.png) |
| 查看 16 个动作和 8 个方向，以 0.25×、0.5× 或 1× 播放，也可以暂停逐帧查看。 | 打开骨骼、关节和跟随路径，慢放观察四只爪子的抬起与落地。 |

图片由 Cat 1.9.0 界面和动画引擎离屏渲染。[查看双色动作总览](dist/Cat.png)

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

Cat remembers a coat for each animal. Settings include seven independent reactions, per-coat stripes and optional pointer markers. New profiles grip on a regular drag. Upgrades retain the previous temporary yarn ball behavior, which you can turn off in Settings.

Cat is a desktop pet for Windows and macOS that walks, runs, rolls and falls asleep beside your pointer. Choose from 12 pets and 66 appearances. The interface is in Simplified Chinese.

### Windows 10 / 11 x64

[Download the Windows installer](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat-Windows-x64-Setup.exe). Quit the previous version from the system tray, run the installer and launch **Cat** from the Start menu. The installer is for the current user. To uninstall, quit Cat and remove it from **Settings → Apps**. Preferences are kept.

For a [portable copy](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat-Windows-x64.zip), extract the entire archive into a new folder. Open the **Cat** folder and run **Cat.exe**. Keep **WebView2Loader.dll** and **web** beside it. Install the [Microsoft WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) if prompted. This build is unsigned. Check the SHA-256 in the [release manifest](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/SHA256SUMS.txt) before running it. Closing the panel keeps the pet running. Click the tray icon to reopen the playground or right-click to pause or quit.

If the tray icon is missing, double-click **Exit Cat.cmd** in the new folder or run `.\Cat.exe --quit` from PowerShell. If an older build is unresponsive, use Task Manager to end its Cat.exe process. If startup still points to the old folder, switch **登录时启动** off and back on. Some touchpad drivers send scroll events only to the active window. You can still roll the pet inside the playground.

### macOS

1. [Download Cat.dmg 1.10.3](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat.dmg) for macOS 14 or later on Apple silicon or Intel. If you are moving Cat to a different folder, disable any existing login item in the old app first. Quit Cat, open the disk image and drag **Cat** to **Applications**. Eject the disk image and launch Cat from **Applications**. A [ZIP version 1.10.3](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/Cat.zip) is also available.
2. This build is ad hoc signed and has not been notarized by Apple. Check the SHA-256 in the [release manifest](https://github.com/mucijinchen/Cat/releases/download/v1.10.3/SHA256SUMS.txt) before opening it. If you trust the download and macOS blocks it, look for **Open Anyway** under **System Settings → Privacy & Security**.
3. Click the cat icon in the menu bar. Choose **试玩场** to try the playground or **选择宠物** to switch pets. Scroll with two fingers to roll and reverse direction. Use **动作图鉴** to explore 16 animations from eight angles.
4. Disable **每天自动检查更新** to turn off daily GitHub update checks. Updates are never installed automatically.

Version 1.10.3 starts the macOS window observer after a separate transparency check and coordinates panel setup and teardown. The cold-start test checks every image interval on each stream against a 30 ms limit. Both apps retain the behavior of 1.10.2.

Version 1.10.2 fixes a 51 ms warm-up gap in the macOS test recorder. It checks each stream from the first image through the last and supports a cold-start check without changing focus. Both apps retain the behavior of 1.10.1.

Version 1.10.1 keeps the spin and fall animation on the sound timeline after interrupted drawing. macOS retries a missed first frame after a window transition. Small spin animations can use up to 120 poses per second on a high-refresh Mac display. Larger bitmaps and Low Power Mode keep the 60 Hz preview. Windows preserves gestures and sounds when repeated display notifications leave the layout unchanged. Device latency may still affect playback. Tests check each capture stream independently. The app ships without the capture tools.

Cat uses a private macOS SkyLight API for its overlay. The API may change in future macOS releases. Cat falls back to standard AppKit windows if the API is unavailable. To use AppKit for one session, quit Cat and run `open -a Cat --args -CatUseAppKitSpaces YES` in Terminal. Launch Cat normally to restore the default.

## 构建与验证

### Windows x64

使用 Zig 0.14.1、Node.js 24、Python 3 和 curl。将环境变量 `ZIG` 设为 `zig.exe` 的完整路径，让构建和音量测试使用同一工具链。构建时会校验 WebView2 SDK 和动画资源。详见 [Windows 构建与自检说明](Windows/README.md)。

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

六组测试把原地转晕和奔跑分别与窗口激活、全屏切换、延后退出全屏组合。延后退出会让测试窗口在全屏多停留 2.35 秒，转晕与激活的组合则会短暂保持旧画面，验证原生播放。可用 `CONTINUITY_CASE=spin+focus`、`spin+full`、`spin+hold`、`run+focus`、`run+full` 或 `run+hold` 单独运行一组。用 `CONTINUITY_CASE=held` 一次验证两种延后退出场景。设置 `CONTINUITY_KEEP=1` 可以保留临时副本和日志。要在后台重新判定一轮已完成的测试，可用 `bash Tests/Continuity/verify-case.sh spin+hold 日志目录`，参数应与采集场景一致。复算不会激活窗口或重新取图。

GitHub 推送检查会在 Apple 芯片环境中验证窗口焦点、进出全屏和桌面往返，在 Intel 环境中验证两组焦点切换。调用 `--activation` 时只检查窗口行为、应用通知和后续绘制，不申请录屏权限，也不判定画面间隔。仅检查焦点时，测试工具等待目标进程实际取得前台后再发起下一次切换。11 次都要确认，每次最多等待 4 秒。取图测试的时间安排保持不变。Intel 托管桌面实测可以切换窗口，但对照程序也无法完成全屏切换。

发行前在实体 Mac 上对待发布的 `dist/Cat.zip` 运行 `CONTINUITY_CASE=held bash Tests/Continuity/run-continuity.sh`。两组均需通过下述图像检查。远端虚拟显示的定时诊断可在 GitHub Actions 单独运行 `Full-screen image timing diagnostics`。它保留相同的间隔限制，缺样和未完成切换都报错。虚拟显示测试与本机结果分开记录。

`CONTINUITY_CASE=comparison` 会先运行一组原生旋转图形作对照，然后测转晕和奔跑。对照程序使用相同的桌面图层位置和独立的进程标识，只播放系统旋转动画，不加载宠物或 WebKit。它的像素和时间只用于判断测试机状态，不能填补 Cat 的图像缺口。测试窗口在采样前完成进程启动，待采样器就绪再激活。

独立窗口采样收到首张有可见像素的图像后，再等约 120 毫秒启动合成画面采样。两路都收到图像才开始切换。主路采集屏幕上合成的 Cat 窗口，请求频率为显示器最高刷新率。副路独立采集同一窗口。默认情况下，两路均请求系统可交付的最高帧率。高刷新率大屏会减小输出图像尺寸，独立窗口保留八个缓冲区。两路都保留完整视野，按各自的原始时间戳对齐。正常到达的帧等到下一帧后再读像素，延迟达到 10 毫秒的帧立即按原顺序排队读取，结束时读完尾帧。普通双路测试只由主路运行刷新时钟。单路冷启动和底板测试由独立窗口请求显示器支持的最高刷新率，时钟回调不计入图像样本。设置 `CONTINUITY_PEER=live` 可对照两路合成画面。

测试分别报告全程和实际操作区间。操作从第一次窗口激活请求前开始，涵盖进出全屏及退出窗口后的短暂交接。开始与结束标记均不算作图像，跨越边界的真实样本间隔完整保留。每一路从首张到末张图像都独立检查，包括另一条路还未启动或已经停止的时间。任一路相邻图像间隔超过 40 毫秒，或超过 90 毫秒没有检测到画面变化，均判为失败。计算间隔始终使用原始时间戳，空闲通知和绘制回调不算作画面。测试还检查空白帧、进出全屏完成通知、切换次数及两路覆盖范围。默认会继续记录其余用例，只要有一项失败，整体就判为失败。

`--measure --measure-layer` 仅用于测试。转晕时从 Core Animation 的呈现图层读取宠物图像的变化序号，另行统计原生图层和网页绘制时间。它们不会填入屏幕或窗口的缺口。原生图像对象变化不能证明显示器实际显示了每一帧。

### 只测冷启动

在单屏 Mac 上运行 `bash Tests/Continuity/run-continuity.sh --warmup`。右上角会依次出现静音测试猫，分别奔跑和转晕。每次重新启动测试副本和采样器，只读取该测试窗口，不会激活其他应用或切换桌面。单路测试时，猫猫下方有一条 64 × 4 点的独立动画条，用于在转晕结束时维持屏幕刷新。它属于测试器的另一个窗口，不进入猫猫的取样或判定。测试需要屏幕录制权限。要同时验证两路交接，请先阅读下方的局部取样说明，再运行 `CONTINUITY_PLATE=1 bash Tests/Continuity/run-continuity.sh --warmup`。这个模式会在右上角显示小底板。每一路都必须有至少 2.5 秒的有效覆盖。冷启动测试逐路检查从首张到末张图像的全部间隔，超过 30 毫秒即失败。双路还会单独报告预热最大间隔，包含频率调整完成时跨越交接点的两张真实图像。

测试副本送出第一批绘制记录后，采样器先检查同一窗口左上角保留的 16 × 16 点透明区域。预检只读取这个角，任何不透明像素、错误尺寸、空白通知或读帧失败都会终止测试。预检日志单列用时和样本，不能用于补帧。随后开始独立窗口的完整采样，首帧、空闲通知和尾帧全部保留。检查取图间隔时请同时观察首次绘制到收到第一张图像的总耗时。

### 在测试底板内观察显示器合成画面

需要核实系统按窗口取图的缺口时，可在单屏 Mac 上明确启用 `CONTINUITY_PLATE=1 CONTINUITY_CASE=held bash Tests/Continuity/run-continuity.sh`。请先确认愿意允许屏幕局部取样。测试会切换窗口并显示不透明底板。两路使用独立的 ScreenCaptureKit 进程。主路在启动前锁定显示器和底板内部的裁剪框，直接观察该区域的合成画面。副路只取指定宠物窗口。两路共用系统合成器，不能代替外部相机。请保持测试区无遮挡。如果其他内容盖住底板，可能短暂进入取样区域。工具校验边缘与前景轮廓，发现异常立即丢弃该帧并停止后续切换，不保存图像、视频或声音。

底板进程与透明区域检查并行准备。两者都就绪后，独立窗口先按原生刷新率取图。收到同一测试猫窗口已交付真实图像的通知后，底板才开启局部取样。底板观察到三次不同的前景画面后，驱动脚本才通知窗口采样器原地调整频率，收到确认后再操作。交接时不重启采样流，不清空队列。两路此时分别使用 8 个缓冲区，最短取样间隔设置为 12 毫秒，可容纳约 96 毫秒或更长的送帧延迟。这给 120 Hz 屏幕相邻两次刷新之间的计时误差留出了余量。此设置只影响测量，猫猫仍按实际显示器刷新率播放。底板内的取样范围固定，目标输出尺寸是底板取样区逻辑宽高的一半。底板边缘有一枚独立移动的标记，用于确认屏幕合成是否仍在更新。它不计入猫猫的像素和动作变化。主路使用系统标记的显示时间，并与每张图像的原始时间戳核对，时间差达到 0.01 毫秒即停止。底板取样结束后，等独立窗口也读完再关闭底板。正式切换时，独立窗口预热阶段的上限为 30 毫秒。两路全程仍各自执行 40 毫秒上限，不能相互补样。默认测试不启用底板，GitHub 自动检查只使用合成像素做边界测试。测试工具不随应用安装。

单独检查读帧积压时，可对编译出的测试工具运行 `CONTINUITY_PLATE=1 ./Plate control 5 --stall-reader`。这会在右侧显示 5 秒小底板，依次让读帧线程停 44、56、67、85 和 116 毫秒。所有延迟均须触发，原始图像间隔仍须不超过 40 毫秒。这项测试不切换桌面，也不启动猫猫。
