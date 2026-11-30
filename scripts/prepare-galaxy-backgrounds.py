"""Rebuild the five daily-sky additions from ESO originals; requires Pillow.

Run from the repository root: python scripts/prepare-galaxy-backgrounds.py
Originals and the review sheet stay in .artifacts/daily-sky (not shipped).
"""
from pathlib import Path
import hashlib
import json
import urllib.request
from PIL import Image, ImageDraw, ImageEnhance, ImageOps

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / ".artifacts/daily-sky"
OUTPUT = ROOT / "frontend/features/task-header/galaxy/assets"
# Trusted, individually reviewed ESO JPEG dimensions are at most 149 million pixels.
Image.MAX_IMAGE_PIXELS = 160_000_000
SOURCES = [
    ("carina", "eso1828a", (.50, .48), (.49, .50), .65, 1.18, .30),
    ("m78", "eso1105a", (.50, .57), (.54, .50), .75, 1.18, .49),
    ("orion", "eso1103a", (.50, .58), (.54, .50), .62, 1.30, .35),
    ("ophiuchus", "eso1234c", (.50, .51), (.50, .50), .68, 1.12, .51),
    ("gum15", "eso1420a", (.50, .48), (.49, .50), .64, 1.22, .43),
]


def grade(image, saturation, gamma, brightness):
    image = ImageEnhance.Color(image).enhance(saturation)
    channels = []
    for channel, floor, tint in zip(image.split(), (3, 8, 13), (.91, .98, 1.08)):
        channels.append(channel.point([min(255, round(floor + 255 * (value / 255) ** gamma * brightness * tint)) for value in range(256)]))
    return Image.merge("RGB", channels)


def main():
    CACHE.mkdir(parents=True, exist_ok=True)
    sheet = Image.new("RGB", (1200, 3 * 255), "#071018")
    draw = ImageDraw.Draw(sheet)
    records = []
    for index, (name, source, landscape, portrait, saturation, gamma, brightness) in enumerate(SOURCES):
        original = CACHE / f"{source}.jpg"
        url = f"https://cdn.eso.org/images/large/{source}.jpg"
        if not original.exists():
            temporary = original.with_suffix(".part")
            with urllib.request.urlopen(url, timeout=60) as response, temporary.open("wb") as target:
                while block := response.read(1024 * 1024):
                    target.write(block)
            temporary.replace(original)
        with Image.open(original) as opened:
            image = ImageOps.exif_transpose(opened).convert("RGB")
        assert image.width >= 5600 and image.height >= 2560, "Never upscale a source."
        files = []
        for suffix, size, center in [
            ("2560", (2560, 960), landscape),
            ("4096", (4096, 1536), landscape),
            ("5600", (5600, 2100), landscape),
            ("portrait-720", (720, 1280), portrait),
            ("portrait-1440", (1440, 2560), portrait),
        ]:
            frame = ImageOps.fit(image, size, Image.Resampling.LANCZOS, centering=center)
            frame = grade(frame, saturation, gamma, brightness)
            file = OUTPUT / f"galaxy-background-{name}-{suffix}.webp"
            frame.save(file, quality=88, method=6)
            files.append({"name": file.name, "size": size, "bytes": file.stat().st_size})
            if suffix == "2560":
                frame.thumbnail((590, 221))
                x, y = index % 2 * 600, index // 2 * 255
                sheet.paste(frame, (x, y + 25))
                draw.text((x + 12, y + 6), f"{name} / {source}", fill="#d3dfe4")
        with original.open("rb") as raw:
            checksum = hashlib.file_digest(raw, "sha256").hexdigest()
        records.append({"id": name, "url": url, "sourceSize": image.size, "sha256": checksum, "files": files})
        print(name, sum(file["bytes"] for file in files), flush=True)
    sheet.save(CACHE / "backgrounds.jpg", quality=95)
    (CACHE / "asset-metrics.json").write_text(json.dumps(records, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
