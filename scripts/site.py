"""Preview or publish the static site using its existing public URLs."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory
import webbrowser


ROOT = Path(__file__).resolve().parents[1]

# Repository paths on the left, published paths on the right. Blog post paths
# are also keys in the likes service, and participants use the two blind form URLs.
ROUTES = (
    ("homepage/index.html", "index.html"),
    ("homepage/.nojekyll", ".nojekyll"),
    ("homepage/zh", "zh"),
    ("homepage/assets", "academic"),
    ("homepage/scripts/navigation.js", "academic/navigation.js"),
    ("homepage/scripts/homepage-visits.js", "source/homepage-visits.js"),
    ("old-website/index.html", "old-website/index.html"),
    ("old-website/pages", ""),
    ("old-website/posts", "posts"),
    ("old-website/favicon.ico", "favicon.ico"),
    ("old-website/assets/covers", "source"),
    ("old-website/assets/images", "source"),
    ("old-website/assets/projects", "source"),
    ("old-website/assets/scripts", "source"),
    ("old-website/assets/styles", "source"),
    ("old-website/assets/images/photo1.png", "source/photo2.png"),
    ("apps/hot100", "hot100"),
    ("research/coErase", "coErase"),
    ("research/RolloutRemover/interactive", "RolloutRemover/interactive"),
    ("research/RolloutRemover/survey", "RolloutRemover/survey"),
    ("research/RolloutRemover/forms", "survey"),
)


def public_files(preview=False):
    args = ["git", "ls-files", "--cached", "-z"]
    if preview:
        args.extend(["--others", "--exclude-standard"])
    tracked = subprocess.check_output(args, cwd=ROOT).split(b"\0")
    names = [os.fsdecode(name) for name in tracked if name]
    files = {}
    for source, destination in ROUTES:
        if not (ROOT / source).exists():
            raise FileNotFoundError(f"Missing public source: {source}")
        prefix = source + "/"
        for name in names:
            if name == source:
                url = destination
            elif name.startswith(prefix):
                url = (Path(destination) / name[len(prefix):]).as_posix()
            else:
                continue
            if url in files:
                raise ValueError(f"Two files publish to /{url}: {files[url]} and {name}")
            path = ROOT / name
            if path.is_symlink():
                raise ValueError(f"Public assets must be regular files: {name}")
            if preview and not path.is_file():
                continue
            files[url] = path
    return files


def build(directory):
    directory.mkdir(parents=True, exist_ok=True)
    if any(directory.iterdir()):
        raise SystemExit(f"Choose an empty output directory: {directory}")
    files = public_files()
    for url, source in files.items():
        target = directory / url
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, target)
    print(f"Built {len(files)} public files in {directory}")


class PreviewHandler(SimpleHTTPRequestHandler):
    def translate_path(self, path):
        # The standard handler normalizes URL escapes, query strings and path
        # components. Its empty document root supplies a real 404 for misses.
        empty_path = Path(super().translate_path(path))
        relative = empty_path.relative_to(self.directory)
        file = self.server.public_files.get(relative.as_posix())
        if file is not None:
            return str(file)
        index = self.server.public_files.get((relative / "index.html").as_posix())
        return str(index.parent if index is not None else empty_path)

    def list_directory(self, path):
        self.send_error(404)


def preview(port, open_browser):
    files = public_files(preview=True)
    with TemporaryDirectory() as empty:
        handler = partial(PreviewHandler, directory=empty)
        with ThreadingHTTPServer(("127.0.0.1", port), handler) as server:
            server.public_files = files
            url = f"http://127.0.0.1:{server.server_port}/"
            print(f"Homepage preview: {url}", flush=True)
            if open_browser:
                webbrowser.open(url)
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("build").add_argument("directory", type=Path)
    serve = commands.add_parser("serve")
    serve.add_argument("--port", type=int, default=8000)
    serve.add_argument("--open", action="store_true")
    options = parser.parse_args()
    if options.command == "build":
        build(options.directory)
    else:
        preview(options.port, options.open)
