<div align="center">

<img src="../Windows/icon.png" width="76" height="76" alt="Orange tabby icon">

# Cat · A desktop pet for Mac and Windows

Move your pointer and a little cat trots after it. Scroll to make it roll. Stop for a moment and it curls up for a nap.

[![Download the macOS disk image](Assets/download-mac.svg)](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.dmg) [![Download the Windows x64 installer](Assets/download-windows.svg)](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64-Setup.exe)

[简体中文](../README.md) · [All releases](https://github.com/mucijinchen/Cat/releases)

![A black cat walking, a tabby rolling and a Siamese cat asleep](Screenshots/demo.gif)

</div>

## Get started

Cat has **12 pets and 66 looks**, including cats, dogs, spiders, a rabbit and a hamster. The interface is in Simplified Chinese. The [menu guide](#menu-guide) pairs each label with its English meaning.

### macOS

1. Download [Cat.dmg](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.dmg) for macOS 14 or later. The same file works on Apple silicon and Intel Macs. A [ZIP archive](https://github.com/mucijinchen/Cat/releases/latest/download/Cat.zip) is also available.
2. Quit any running copy. Open the disk image, drag **Cat** to **Applications**, eject the image and launch Cat from **Applications**.
3. Click the cat in the menu bar and choose **试玩场** to open the playground. If you move the app to another folder, turn off **登录时自动启动** in the old copy first. Turn it back on in the new one.

The Mac build is ad hoc signed and has not been notarized by Apple. If macOS blocks it, see [Apple’s guidance](https://support.apple.com/guide/mac-help/mh40616/mac).

### Windows

1. Download the [Windows 10 or 11 x64 installer](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64-Setup.exe). Quit the old copy, run the installer and open **Cat** from Start. The installer runs for the current user.
2. For a [portable copy](https://github.com/mucijinchen/Cat/releases/latest/download/Cat-Windows-x64.zip), extract the entire archive into a new folder. Run `Cat.exe` inside **Cat** and keep `WebView2Loader.dll` and the `web` folder alongside it. If prompted, install the [Microsoft WebView2 Evergreen Runtime](https://developer.microsoft.com/microsoft-edge/webview2/).
3. Click the cat in the system tray to open the playground. Right-click for settings, pause or quit. Closing the panel leaves the pet running.

The Windows app and installer are unsigned. To uninstall, quit Cat and remove it under **Settings → Apps**. Your pet preferences are kept. When switching folders, turn off **登录时启动** in the original copy before enabling it in the new one.

## Menu guide

| In the app | What it does |
| --- | --- |
| 试玩场 · Playground | Fling a ball of yarn, try actions or simulate a volume change. The right sidebar lets you choose a pet and pointer, toggle shorthair stripes and outline the black shorthair. Check your current choices above **恢复默认**. |
| 选择宠物 · Choose a pet | Pick a species and a look. Cat remembers the last look for each pet. |
| 放出毛线球 · Bring out the yarn | Drag the ball or its loose end on the desktop. Choose **收起毛线球** to put it away. |
| 动作图鉴 · Animation gallery | Inspect 16 actions from eight angles, play them in slow motion or step through individual frames. |
| 动作原理 · How it moves | Follow the joints, paw positions and movement path. |
| 设置 · Settings | Adjust size, distance, speed and sound. Enable **输入文字时让开** to hide the pet over a text cursor. |
| 宠物特写 · Close-up | In the playground, hover over a move or click the floor. Use **返回桌面** to return to the same virtual desktop. |
| 退出 Cat · Quit | Close the pet and its control panel. |

## Everyday tips

- **Play.** Click the primary, secondary or middle mouse button for the left paw, right paw or both. Gently wiggle the pointer to make the pet purr and turn. Shake it quickly to make it dizzy.
- **Pause.** Choose **暂停并恢复系统指针** on Mac or **暂停桌面互动** on Windows. Select **继续桌面互动** to resume. On Mac, **在指定应用中暂停** hides the pet while a chosen app is in the foreground.
- **Customise.** Turn individual reactions on or off. A normal drag makes a new pet grip. If an upgrade kept the old yarn-on-drag behaviour, switch off the temporary yarn ball option in Settings. You can still bring out yarn from the menu.
- **Work offline.** Disable **每天自动检查更新** from the Mac menu bar or Windows settings to turn off daily update checks. Cat never installs updates automatically. Volume reactions use the output volume and mute state. They do not require a microphone.

## Troubleshooting

**No Windows tray icon?** Double-click `Exit Cat.cmd` alongside the app or run `.\Cat.exe --quit` in PowerShell from that folder. For an unresponsive older copy, check Task Manager for the old `Cat.exe`. If the wrong copy starts at sign-in, turn **登录时启动** off and back on in the copy you want to keep.

**No roll on a Windows touchpad?** Try scrolling in the playground. Some drivers only send gestures to the active window.

**Trouble switching desktops on Mac?** Cat uses a private SkyLight API for the overlay, with AppKit as a fallback. To test AppKit for one session, quit Cat and run `open -a Cat --args -CatUseAppKitSpaces YES` in Terminal. The next normal launch restores the default.

[Report an issue](https://github.com/mucijinchen/Cat/issues) · [中文使用指南](Guide.md)
