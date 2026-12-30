# Cat user guide

[Project home](English.md) · [Mac](#macos) · [Windows](#windows) · [Menu guide](#menu-guide) · [Troubleshooting](#troubleshooting) · [简体中文](Guide.md)

Cat has **12 pets and 66 looks**, including cats, dogs, spiders, a rabbit and a hamster. The app uses Simplified Chinese. The [menu guide](#menu-guide) pairs each label with its English meaning.

## Installation

If you’re upgrading, choose **退出 Cat** (Quit Cat) in the menu bar or system tray first. Closing the window leaves the desktop pet running.

### macOS

1. Download [Cat.dmg](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.dmg) for macOS 14 or later. The same file works on Apple silicon and Intel Macs. A [ZIP archive](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.zip) is also available.
2. Open the disk image, drag **Cat** to **Applications**, eject the image and launch Cat from **Applications**.
3. Click the cat in the menu bar and choose **打开主页** to open the playground. If you move the app to another folder, turn off **登录时自动启动** in the old copy first. Turn it back on in the new one.

The Mac app is signed ad hoc and hasn’t been notarized by Apple. If macOS blocks it, see [Apple’s guidance](https://support.apple.com/guide/mac-help/mh40616/mac).

### Windows

1. Download the [Windows 10 or 11 x64 installer](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64-Setup.exe). Run the installer and open **Cat** from Start. The installer runs for the current user.
2. For a [portable copy](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64.zip), extract the entire archive into a new folder. Run `Cat.exe` inside **Cat** and keep `WebView2Loader.dll` and the `web` folder alongside it. If prompted, install the [Microsoft WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Click the cat in the system tray to open the playground. You can also right-click it and choose **打开试玩场**. The same menu contains settings, pause and quit.

The Windows app and installer are unsigned. To uninstall, quit Cat and remove it under **Settings → Apps**. Your pet preferences are kept. When switching folders, turn off **登录时启动** in the original copy before enabling it in the new one.

## Menu guide

| In the app | What it does |
| --- | --- |
| 打开主页 (Mac) / 打开试玩场 (Windows) · Open the playground | Fling a ball of yarn, try actions or simulate a volume change. On Mac, click **设置** to open the sidebar. Select a pet and pointer, or toggle stripes and outlines for each coat. Review your choices above **恢复默认** (Restore defaults). |
| 选择宠物 · Choose a pet | Pick a species and a look. Cat remembers the last look for each pet. |
| 放出毛线球 · Bring out the yarn | Drag the ball or its loose end on the desktop. Choose **收起毛线球** to put it away. |
| 动作图鉴 (Windows) · Animation gallery | On Windows, choose **动作图鉴** from the tray menu. On Mac, browse all 16 actions in the strip at the bottom of the window. Click a thumbnail to play the action, then click again to replay. |
| 动作原理 · How it moves | Follow the joints, paw positions and movement path. |
| 设置 · Settings | Adjust size, distance, speed and sound. Enable **输入文字时让开** to hide the pet over a text cursor. |
| 退出 Cat · Quit | Close the pet and its control panel. |

## Everyday tips

- **Play.** Click the primary, secondary or middle mouse button for the left paw, right paw or both. Gently wiggle the pointer to make the pet purr and turn. Shake it quickly to make it dizzy.
- **Pause.** Choose **暂停并恢复系统指针** on Mac or **暂停桌面互动** on Windows. Select **继续桌面互动** to resume. On Mac, **在指定应用中暂停** hides the pet while a chosen app is in the foreground.
- **Customise.** Turn individual reactions on or off. By default, your pet grabs when you drag. If an upgrade kept the old yarn-on-drag behaviour, switch off the temporary yarn ball option in Settings. You can still bring out yarn from the menu.
- **Work offline.** Disable **每天自动检查更新** from the Mac menu bar or Windows settings to turn off daily update checks. Cat never installs updates automatically. Volume reactions use the output volume and mute state. They do not require a microphone.

## Troubleshooting

**No Windows tray icon?** Double-click `Exit Cat.cmd` alongside the app or run `.\Cat.exe --quit` in PowerShell from that folder. For an unresponsive older copy, check Task Manager for the old `Cat.exe`. If the wrong copy starts at sign-in, turn **登录时启动** off and back on in the copy you want to keep.

**No roll on a Windows touchpad?** Try scrolling in the playground. Some drivers only send gestures to the active window.

**Trouble switching desktops on Mac?** Cat uses a private SkyLight API for the overlay, with AppKit as a fallback. To test AppKit for one session, quit Cat and run `open -a Cat --args -CatUseAppKitSpaces YES` in Terminal. The next normal launch restores the default.

[Project home](English.md) · [Report an issue](https://github.com/mucijinchen/Cat/issues) · [中文使用指南](Guide.md)
