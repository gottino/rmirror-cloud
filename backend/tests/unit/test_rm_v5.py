"""Pages last edited before firmware 3.0: ``.lines`` files of version 3 and 5.

rmscene/rmc read only version 6. Before the version 5 reader, such a page
looked empty: ``has_content`` swallowed rmscene's "Wrong header" and the upload
answered success without a page record, so the page stayed "Not synced yet".
"""

import re
import shutil
import struct
import time
from pathlib import Path

import pytest

from app.core import rm_v5
from app.core.rm_converter import RMConverter
from app.core.rm_v5 import RMFormatError
from tests.rm_lines_writer import (
    BLACK,
    BLUE,
    ERASE_AREA,
    ERASER,
    HIGHLIGHTER,
    HIGHLIGHTER_V2,
    PEN,
    PINK,
    RED,
    YELLOW,
    header,
    stroke,
    write_lines,
)

FIXTURES = Path(__file__).parent.parent / "fixtures"


@pytest.fixture
def rm_path(tmp_path):
    def _write(data: bytes) -> Path:
        path = tmp_path / "page.rm"
        path.write_bytes(data)
        return path

    return _write


def _polylines(svg: str) -> list[str]:
    return re.findall(r"<polyline [^>]*/>", svg)


# ---------------------------------------------------------------------------
# Reader
# ---------------------------------------------------------------------------


def test_detects_version_from_header():
    assert rm_v5.detect_version(header(3) + b"\0" * 8) == 3
    assert rm_v5.detect_version(header(5) + b"\0" * 8) == 5
    assert rm_v5.detect_version((FIXTURES / "page_3.rm").read_bytes()) == 6
    assert rm_v5.detect_version(b"\0\1\2\3INVALID\n") is None
    assert rm_v5.detect_version(b"") is None


@pytest.mark.parametrize("version", [3, 5])
def test_reads_strokes_and_points(version):
    pts = [(1.0, 2.0, 0.1, 0.2, 3.0, 0.5), (4.0, 5.0, 0.1, 0.2, 5.0, 0.6)]
    data = write_lines([[stroke(PEN, BLUE, pts, base_size=1.875)]], version=version)

    page = rm_v5.parse(data)

    assert page.version == version
    assert len(page.layers) == 1 and len(page.layers[0]) == 1
    line = page.layers[0][0]
    assert (line.brush, line.color) == (PEN, BLUE)
    assert line.base_size == pytest.approx(1.875)
    assert [(p.x, p.y, p.width) for p in line.points] == [(1.0, 2.0, 3.0), (4.0, 5.0, 5.0)]


def test_reads_multiple_layers():
    data = write_lines([[stroke(), stroke()], [], [stroke(color=RED)]])
    page = rm_v5.parse(data)
    assert [len(layer) for layer in page.layers] == [2, 0, 1]
    assert page.stroke_count == 3


def test_blank_page_parses_to_no_strokes():
    page = rm_v5.parse(write_lines([[]]))
    assert page.stroke_count == 0 and not page.has_drawable_strokes()


@pytest.mark.parametrize("cut", [43, 47, 60, 80, -1, -10])
def test_truncated_file_raises_format_error(cut):
    data = write_lines([[stroke(), stroke()]])
    with pytest.raises(RMFormatError):
        rm_v5.parse(data[:cut])


def test_wrong_header_raises_format_error():
    with pytest.raises(RMFormatError):
        rm_v5.parse(b"\0\1\2\3INVALID\n")
    with pytest.raises(RMFormatError):
        rm_v5.parse((FIXTURES / "page_3.rm").read_bytes())  # version 6 is not ours


@pytest.mark.parametrize(
    "counts",
    [
        (2**31 - 1,),  # layer count
        (1, 2**31 - 1),  # line count
        (-1,),
        (1, -5),
    ],
)
def test_huge_or_negative_counts_fail_fast(counts):
    data = header(5) + b"".join(struct.pack("<i", c) for c in counts) + b"\0" * 64
    start = time.monotonic()
    with pytest.raises(RMFormatError):
        rm_v5.parse(data)
    assert time.monotonic() - start < 1


def test_huge_point_count_fails_fast():
    data = header(5) + struct.pack("<ii", 1, 1) + struct.pack("<iiiffi", 4, 0, 0, 2.0, 0.0, 2**31 - 1)
    with pytest.raises(RMFormatError, match="point"):
        rm_v5.parse(data + b"\0" * 48)


# ---------------------------------------------------------------------------
# Renderer
# ---------------------------------------------------------------------------


def test_svg_has_the_page_size_and_one_polyline_per_stroke():
    svg = rm_v5.to_svg(rm_v5.parse(write_lines([[stroke(), stroke(color=RED)]])))
    assert svg.startswith("<?xml") and "<svg" in svg
    assert 'viewBox="0 0 1404 1872"' in svg
    lines = _polylines(svg)
    assert len(lines) == 2
    assert "rgb(0, 0, 0)" in lines[0] and "rgb(179, 62, 57)" in lines[1]
    assert 'stroke-linecap="round"' in lines[0] and 'stroke-linejoin="round"' in lines[0]
    assert 'points="100.00,200.00 110.00,205.00' in lines[0]


def test_stroke_width_follows_the_point_widths():
    pts = [(0.0, 0.0, 0, 0, 2.0, 0.5), (10.0, 10.0, 0, 0, 4.0, 0.5)]
    svg = rm_v5.to_svg(rm_v5.parse(write_lines([[stroke(points=pts)]])))
    assert 'stroke-width="3.00"' in _polylines(svg)[0]


def test_erasers_are_not_drawn():
    data = write_lines([[stroke(ERASER), stroke(ERASE_AREA)]])
    page = rm_v5.parse(data)
    assert page.stroke_count == 2
    assert not page.has_drawable_strokes()
    assert _polylines(rm_v5.to_svg(page)) == []


def test_highlighter_is_wide_and_translucent():
    data = write_lines([[stroke(HIGHLIGHTER, YELLOW, width=2.0), stroke(HIGHLIGHTER_V2, PINK)]])
    lines = _polylines(rm_v5.to_svg(rm_v5.parse(data)))
    assert len(lines) == 2
    for line in lines:
        width = float(re.search(r'stroke-width="([\d.]+)"', line).group(1))
        opacity = float(re.search(r'stroke-opacity="([\d.]+)"', line).group(1))
        assert width >= 15 and opacity < 0.5
    assert "rgb(251, 247, 25)" in lines[0] and "rgb(255, 192, 203)" in lines[1]


def test_black_highlighter_of_old_firmware_is_drawn_yellow():
    lines = _polylines(rm_v5.to_svg(rm_v5.parse(write_lines([[stroke(HIGHLIGHTER, BLACK)]]))))
    assert "rgb(251, 247, 25)" in lines[0]


def test_unknown_colour_falls_back_to_black():
    lines = _polylines(rm_v5.to_svg(rm_v5.parse(write_lines([[stroke(color=42)]]))))
    assert "rgb(0, 0, 0)" in lines[0]


def test_strokes_without_points_and_non_finite_points_are_skipped():
    nan = float("nan")
    pts = [(nan, 1.0, 0, 0, 2.0, 0.5), (5.0, 6.0, 0, 0, 2.0, 0.5)]
    page = rm_v5.parse(write_lines([[stroke(points=[]), stroke(points=pts)]]))
    svg = rm_v5.to_svg(page)
    lines = _polylines(svg)
    assert len(lines) == 1 and "nan" not in svg.lower()


def test_single_point_stroke_is_drawn_as_a_dot():
    lines = _polylines(rm_v5.to_svg(rm_v5.parse(write_lines([[stroke(points=[(7.0, 8.0, 0, 0, 2.0, 0.5)])]]))))
    assert len(lines) == 1 and 'points="7.00,8.00 7.00,8.00"' in lines[0]


# ---------------------------------------------------------------------------
# RMConverter
# ---------------------------------------------------------------------------


@pytest.mark.parametrize("version", [3, 5])
def test_converter_has_content_for_a_pen_stroke(rm_path, version):
    assert RMConverter().has_content(rm_path(write_lines([[stroke()]], version=version)))


@pytest.mark.parametrize(
    "layers",
    [[[]], [], [[stroke(ERASER)]], [[stroke(points=[])]], [[], [stroke(ERASE_AREA)]]],
    ids=["blank", "no-layers", "eraser-only", "no-points", "erase-area"],
)
def test_converter_has_no_content_for_blank_v5_pages(rm_path, layers):
    assert RMConverter().has_content(rm_path(write_lines(layers))) is False


def test_converter_has_content_on_a_later_layer(rm_path):
    assert RMConverter().has_content(rm_path(write_lines([[], [stroke(HIGHLIGHTER, YELLOW)]])))


def test_converter_raises_for_unreadable_files(rm_path):
    with pytest.raises(RMFormatError):
        RMConverter().has_content(FIXTURES / "corrupted_page.rm")
    with pytest.raises(RMFormatError):
        RMConverter().has_content(rm_path(write_lines([[stroke()]])[:60]))
    with pytest.raises(RMFormatError):
        RMConverter().has_content(rm_path(header(4) + b"\0" * 16))  # unknown version


def test_converter_treats_a_zero_byte_file_as_empty():
    assert RMConverter().has_content(FIXTURES / "empty_page.rm") is False


def test_converter_v6_path_is_unchanged():
    converter = RMConverter()
    assert converter.has_content(FIXTURES / "page_3.rm") is True
    assert converter.rm_to_svg(FIXTURES / "page_3.rm").count("<polyline") > 10


def test_converter_renders_v5_svg(rm_path):
    svg = RMConverter().rm_to_svg(rm_path(write_lines([[stroke(), stroke(color=BLUE)]])))
    assert len(_polylines(svg)) == 2 and "rgb(78, 105, 201)" in svg


@pytest.mark.skipif(shutil.which("rsvg-convert") is None, reason="rsvg-convert not installed")
def test_converter_renders_v5_pdf(rm_path):
    pdf = RMConverter().rm_to_pdf_bytes(rm_path(write_lines([[stroke()]], version=3)))
    assert pdf.startswith(b"%PDF")
