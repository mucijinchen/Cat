"""Offline negative tests. Only generated placeholders enter the temporary tree."""
import hashlib
import shutil
import stat
import subprocess
import sys
import unittest
import warnings
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "Scripts"))
import package_guard as guard


class Packages(unittest.TestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.work = Path(folder.name)
        self.root = self.work / "repo"
        self.root.mkdir()

    def write(self, name, data=b"sample"):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        return path

    def source(self):
        return {name: data for name, data, _ in guard.source_snapshot(self.root)}

    def manifest(self, *files):
        self.write(guard.MANIFEST, ("\n".join([guard.MANIFEST, *files]) + "\n").encode())

    def git(self, *args):
        subprocess.run(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture.invalid",
                        "-c", "commit.gpgsign=false", *args], cwd=self.root,
                       check=True, stdout=subprocess.DEVNULL)

    def test_local_files_stay_out_even_without_git(self):
        self.manifest("Docs/Guide.md")
        self.write("Docs/Guide.md")
        self.write("Docs/.env.local")
        self.write("Docs/signing.p12")
        self.write("Docs/private-notes.md")
        self.assertEqual(set(self.source()), {guard.MANIFEST, "Docs/Guide.md"})

    def test_git_source_is_the_committed_snapshot(self):
        self.manifest("README.md")
        original = self.write("README.md")
        self.git("init", "-q")
        self.git("add", ".")
        self.git("commit", "-qm", "Fixture")
        self.write("untracked.txt")
        self.assertEqual(set(self.source()), {guard.MANIFEST, "README.md"})
        original.write_bytes(b"local edit")
        with self.assertRaises(ValueError):
            self.source()
        original.write_bytes(b"sample")
        self.git("add", "untracked.txt")
        self.git("commit", "-qm", "Unreviewed extra file")
        with self.assertRaises(ValueError):
            self.source()

    def test_paths_and_links(self):
        for name in ["Docs/.env.local", ".aws/config", ".ssh/config", "secrets.json", "Docs/KEY.PEM", "a.P12", "id_ed25519", "credentials.json",
                     "Cat.zip", "../outside", "/tmp/out", "a//b", "a\\b", "a/../b", "a:b", ".git/config"]:
            with self.subTest(name=name), self.assertRaises(ValueError):
                self.manifest(name)
                self.source()
        self.manifest("README", "readme")
        with self.assertRaises(ValueError):
            self.source()
        self.manifest("Docs/test.txt")
        outside = self.write("outside/test.txt")
        (self.root / "Docs").symlink_to(outside.parent, target_is_directory=True)
        with self.assertRaises(ValueError):
            self.source()
        self.manifest("link")
        (self.root / "link").symlink_to(outside)
        with self.assertRaises(ValueError):
            self.source()

    def test_credential_and_home_detection_redacts_values(self):
        samples = ["pass" + "word=placeholder", "gh" + "p_" + "z" * 36, "-----BEGIN " + "PRIVATE KEY-----",
                   "client_" + 'secret="placeholder"', "https://" + "example:fixture@invalid.test",
                   "/" + "Users/" + "sample/file", "C:" + "\\Users\\" + "sample\\file"]
        for value in samples:
            for encoding in ("utf-8", "utf-16le"):
                with self.assertRaises(ValueError) as error:
                    guard.scan("test.txt", value.encode(encoding))
                self.assertNotIn(value, str(error.exception))

    def test_macos_resources_have_exact_members_and_hashes(self):
        for folder in ["Resources", "Vendor"]:
            shutil.copytree(ROOT / folder, self.root / folder)
        self.write("Vendor/Original/lib/.env.local")
        self.write("Vendor/Original/animals/notes.txt")
        out = self.work / "out"
        guard.stage_mac(out, self.root)
        names = {f.relative_to(out).as_posix() for f in out.rglob("*") if f.is_file()}
        self.assertEqual(names, guard.MAC_RESOURCES)
        self.assertEqual((out / "CatCursor-LICENSE.txt").read_bytes(),
                         (ROOT / "Vendor/CatCursor/LICENSE").read_bytes())
        for name, data in guard.vendor(self.root):
            self.assertEqual((out / "CatCursor" / name).read_bytes(), data)
        self.write("Vendor/Original/lib/rig.js", b"changed")
        with self.assertRaises(ValueError):
            list(guard.vendor(self.root))
        extra = self.write("Vendor/Original/lib/extra.js")
        with (self.root / "Vendor/Original/SHA256.txt").open("a") as f:
            f.write("\n" + hashlib.sha256(extra.read_bytes()).hexdigest() + "  lib/extra.js\n")
        with self.assertRaises(ValueError):
            list(guard.vendor(self.root))

    def test_portable_archive_has_no_local_metadata(self):
        for name in guard.WINDOWS:
            self.write(name)
        first, second = self.work / "one.zip", self.work / "two.zip"
        guard.package_windows(first, self.root)
        self.write("Cat/Cat.exe").chmod(0o700)
        guard.package_windows(second, self.root)
        self.assertEqual(first.read_bytes(), second.read_bytes())
        with ZipFile(first) as z:
            self.assertEqual(z.namelist(), sorted(guard.WINDOWS))
            self.assertTrue(all(not entry.extra and entry.date_time[0] == 1980 for entry in z.infolist()))

    def test_archive_and_installer_tree_must_match(self):
        for policy in (guard.MAC, guard.WINDOWS):
            with self.subTest(entries=len(policy)):
                archive = self.work / "app.zip"
                with ZipFile(archive, "w") as z:
                    for name in policy:
                        z.write(self.write(name), name)
                guard.verify_zip(archive, policy, self.root)
                name = sorted(policy)[0]
                self.write(name, b"unexpected change")
                with self.assertRaises(ValueError):
                    guard.verify_zip(archive, policy, self.root)
                self.write(name)
                self.write(name + ".local")
                with self.assertRaises(ValueError):
                    guard.verify_zip(archive, policy, self.root)

    def test_archive_rejects_extra_missing_duplicate_link_and_comment(self):
        archive = self.work / "app.zip"
        name = "Cat/web/index.html"
        for case in ["extra", "missing", "duplicate", "link", "comment", "credential", "directory"]:
            with self.subTest(case=case), warnings.catch_warnings():
                warnings.simplefilter("ignore", UserWarning)
                with ZipFile(archive, "w") as z:
                    if case == "link":
                        entry = ZipInfo(name)
                        entry.create_system = 3
                        entry.external_attr = (stat.S_IFLNK | 0o777) << 16
                        z.writestr(entry, "sibling")
                    elif case == "credential":
                        z.writestr(name, "gh" + "p_" + "a" * 36)
                    elif case != "missing":
                        z.writestr(name, "data")
                    if case == "extra":
                        z.writestr("__MACOSX/._file", "metadata")
                    if case == "directory":
                        z.writestr("Cat/web/extra/", "")
                    if case == "duplicate":
                        z.writestr(name, "other")
                    if case == "comment":
                        z.comment = b"metadata"
                with self.assertRaises(ValueError):
                    guard.verify_zip(archive, {name})


if __name__ == "__main__":
    unittest.main(verbosity=2)
