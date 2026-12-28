"""Shared release policy. Every shipped file must have a known destination."""
import argparse
import hashlib
import re
import stat
import subprocess
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = "Scripts/source-files.txt"
# Independent of the vendor checksum file. Never let a new row expand a package.
MODULES = {f"lib/{name}.js" for name in
           "clips controller dog hamster pose rabbit rig sounds".split()}
MODULES.update({"animals/cats.js", "animals/mouse.js", "animals/spiders.js", "coats.js"})
SHARED = MODULES | {"desktop.js", "mixer.js", "yarn.js"}
MAC_RESOURCES = {"CatCursor/" + name for name in SHARED | {"index.html"}}
MAC_RESOURCES.update({"Cat.icns", "CatCursor-LICENSE.txt", "THIRD-PARTY.md"})
MAC_RESOURCES.update(name + ".js" for name in
                     "paws bridge desktopUI spinPreview play classic sheet measure".split())
MAC = {"Cat.app/Contents/Resources/" + name for name in MAC_RESOURCES}
MAC.update({"Cat.app/Contents/" + item for item in
            ("Info.plist", "MacOS/Cat", "_CodeSignature/CodeResources")})
# stapler can add a separate ticket beside the code signature.
TICKET = "Cat.app/Contents/CodeResources"
WEB = SHARED | {"icon.png", "desktop.html", "scene.html", "studio.html", "studio.css"}
WEB.update(name + ".js" for name in
           "studio scene desktop-client runtime pcm host check model paws bridge desktopUI play classic sheet".split())
WINDOWS = {"Cat/web/" + name for name in WEB}
WINDOWS.update({"Cat/" + name for name in (
    "Cat.exe", "WebView2Loader.dll", "WebView2-LICENSE.txt", "CatCursor-LICENSE.txt",
    "THIRD-PARTY.md", "README.md", "Exit Cat.cmd")})

# Fast offline checks for local builds. CI also runs Gitleaks. Never print the match.
SENSITIVE = re.compile(
    rb"-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|"
    rb"(?:gh[pousr]_|github_pat_|sk-proj-|xox[baprs]-)[a-zA-Z0-9_-]{20,}|"
    rb"\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|https?://[^\s/:@]+:[^\s/@]+@|"
    rb"\b(?:AIza[0-9A-Za-z_-]{35}|eyJ[a-zA-Z0-9_-]{6,}\.eyJ[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]{12,})\b|"
    rb"(?i:(?:[a-z]:[\\/]+Users[\\/]+|/(?:Users|home)/)[^\\/\s\x22']+[\\/])|"
    rb"(?i:\b(?:api[_-]?key|access[_-]?token|client[_-]?secret|password|passwd)"
    rb"[\x22']?\s*[:=]\s*(?:[\x22'][^\x22'\r\n]{6,}[\x22']|[A-Za-z0-9+_./=-]{8,}))"
)
FORBIDDEN = re.compile(
    r"(?i)(?:^|/)(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.git(?:/.*)?|id_(?:rsa|ed25519).*|"
    r"\.(?:ssh|aws|gnupg)(?:/.*)?|\.envrc|\.pypirc|\.git-credentials|(?:auth|secrets)\.json|"
    r"credentials(?:\..*)?|.*\.(?:p12|pfx|p8|pem|key|mobileprovision|provisionprofile|"
    r"keychain(?:-db)?|jks|keystore|log|zip|dmg))$"
)


def scan(name, data):
    if SENSITIVE.search(data) or (b"\0" in data and SENSITIVE.search(data.replace(b"\0", b""))):
        raise ValueError(f"疑似凭据或个人路径，请在本机复核文件 {name}")


def is_link(path):
    return path.is_symlink() or getattr(path, "is_junction", lambda: False)()


def regular(root, name):
    path = root
    for part in PurePosixPath(name).parts:
        path = path / part
        if is_link(path):
            raise ValueError(f"不允许符号链接 {name}")
    if not path.is_file():
        raise ValueError(f"缺少文件 {name}")
    return path


def source_manifest(data):
    names = data.decode("utf-8").splitlines()
    for name in names:
        p = PurePosixPath(name)
        if (not name or p.is_absolute() or p.as_posix() != name or ".." in p.parts or
                "\\" in name or ":" in name or FORBIDDEN.search(name)):
            raise ValueError("发布清单含不安全的路径")
    if MANIFEST not in names or len(set(n.casefold() for n in names)) != len(names):
        raise ValueError("发布清单不完整或重复")
    return names


def source_snapshot(root=ROOT):
    # Read the allowlist AND the bytes from the same immutable Git revision.
    # A distributed source archive can be rebuilt without Git using its own list.
    if (root / ".git").exists():
        def git(*args):
            return subprocess.check_output(["git", *args], cwd=root)
        rev = git("rev-parse", "--verify", "HEAD").decode().strip()
        names = source_manifest(git("show", rev + ":" + MANIFEST))
        tree = {}
        for row in git("ls-tree", "-rz", rev).split(b"\0"):
            if row:
                meta, path = row.split(b"\t", 1)
                tree[path.decode()] = meta.split()[0]
        if set(names) != set(tree):
            raise ValueError("Git 提交与源码清单不同，请核对新增或移除的文件")
        for name in names:
            if tree[name] not in (b"100644", b"100755"):
                raise ValueError(f"只允许普通文件 {name}")
            data = git("show", rev + ":" + name)
            if name != "dist/Cat.png" and regular(root, name).read_bytes() != data:
                raise ValueError(f"源码与 HEAD 不一致，请先核对并提交 {name}")
            scan(name, data)
            yield name, data, tree[name] == b"100755"
    else:
        for name in source_manifest(regular(root, MANIFEST).read_bytes()):
            path = regular(root, name)
            data = path.read_bytes()
            scan(name, data)
            yield name, data, bool(path.stat().st_mode & 0o111)


def vendor(root=ROOT):
    rows = [line.split() for line in regular(root, "Vendor/Original/SHA256.txt").read_text().splitlines()]
    if len(rows) != len(MODULES) or {name for _, name in rows} != MODULES:
        raise ValueError("原版资源清单不匹配")
    for digest, name in rows:
        data = regular(root, "Vendor/Original/" + name).read_bytes()
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"原版资源校验失败 {name}")
        scan(name, data)
        yield name, data


def build_inputs(root=ROOT):
    names = source_manifest(regular(root, MANIFEST).read_bytes())
    for name in names:
        if name.startswith(("Resources/", "Sources/", "Windows/", "Vendor/")) or name == "THIRD-PARTY.md":
            scan(name, regular(root, name).read_bytes())
    list(vendor(root))
    return [name for name in names if name.startswith("Sources/") and name.endswith(".swift")]


def stage_mac(dest, root=ROOT):
    # Write bytes only. Do not copy Finder metadata, siblings or local links.
    for name, data in vendor(root):
        out = dest / "CatCursor" / name
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)
    for name in sorted(MAC_RESOURCES):
        if name.removeprefix("CatCursor/") in MODULES:
            continue
        src = {"CatCursor/yarn.js": "Vendor/CatCursor/Resources/yarn.js",
               "THIRD-PARTY.md": "THIRD-PARTY.md"}.get(name, "Resources/" + Path(name).name)
        data = regular(root, src).read_bytes()
        scan(src, data)
        (dest / name).write_bytes(data)


def write_archive(archive, files):
    # Fixed order, time and modes. No original owner, extra fields or comments.
    with ZipFile(archive, "w") as z:
        for name, data, executable in files:
            entry = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = (stat.S_IFREG | (0o755 if executable else 0o644)) << 16
            z.writestr(entry, data, compress_type=ZIP_DEFLATED, compresslevel=9)


def package_windows(archive, base):
    write_archive(archive, ((name, regular(base, name).read_bytes(), name == "Cat/Cat.exe")
                            for name in sorted(WINDOWS)))
    verify_zip(archive, WINDOWS, base)


def verify_zip(archive, expected, base=None):
    directories = {str(p) + "/" for name in expected for p in PurePosixPath(name).parents if p.parts}
    allowed = expected | directories
    if base is not None:
        # The installer consumes the extracted directory recursively.
        # Reject stale files there even if the input archive itself is clean.
        pending = [base / top for top in {name.split("/")[0] for name in expected}]
        while pending:
            path = pending.pop()
            if is_link(path):
                raise ValueError("解压目录中含链接")
            name = path.relative_to(base).as_posix()
            directory = path.is_dir()
            if (name + "/" if directory else name) not in allowed:
                raise ValueError("解压目录含未授权文件")
            if directory:
                pending.extend(path.iterdir())
    with ZipFile(archive) as z:
        seen = set()
        for entry in z.infolist():
            name = entry.filename
            if (name in seen or name not in allowed or entry.orig_filename != name or
                    stat.S_IFMT(entry.external_attr >> 16) not in
                    (0, stat.S_IFDIR if entry.is_dir() else stat.S_IFREG) or entry.comment or
                    (entry.is_dir() and entry.file_size)):
                raise ValueError("压缩包含重复、未授权文件或链接")
            seen.add(name)
            if entry.is_dir():
                continue
            data = z.read(entry)
            scan(name, data)
            if base is not None and data != regular(base, name).read_bytes():
                raise ValueError(f"打包内容不符 {name}")
        if z.comment or not expected.issubset(seen):
            raise ValueError("压缩包缺少文件或含附加注释")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["sources", "inputs", "stage-mac", "mac", "windows", "package-windows"])
    parser.add_argument("paths", nargs="*", type=Path)
    args = parser.parse_args()
    if args.mode == "sources":
        print("Verified source files:", sum(1 for _ in source_snapshot()))
    elif args.mode == "inputs":
        for name in build_inputs():
            print(name)
    elif args.mode == "stage-mac":
        stage_mac(*args.paths)
    elif args.mode == "package-windows":
        package_windows(*args.paths)
    else:
        archive, *base = args.paths
        expected = MAC if args.mode == "mac" else WINDOWS
        if args.mode == "mac" and base and (base[0] / TICKET).is_file():
            expected = MAC | {TICKET}
        verify_zip(archive, expected, *base)


if __name__ == "__main__":
    main()
