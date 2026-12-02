"""Generate the original airless terrestrial texture and its cached rotation atlas.

Requires Pillow and NumPy. No downloaded imagery or runtime procedural generation.
Run: python scripts/prepare-barren-planet.py
"""
from pathlib import Path
import math

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ASSETS = ROOT / "frontend/features/task-header/galaxy/assets"
PREVIEW = ROOT / ".artifacts/overtime-galaxy"


def smooth(low, high, values):
    t = np.clip((values - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def noise(x, y, z):
    ix, iy, iz = np.floor(x), np.floor(y), np.floor(z)
    sx, sy, sz = [smooth(0, 1, v) for v in (x - ix, y - iy, z - iz)]
    result = np.zeros_like(x)
    for dx in range(2):
        for dy in range(2):
            for dz in range(2):
                value = np.sin((ix + dx) * 127.1 + (iy + dy) * 311.7 + (iz + dz) * 74.7 + 19.38) * 43758.5453
                result += (value - np.floor(value)) * (sx if dx else 1 - sx) * (sy if dy else 1 - sy) * (sz if dz else 1 - sz)
    return result * 2 - 1


def terrain_map():
    width, height = 1024, 512
    lon, lat = np.meshgrid(np.arange(width) / width * math.tau, (np.arange(height) + .5) / height * math.pi - math.pi / 2)
    x, y, z = np.cos(lat) * np.sin(lon), np.sin(lat), np.cos(lat) * np.cos(lon)
    warp = noise(x * 2 + 4, y * 2, z * 2) * .24
    landform = np.zeros_like(x)
    for octave in range(7):
        frequency = 2.6 * 2 ** octave
        landform += noise((x + warp) * frequency, (y + warp * .5) * frequency, z * frequency) * .5 ** octave
    land = smooth(-.10, .08, landform)
    basin, rock = np.array([68, 62, 55]), np.array([151, 137, 115])
    color = basin + (rock - basin) * land[..., None]
    grain = noise(x * 190, y * 190, z * 190)
    relief = landform * 19 + noise(x * 35, y * 35, z * 35) * 7 + grain * 5
    # Dry basin shelves and eroded pale sediment; never blue water or green land.
    shelf = np.exp(-((landform + .09) / .037) ** 2) * 14
    relief += shelf
    fault = np.abs(x * .62 + z * .51 - y * .35 + noise(x * 4, y * 4, z * 4) * .10 - .14)
    relief -= np.exp(-(fault / .009) ** 2) * 26 * (.3 + .7 * land)
    relief += np.exp(-((fault - .016) / .006) ** 2) * 6
    rng = np.random.default_rng(19861202)
    for _ in range(32):
        center = rng.normal(size=3); center /= np.linalg.norm(center)
        radius = rng.uniform(.025, .115)
        distance = np.sqrt(np.maximum(0, 2 - 2 * (x * center[0] + y * center[1] + z * center[2]))) / radius
        floor = 1 - smooth(.45, .91, distance)
        rim = np.exp(-((distance - 1) / .11) ** 2)
        relief -= floor * rng.uniform(6, 16)
        relief += rim * 10 + np.exp(-((distance - 1.13) / .05) ** 2) * 3
    color += relief[..., None]
    return np.clip(color, 0, 255).astype(np.uint8)


def sphere(texture, angle, size, lit=False):
    sampling = size * 2
    axis = (np.arange(sampling) + .5 - sampling / 2) / (sampling * .46)
    x, y = np.meshgrid(axis, axis)
    square = x * x + y * y
    z = np.sqrt(np.maximum(0, 1 - square))
    longitude = (np.arctan2(x, z) + angle) % math.tau
    latitude = np.arcsin(np.clip(y, -1, 1))
    u = longitude / math.tau * texture.shape[1]
    v = np.clip((latitude / math.pi + .5) * texture.shape[0] - .5, 0, texture.shape[0] - 1)
    u0, v0 = u.astype(int), v.astype(int)
    a, b = (u - u0)[..., None], (v - v0)[..., None]
    u1, v1 = (u0 + 1) % texture.shape[1], np.minimum(v0 + 1, texture.shape[0] - 1)
    color = (texture[v0, u0] * (1 - a) + texture[v0, u1] * a) * (1 - b) + (texture[v1, u0] * (1 - a) + texture[v1, u1] * a) * b
    light = .57 + .43 * z ** .55
    if lit:
        daylight = np.clip(-x * .59 - y * .33 + z * .74, 0, 1)
        light *= .06 + .94 * daylight ** .65
    rgba = np.zeros((sampling, sampling, 4), dtype=np.uint8)
    rgba[..., :3] = np.clip(color * light[..., None], 0, 255)
    rgba[..., 3] = (square <= 1) * 255
    return Image.fromarray(rgba).resize((size, size), Image.Resampling.LANCZOS)


def main():
    PREVIEW.mkdir(parents=True, exist_ok=True)
    texture = terrain_map()
    atlas = Image.new("RGBA", (8 * 128, 7 * 128))
    for frame in range(56):
        atlas.paste(sphere(texture, frame / 56 * math.tau, 128), (frame % 8 * 128, frame // 8 * 128))
    target = ASSETS / "barren-atlas.webp"
    atlas.save(target, quality=88, method=6, exact=True)
    sphere(texture, 0, 720, lit=True).save(PREVIEW / "barren-planet.png")
    sheet = Image.new("RGB", (1200, 420), (10, 13, 16))
    for index, angle in enumerate([0, math.tau / 3, math.tau * 2 / 3]):
        frame = sphere(texture, angle, 400, lit=True)
        sheet.paste(frame, (index * 400, 10), frame)
    sheet.save(PREVIEW / "barren-planet-views.png")
    print(f"Created {target.name}: {target.stat().st_size:,} bytes; 56 rotation frames")


if __name__ == "__main__":
    main()
