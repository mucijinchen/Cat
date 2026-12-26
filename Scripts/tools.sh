#!/bin/bash
# 每次构建只配置当前脚本的环境，不改变系统工具链。
set -eu
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ -z "${DEVELOPER_DIR:-}" ]]; then
    for dev in /Applications/Xcode.app/Contents/Developer /Applications/Xcode-*.app/Contents/Developer; do
        if [[ -d "$dev" ]]; then export DEVELOPER_DIR="$dev"; break; fi
    done
fi
if [[ -x "${DEVELOPER_DIR:-}/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc" ]]; then
    SWIFTC="$DEVELOPER_DIR/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc"
    SDKROOT="$DEVELOPER_DIR/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk"
else
    SWIFTC="$(xcrun -f swiftc)"
    SDKROOT="$(xcrun --sdk macosx --show-sdk-path)"
fi
export SDKROOT
mkdir -p .build/modules
flags=(-swift-version 5 -sdk "$SDKROOT" -module-cache-path "$PWD/.build/modules")
