# Cat

**[下载 Cat 1.9.1 for macOS](https://github.com/mucijinchen/Cat/releases/download/v1.9.1/Cat.zip)** · [Release notes](https://github.com/mucijinchen/Cat/releases/tag/v1.9.1) · [English](#english)

一只跟着 Mac 指针走的桌面宠物。移动指针，它会小步跟上或跑来追你。双指滚动，它会顺着你的手势翻滚。停下来一会儿，它就坐下、趴好，最后睡着。

![Cat 的黑猫行走、橘猫翻滚与暹罗猫睡眠动画](Docs/Screenshots/demo.gif)

## 安装

1. 下载 **[Cat.zip](https://github.com/mucijinchen/Cat/releases/download/v1.9.1/Cat.zip)**。同一安装包支持 macOS 14 及以上版本的 Apple 芯片和 Intel Mac。无需登录 GitHub。
2. 升级前先从菜单栏猫脸退出旧版。双击压缩包，把 **Cat.app** 拖到「应用程序」，打开它。旧版偏好设置会保留。
3. 点击菜单栏猫脸，打开「试玩场」。拖一下毛线球，或点「滚动」看看宠物翻滚。关闭窗口后，宠物仍会留在桌面。可以随时从菜单栏暂停或退出。

> 1.9.1 使用本地临时签名，未经 Apple 公证。如 macOS 阻止打开，请先确认下载来源并核对下方校验值。仅在信任此版本时，前往「系统设置 → 隐私与安全性」查看 Cat 对应的「仍要打开」选项。

<details>
<summary>校验 Cat.zip · SHA-256</summary>

```sh
shasum -a 256 ~/Downloads/Cat.zip
```

`4775613302536c3ee4165a48a32fb5967de1632d939e4b1375c4f9a6ff60104e`

</details>

![Cat 1.9.1 试玩场，右上角爪印可切换宠物](Docs/Screenshots/playground.png)

## 和宠物互动

在窗口右上角点爪印，或打开菜单栏的「选择宠物」，从 **12 种宠物、66 种外观** 中挑选。桌面和试玩场会同步切换。

| 操作 | 宠物反应 |
| --- | --- |
| 缓慢移动或快速移动指针 | 走路或奔跑。可调整体型、跟随距离和速度 |
| 双指上下滑动或转动滚轮 | 连续翻滚，反向滑动时改变方向。可开启「始终完整翻滚」 |
| 左键、右键、中键 | 分别伸出左爪、右爪或双爪 |
| 按住约 0.22 秒或拖动毛线球 | 抓握、拖动，松开后球会滚动 |
| 轻轻来回移动或快速摇晃 | 呼噜转身或转晕 |
| 停下指针 | 默认约 1 秒坐下，2.2 秒趴下，3.7 秒入睡 |
| 调节系统音量 | 根据音量变化发出不同强度的叫声。需要启用音效且输出设备支持音量通知 |

## 观察每一步

| 动作图鉴 | 动作原理 |
| --- | --- |
| ![黑猫的十六个动作](Docs/Screenshots/actions.png) | ![行走时的关节和接地点](Docs/Screenshots/joints.png) |
| 查看 16 个动作和 8 个方向，以 0.25×、0.5× 或 1× 播放，也可以暂停逐帧查看。 | 打开骨骼、关节和跟随路径，慢放观察四只爪子的抬起与落地。 |

图片由 Cat 1.9.0 界面和动画引擎离屏渲染。[查看双色动作总览](dist/Cat.png)

## 更新与隐私

- 1.9.1 在 GitHub API 不可用时，会通过公开发布页和安装包响应确认最新版本，无需登录。

- 1.9.0 减少启动预绘工作，分批解码录音。悬停菜单栏猫脸可查看绘制频率和最长帧间隔。详见[验收报告](验收报告.md)。
- 菜单栏提供「检查更新…」和「每天自动检查更新」。自动检查默认开启，可随时关闭。应用启动后或持续运行时查询 GitHub 最新正式版，成功后 24 小时内不重复自动查询，失败时每小时重试。
- 更新请求不上传指针轨迹或设置。发现新版时由你选择是否打开发布页，应用不会自动下载安装。关闭自动检查后仍可离线使用宠物。

## English

Cat is a macOS menu bar pet that walks, runs, rolls and falls asleep beside your pointer. Choose from 12 pets and 66 appearances. The interface is in Simplified Chinese.

1. [Download Cat.zip](https://github.com/mucijinchen/Cat/releases/download/v1.9.1/Cat.zip) for macOS 14 or later on Apple silicon or Intel. Quit any previous version, unzip the archive and move **Cat.app** to **Applications**.
2. This build is ad hoc signed and has not been notarized by Apple. Check the SHA-256 above before opening it. If you trust the download and macOS blocks it, look for **Open Anyway** under **System Settings → Privacy & Security**.
3. Click the cat icon in the menu bar. Choose **试玩场** to try the playground or **选择宠物** to switch pets. Scroll with two fingers to roll and reverse direction. Use **动作图鉴** to explore 16 animations from eight angles.
4. Disable **每天自动检查更新** to turn off daily GitHub update checks. Updates are never installed automatically.

## 构建与验证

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

[素材、源码和许可范围](素材与许可.md)
