"""Write reMarkable ``.lines`` files of version 3 and 5 for tests.

Pages last edited before firmware 3.0 are stored in these formats (version 6
came with firmware 3.0). The layout is documented in ``app/core/rm_v5.py``.
"""

import struct

PEN = 2  # ballpoint
FINELINER = 4
HIGHLIGHTER = 5
ERASER = 6
ERASE_AREA = 8
HIGHLIGHTER_V2 = 18

BLACK, GREY, WHITE, YELLOW, GREEN, PINK, BLUE, RED = range(8)


def header(version: int) -> bytes:
    return f"reMarkable .lines file, version={version}".encode().ljust(43, b" ")


def stroke(brush=FINELINER, color=BLACK, points=None, base_size=2.0, width=2.5):
    """A stroke as (brush, color, base_size, points); points are 6-tuples."""
    if points is None:
        points = [(100.0 + 10 * i, 200.0 + 5 * i, 0.1, 0.0, width, 0.5) for i in range(5)]
    return (brush, color, base_size, points)


def write_lines(layers, version: int = 5) -> bytes:
    """Serialise ``layers`` (a list of lists of strokes) as a version 3 or 5 file."""
    out = [header(version), struct.pack("<i", len(layers))]
    for layer in layers:
        out.append(struct.pack("<i", len(layer)))
        for brush, color, base_size, points in layer:
            out.append(struct.pack("<iiif", brush, color, 0, base_size))
            if version >= 5:
                out.append(struct.pack("<f", 0.0))
            out.append(struct.pack("<i", len(points)))
            for point in points:
                out.append(struct.pack("<6f", *point))
    return b"".join(out)
