"""生成 PWA 图标（icons/）。运行一次，产物提交进仓库。

用法：python3 tools/make_icons.py
依赖：Pillow（pip install Pillow）
"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent.parent / "icons"
OUT.mkdir(exist_ok=True)

BG = (15, 23, 42)       # #0f172a
BAR = (37, 99, 235)     # #2563eb
BAR2 = (96, 148, 245)


def make(size: int, name: str) -> None:
    img = Image.new("RGB", (size, size), BG)
    d = ImageDraw.Draw(img)
    # 简洁的柱状图形象：三根上升的圆角柱
    unit = size / 12
    bars = [(3.0, 4.5), (5.5, 6.5), (8.0, 8.5)]
    for i, (x, h) in enumerate(bars):
        color = BAR if i % 2 == 0 else BAR2
        x0, y1 = x * unit, size - 2 * unit
        y0 = y1 - h * unit
        d.rounded_rectangle([x0, y0, x0 + 1.6 * unit, y1], radius=int(0.4 * unit), fill=color)
    img.save(OUT / name)
    print(f"wrote {name} ({size}x{size})")


make(192, "icon-192.png")
make(512, "icon-512.png")
make(180, "apple-touch-icon.png")
