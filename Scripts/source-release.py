#!/usr/bin/env python3
"""在项目内运行 python3 Scripts/source-release.py。须先执行构建脚本。"""
import hashlib
import re
import stat
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import unquote, urlsplit
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile, ZipInfo


ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
APP_ZIP = DIST / "Cat.zip"
SOURCE_ZIP = DIST / "Cat-source.zip"
INCLUDE = (
    "Docs/Screenshots", "Windows", "Vendor", "Sources", "Scripts", "Resources", "Tests", "README.md", "素材与许可.md",
    "验收报告.md", "验收记录/1.9.0", "dist/Cat.png", ".gitignore", ".gitattributes", ".github/workflows",
)


def source_files():
    for item in INCLUDE:
        path = ROOT / item
        if not path.exists() or path.is_symlink():
            raise ValueError(f"缺少交付文件或目录为符号链接 {item}")
        for file in sorted(path.rglob("*")) if path.is_dir() else [path]:
            rel = file.relative_to(ROOT)
            if "__pycache__" in rel.parts or file.name == ".DS_Store" or file.suffix == ".pyc":
                continue
            if file.is_symlink():
                raise ValueError(f"不打包指向其他位置的符号链接 {rel}")
            if file.is_file():
                yield rel


def package(output, files):
    with ZipFile(output, "w") as archive:
        for rel in files:
            path = ROOT / rel
            # 固定顺序、时间和权限，只保留可执行标志，重复构建不受文件复制时间影响。
            entry = ZipInfo("Cat/" + rel.as_posix(), (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            mode = 0o755 if path.stat().st_mode & 0o111 else 0o644
            entry.external_attr = (stat.S_IFREG | mode) << 16
            archive.writestr(entry, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)


def verify_sources(output, files, temporary):
    with ZipFile(output) as archive:
        expected = ["Cat/" + rel.as_posix() for rel in files]
        if archive.namelist() != expected:
            raise ValueError("源码包目录清单或文件顺序不一致")
        archive.extractall(temporary)
    base = temporary / "Cat"
    for rel in files:
        if (base / rel).read_bytes() != (ROOT / rel).read_bytes():
            raise ValueError(f"源码包解压后字节不一致 {rel}")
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


def verify_app():
    app = DIST / "Cat.app"
    binary = "Cat.app/Contents/MacOS/Cat"
    files = {p.relative_to(DIST).as_posix(): p for p in app.rglob("*") if p.is_file()}
    with ZipFile(APP_ZIP) as archive:
        # ditto 生成的 __MACOSX 目录保存 AppleDouble 元数据，不属于应用文件树。
        names = [i.filename for i in archive.infolist()
                 if not i.is_dir() and not i.filename.startswith("__MACOSX/")]
        if binary not in files or sorted(names) != sorted(files):
            raise ValueError("应用包清单与 dist/Cat.app 不匹配，请先重新构建")
        for name in names:
            if archive.read(name) != files[name].read_bytes():
                raise ValueError(f"应用包字节不一致 {name}")
    return len(files)


def main():
    build = ROOT / ".build"
    build.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="source-release.", dir=build) as directory:
        temp = Path(directory)
        output = temp / SOURCE_ZIP.name
        files = list(source_files())
        package(output, files)
        base = verify_sources(output, files, temp)
        links = verify_links(base)
        app_files = verify_app()
        checksums = temp / "SHA256.txt"
        checksums.write_text("".join(
            f"{hashlib.sha256(path.read_bytes()).hexdigest()}  dist/{path.name}\n"
            for path in (APP_ZIP, output)
        ), encoding="utf-8")
        # 在所有校验完成前不触碰当前交付包。
        output.replace(SOURCE_ZIP)
        checksums.replace(DIST / checksums.name)
    print(f"已核对 {len(files)} 个源码文件、{links} 个本地链接和 {app_files} 个应用文件。")
    print("已生成 dist/Cat-source.zip 和 dist/SHA256.txt")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, BadZipFile) as error:
        sys.exit(f"发布失败 · {error}")
