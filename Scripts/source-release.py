#!/usr/bin/env python3
"""在项目内运行 python3 Scripts/source-release.py。仅打包源码可加 --source-only。"""
import argparse
import hashlib
import re
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit
from zipfile import BadZipFile, ZipFile

from package_guard import MAC, TICKET, source_snapshot, verify_zip, write_archive


ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
APP_ZIP = DIST / "Cat.zip"
SOURCE_ZIP = DIST / "Cat-source.zip"


def verify_sources(output, files, temporary):
    verify_zip(output, {"Cat/" + name for name, _, _ in files})
    with ZipFile(output) as archive:
        archive.extractall(temporary)
    base = temporary / "Cat"
    for name, data, _ in files:
        if (base / name).read_bytes() != data:
            raise ValueError(f"源码包解压后字节不一致 {name}")
    return base


# 校验解压后的文档，避免指向仅在开发工作区中存在的文件。
# 覆盖 Markdown 行内链接、图片、引用式链接定义和内嵌 HTML 的 src/href。
LINK = re.compile(
    r'(?:\]\(|^ {0,3}\[[^\]\n]+\]:)[ \t]*(?:<([^>\n]+)>|((?:\\.|\([^()\n]*\)|[^\s()])+))'
    r'|<[^>\n]*?\b(?:src|href)\s*=\s*["\']([^"\']+)["\']',
    re.MULTILINE | re.IGNORECASE,
)


def verify_links(base):
    count = 0
    for doc in sorted(base.rglob("*")):
        if doc.suffix.lower() != ".md":
            continue
        content = doc.read_text(encoding="utf-8")
        content = re.sub(r"^ {0,3}(`{3,}|~{3,})[^\n]*\n.*?^ {0,3}\1\s*$", "",
                         content, flags=re.MULTILINE | re.DOTALL)
        for match in LINK.finditer(content):
            target = next(value for value in match.groups() if value)
            link = urlsplit(re.sub(r"\\([ ()])", r"\1", target))
            if link.scheme or link.netloc or not link.path:
                continue
            path = unquote(link.path)
            if path.startswith("/"):
                raise ValueError(f"文档引用本机绝对路径 {doc.relative_to(base)} → {target}")
            file = (doc.parent / path).resolve()
            if (base not in file.parents and file != base) or not file.exists():
                raise ValueError(f"源码包内链接无效 {doc.relative_to(base)} → {target}")
            count += 1
    return count


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source-only", action="store_true", help="仅生成源码及独立校验值")
    args = parser.parse_args()
    DIST.mkdir(exist_ok=True)
    build = ROOT / ".build"
    build.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="source-release.", dir=build) as directory:
        temp = Path(directory)
        output = temp / SOURCE_ZIP.name
        files = list(source_snapshot())
        write_archive(output, (("Cat/" + name, data, mode) for name, data, mode in files))
        base = verify_sources(output, files, temp)
        links = verify_links(base)
        app_files = 0
        if not args.source_only:
            expected = MAC | {TICKET} if (DIST / TICKET).is_file() else MAC
            verify_zip(APP_ZIP, expected, DIST)
            app_files = len(expected)
        def digest(path):
            return f"{hashlib.sha256(path.read_bytes()).hexdigest()}  dist/{path.name}\n"

        source_check = temp / "Cat-source.zip.sha256"
        source_check.write_text(digest(output), encoding="utf-8")
        checksums = temp / "SHA256.txt"
        if not args.source_only:
            checksums.write_text(digest(APP_ZIP) + digest(output), encoding="utf-8")
        # 在所有校验完成前不触碰当前交付包。
        output.replace(SOURCE_ZIP)
        source_check.replace(DIST / source_check.name)
        if not args.source_only:
            checksums.replace(DIST / checksums.name)
    print(f"已核对 {len(files)} 个源码文件、{links} 个本地链接。")
    print("已生成 dist/Cat-source.zip 和 dist/Cat-source.zip.sha256")
    if not args.source_only:
        print(f"已核对 {app_files} 个 Mac 应用文件，已生成 dist/SHA256.txt。")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, BadZipFile) as error:
        sys.exit(f"发布失败 · {error}")
