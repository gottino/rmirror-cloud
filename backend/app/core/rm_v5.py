"""Read and render reMarkable ``.lines`` files of version 3 and 5.

Pages last edited before firmware 3.0 are stored in these formats; rmscene and
rmc (used for version 6, see ``rm_converter.py``) only read version 6.

Layout (little-endian)::

    43-byte header  "reMarkable .lines file, version=5" padded with spaces
    int32 layer_count
    per layer:  int32 line_count
    per line:   int32 brush_type, int32 color, int32 unused, float32 base_size,
                float32 unknown (version 5 only), int32 point_count
    per point:  float32 x, y, speed, direction, width, pressure

Coordinates are page pixels (1404 x 1872). Counts are checked against the
bytes left in the file, so a corrupt count raises ``RMFormatError`` at once
instead of looping or allocating without bound.
"""

import math
import struct
from dataclasses import dataclass, field

HEADER_SIZE = 43
HEADER_PREFIX = b"reMarkable .lines file, version="
SUPPORTED_VERSIONS = (3, 5)

PAGE_WIDTH = 1404
PAGE_HEIGHT = 1872
# Same output size as rmc's SVGs (72 / 226 dpi), so v5 and v6 pages of one
# notebook get the same PDF page size.
_SCALE = 72 / 226

_POINT = struct.Struct("<6f")

# Brushes
ERASER = 6
ERASE_AREA = 8
HIGHLIGHTERS = frozenset({5, 18})
NOT_DRAWN = frozenset({ERASER, ERASE_AREA})

# Colour ids -> RGB, the values of rmc's RM_PALETTE (see rm_color_patch.py)
PALETTE: dict[int, tuple[int, int, int]] = {
    0: (0, 0, 0),  # black
    1: (144, 144, 144),  # grey
    2: (255, 255, 255),  # white
    3: (251, 247, 25),  # yellow
    4: (0, 255, 0),  # green
    5: (255, 192, 203),  # pink
    6: (78, 105, 201),  # blue
    7: (179, 62, 57),  # red
    8: (125, 125, 125),  # grey overlap
    9: (173, 216, 230),  # light blue highlighter
}
_YELLOW = PALETTE[3]

HIGHLIGHTER_MIN_WIDTH = 15.0
HIGHLIGHTER_OPACITY = 0.35
MIN_WIDTH = 0.8
MAX_WIDTH = 60.0


class RMFormatError(ValueError):
    """The file is not a readable reMarkable .lines file."""


@dataclass
class Point:
    x: float
    y: float
    speed: float
    direction: float
    width: float
    pressure: float


@dataclass
class Stroke:
    brush: int
    color: int
    base_size: float
    points: list[Point] = field(default_factory=list)

    @property
    def drawable(self) -> bool:
        return self.brush not in NOT_DRAWN and any(_finite(p) for p in self.points)


@dataclass
class LinesPage:
    version: int
    layers: list[list[Stroke]]

    @property
    def stroke_count(self) -> int:
        return sum(len(layer) for layer in self.layers)

    def has_drawable_strokes(self) -> bool:
        return any(s.drawable for layer in self.layers for s in layer)


def detect_version(data: bytes) -> int | None:
    """The version number in a .lines header, or None if there is no such header."""
    if len(data) < HEADER_SIZE or not data.startswith(HEADER_PREFIX):
        return None
    rest = data[len(HEADER_PREFIX) : HEADER_SIZE].strip(b" \0")
    return int(rest) if rest.isdigit() else None


class _Reader:
    def __init__(self, data: bytes, offset: int):
        self.data = memoryview(data)
        self.pos = offset

    @property
    def left(self) -> int:
        return len(self.data) - self.pos

    def take(self, fmt: struct.Struct | str, what: str):
        s = fmt if isinstance(fmt, struct.Struct) else struct.Struct(fmt)
        if self.left < s.size:
            raise RMFormatError(f"file truncated while reading {what} at byte {self.pos}")
        values = s.unpack_from(self.data, self.pos)
        self.pos += s.size
        return values

    def count(self, what: str, item_size: int) -> int:
        (n,) = self.take("<i", f"{what} count")
        if n < 0 or n * item_size > self.left:
            raise RMFormatError(
                f"invalid {what} count {n} at byte {self.pos - 4} ({self.left} bytes left)"
            )
        return n


def parse(data: bytes) -> LinesPage:
    """Parse a version 3 or 5 file. Raises ``RMFormatError`` if it cannot be read."""
    version = detect_version(data)
    if version is None:
        raise RMFormatError("not a reMarkable .lines file (unknown header)")
    if version not in SUPPORTED_VERSIONS:
        raise RMFormatError(f"unsupported .lines version {version} for this reader")

    line_header = struct.Struct("<iiiff" if version == 5 else "<iiif")
    min_line = line_header.size + 4  # header + point count
    r = _Reader(data, HEADER_SIZE)

    layers: list[list[Stroke]] = []
    for _ in range(r.count("layer", 4)):
        strokes: list[Stroke] = []
        for _ in range(r.count("line", min_line)):
            fields = r.take(line_header, "line header")
            brush, color, _unused, base_size = fields[:4]
            n_points = r.count("point", _POINT.size)
            end = r.pos + n_points * _POINT.size
            points = [Point(*p) for p in _POINT.iter_unpack(r.data[r.pos : end])]
            r.pos = end
            strokes.append(Stroke(brush, color, base_size, points))
        layers.append(strokes)
    return LinesPage(version, layers)


def _colour(stroke: Stroke) -> tuple[int, int, int]:
    if stroke.brush in HIGHLIGHTERS and stroke.color in (0, 1, 2):
        # Firmware before 2.11 had no highlighter colours (stored as black):
        # the tablet showed them yellow-grey.
        return _YELLOW
    return PALETTE.get(stroke.color, PALETTE[0])


def _finite(p: Point) -> bool:
    return math.isfinite(p.x) and math.isfinite(p.y)


def _polyline(stroke: Stroke) -> str | None:
    points = [p for p in stroke.points if _finite(p)]
    if stroke.brush in NOT_DRAWN or not points:
        return None
    widths = [p.width for p in points if math.isfinite(p.width) and p.width > 0]
    width = sum(widths) / len(widths) if widths else stroke.base_size
    if not math.isfinite(width):
        width = 2.0
    opacity = 1.0
    if stroke.brush in HIGHLIGHTERS:
        width = max(width, HIGHLIGHTER_MIN_WIDTH)
        opacity = HIGHLIGHTER_OPACITY
    width = min(max(width, MIN_WIDTH), MAX_WIDTH)
    if len(points) == 1:
        points = points * 2  # a dot: zero-length line with round caps
    coords = " ".join(f"{p.x:.2f},{p.y:.2f}" for p in points)
    r, g, b = _colour(stroke)
    return (
        f'<polyline fill="none" stroke="rgb({r}, {g}, {b})" stroke-width="{width:.2f}" '
        f'stroke-opacity="{opacity:.2f}" stroke-linecap="round" stroke-linejoin="round" '
        f'points="{coords}"/>'
    )


def to_svg(page: LinesPage) -> str:
    """Render the page as SVG (layers in order, erasers left out)."""
    parts = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{PAGE_WIDTH * _SCALE:.3f}" '
        f'height="{PAGE_HEIGHT * _SCALE:.3f}" viewBox="0 0 {PAGE_WIDTH} {PAGE_HEIGHT}">',
        f'<rect width="{PAGE_WIDTH}" height="{PAGE_HEIGHT}" fill="white"/>',
    ]
    for i, layer in enumerate(page.layers):
        parts.append(f'<g id="layer{i + 1}">')
        parts.extend(line for s in layer if (line := _polyline(s)))
        parts.append("</g>")
    parts.append("</svg>")
    return "\n".join(parts)
