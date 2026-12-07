"""Build PhotoGrid Annotator from a local copy of Web Paint 3.2.0."""

import argparse
import hashlib
import json
import shutil
import tempfile
from pathlib import Path


ROOT = Path(__file__).resolve().parent
BASE_VERSION = "3.2.0"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def write_json(path, data):
    content = json.dumps(data, ensure_ascii=False, indent=3) + "\n"
    path.write_bytes(content.encode("utf-8"))


def apply_edits(path, patch):
    contents = path.read_bytes()
    if hashlib.sha256(contents).hexdigest() != patch["source_sha256"]:
        raise ValueError(f"Unexpected contents in {path.name}. Use the unmodified Web Paint {BASE_VERSION} release.")
    lines = contents.decode("utf-8").splitlines(keepends=True)
    for edit in reversed(patch["edits"]):
        start = edit["start"]
        lines[start:start + edit["delete"]] = edit["insert"]
    path.write_bytes("".join(lines).encode("utf-8"))


def update_manifest(path):
    manifest = read_json(path)
    manifest["name"] = "摄影Web赏析工具"
    manifest["action"]["default_title"] = manifest["name"]
    manifest["commands"].update({
        "toggle-pen-shape": {
            "description": "__MSG_cmd_toggle_pen_shape__",
            "suggested_key": {"default": "Alt+Shift+D"},
        },
        "frame-thirds": {
            "description": "__MSG_cmd_frame_thirds__",
            "suggested_key": {"default": "Alt+G"},
        },
    })
    for key in ("homepage_url", "key", "update_url"):
        manifest.pop(key, None)
    write_json(path, manifest)


def build(source, output):
    manifest = read_json(source / "manifest.json")
    if manifest.get("version") != BASE_VERSION or manifest.get("homepage_url") != "https://web-paint.pdfwork.com/":
        raise ValueError(f"Select the folder containing the original Web Paint {BASE_VERSION} manifest.json.")
    if output == source or source in output.parents:
        raise ValueError("Choose an output folder outside the original extension folder.")
    if output.exists():
        raise FileExistsError(f"Output folder already exists. Choose an empty destination path. {output}")

    changes = read_json(ROOT / "patches" / "changes.json")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as temporary:
        staging = Path(temporary) / "extension"
        shutil.copytree(source, staging, ignore=shutil.ignore_patterns("_metadata"))
        for name, patch in changes["text"].items():
            apply_edits(staging / name, patch)
        for locale, messages in changes["locales"].items():
            path = staging / "_locales" / locale / "messages.json"
            translated = read_json(path)
            translated.update(messages)
            write_json(path, translated)
        update_manifest(staging / "manifest.json")
        (staging / "js" / "welcome.js").unlink()
        shutil.copytree(ROOT / "patches" / "files", staging, dirs_exist_ok=True)
        staging.rename(output)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="folder containing the original Web Paint manifest.json")
    parser.add_argument("--output", type=Path, default=ROOT / "dist" / "PhotoGrid-Annotator")
    args = parser.parse_args()
    output = args.output.resolve()
    try:
        build(args.source.resolve(), output)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(output)


if __name__ == "__main__":
    main()
