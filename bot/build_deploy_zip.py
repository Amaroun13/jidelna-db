from pathlib import Path
import os
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parent
OUTPUT = ROOT.parent / "bot.zip"


def build_archive():
    files = [
        ROOT / "package.json",
        ROOT / "package-lock.json",
        ROOT / "index.js",
    ]
    for directory in ("src", "test"):
        files.extend(sorted((ROOT / directory).rglob("*.js")))

    missing = [path for path in files if not path.is_file()]
    if missing:
        raise FileNotFoundError(f"Chybí soubory pro archiv: {', '.join(map(str, missing))}")

    temp_path = None
    try:
        with tempfile.NamedTemporaryFile(
            dir=OUTPUT.parent,
            prefix=".bot.zip.",
            suffix=".tmp",
            delete=False
        ) as temp_file:
            temp_path = Path(temp_file.name)

        with ZipFile(temp_path, "w", compression=ZIP_DEFLATED, compresslevel=9) as archive:
            for path in files:
                archive.write(path, path.relative_to(ROOT).as_posix())

        os.replace(temp_path, OUTPUT)
    finally:
        if temp_path and temp_path.exists():
            temp_path.unlink()


if __name__ == "__main__":
    build_archive()
    print(f"Vytvořen čistý deployment archiv: {OUTPUT}")
