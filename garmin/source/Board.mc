import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;

//! Colors that every watch can show, also those with only 64.
module Colors {
    const OUTSIDE = 0x000000;
    const TRACK = 0x555555;
    const GRID = 0x000000;
    const WALL = 0xFFFFFF;
    const LINE = 0xFFFF00;
    //! In the order of the kinds: oil, gravel, turbo.
    const ZONES = [0x000055, 0xAA5500, 0x005555];
    //! In the order of the colors on the server: blue, red, green, orange, purple, teal, pink, gray.
    const CARS = [0x55AAFF, 0xFF5555, 0x55FF55, 0xFFAA00, 0xAA55FF, 0x00FFFF, 0xFF55FF, 0xFFFFFF];
}

//! Draws the track with the cars on it. Squares of the paper become `cell` pixels wide.
class Board {
    private var _cell = 10.0;
    private var _left = 0.0;
    private var _top = 0.0;

    //! Fits this part of the paper into the middle of the screen. `most` is the largest size of a square.
    function show(dc, x1, y1, x2, y2, most) {
        var width = dc.getWidth();
        var height = dc.getHeight();
        // The corners of a round screen are missing, and there is text above and below.
        var cell = smaller(width * 0.76 / larger(x2 - x1, 1), height * 0.54 / larger(y2 - y1, 1));
        _cell = smaller(cell, most);
        _left = width / 2.0 - (x1 + x2) / 2.0 * _cell;
        _top = height / 2.0 - (y1 + y2) / 2.0 * _cell;
    }

    function toX(x) {
        return Math.round(_left + x * _cell).toNumber();
    }

    function toY(y) {
        return Math.round(_top + y * _cell).toNumber();
    }

    function cell() {
        return _cell;
    }

    function drawTrack(dc, track) {
        var width = dc.getWidth();
        var height = dc.getHeight();
        dc.setColor(Colors.TRACK, Colors.TRACK);
        dc.clear();
        for (var i = 0; i < track.zones.size(); i++) {
            drawZone(dc, track.zones[i]);
        }
        var first = larger(Math.floor(-_top / _cell).toNumber(), 0);
        var last = smaller(Math.ceil((height - _top) / _cell).toNumber(), track.height);
        if (_cell >= 7) {
            drawGrid(dc, track, first, last);
        }
        // Zones can reach over the walls, so everything outside comes on top of them.
        dc.setColor(Colors.OUTSIDE, Colors.OUTSIDE);
        dc.fillRectangle(0, 0, width, larger(toY(first), 0));
        dc.fillRectangle(0, toY(last), width, larger(height - toY(last), 0));
        var top = toY(first);
        for (var row = first; row < last; row++) {
            var bottom = toY(row + 1);
            drawOutside(dc, track.strip(row), top, bottom, width);
            top = bottom;
        }
        drawWall(dc, track.outer);
        drawWall(dc, track.inner);
        var line = track.line;
        dc.setColor(Colors.LINE, Graphics.COLOR_TRANSPARENT);
        dc.drawLine(toX(line[0]), toY(line[1]), toX(line[2]), toY(line[3]));
        dc.setPenWidth(1);
    }

    private function drawGrid(dc, track, first, last) {
        dc.setColor(Colors.GRID, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(1);
        for (var y = first; y <= last; y++) {
            dc.drawLine(0, toY(y), dc.getWidth(), toY(y));
        }
        var from = larger(Math.floor(-_left / _cell).toNumber(), 0);
        var to = smaller(Math.ceil((dc.getWidth() - _left) / _cell).toNumber(), track.width);
        for (var x = from; x <= to; x++) {
            dc.drawLine(toX(x), 0, toX(x), dc.getHeight());
        }
    }

    //! Everything in a strip that is not track: before the first wall, between the second and the third, and so on.
    private function drawOutside(dc, walls, top, bottom, width) {
        // Hundreds of walls come through here when the whole track is shown, so this does without toX.
        var left = _left + 0.5;
        var cell = _cell;
        var topBefore = 0;
        var bottomBefore = 0;
        for (var i = 0; i < walls.size(); i += 4) {
            var topLeft = topBefore;
            var bottomLeft = bottomBefore;
            var topRight = left + walls[i] * cell;
            var bottomRight = left + walls[i + 1] * cell;
            topBefore = left + walls[i + 2] * cell;
            bottomBefore = left + walls[i + 3] * cell;
            if ((topRight > 0 || bottomRight > 0) && (topLeft < width || bottomLeft < width)) {
                dc.fillPolygon([[topLeft, top], [topRight, top], [bottomRight, bottom], [bottomLeft, bottom]]);
            }
        }
        if (topBefore < width || bottomBefore < width) {
            dc.fillPolygon([[topBefore, top], [width, top], [width, bottom], [bottomBefore, bottom]]);
        }
    }

    private function drawWall(dc, wall) {
        dc.setColor(Colors.WALL, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(_cell >= 7 ? 3 : 2);
        var count = wall.size();
        var x = toX(wall[count - 2]);
        var y = toY(wall[count - 1]);
        for (var i = 0; i < count; i += 2) {
            var nextX = toX(wall[i]);
            var nextY = toY(wall[i + 1]);
            drawLine(dc, x, y, nextX, nextY);
            x = nextX;
            y = nextY;
        }
    }

    //! Leaves out what is not on the screen.
    private function drawLine(dc, a, b, c, d) {
        var width = dc.getWidth();
        var height = dc.getHeight();
        if ((a < 0 && c < 0) || (b < 0 && d < 0) || (a > width && c > width) || (b > height && d > height)) {
            return;
        }
        dc.drawLine(a, b, c, d);
    }

    //! A zone has its kind, the way it pushes and then its corners.
    private function drawZone(dc, zone) {
        var points = [];
        var x = 0;
        var y = 0;
        for (var i = 3; i < zone.size(); i += 2) {
            points.add([toX(zone[i]), toY(zone[i + 1])]);
            x += zone[i];
            y += zone[i + 1];
        }
        dc.setColor(Colors.ZONES[zone[0]], Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon(points);
        if (zone[0] == 2 && _cell >= 7) {
            drawPush(dc, toX(x.toFloat() / points.size()), toY(y.toFloat() / points.size()), zone[1], zone[2]);
        }
    }

    private function drawPush(dc, x, y, pushX, pushY) {
        var size = _cell * 0.8;
        // Both ways along the arrow are as long, also across the squares.
        if (pushX != 0 && pushY != 0) {
            size = size * 0.7;
        }
        dc.setColor(0x00FFAA, Graphics.COLOR_TRANSPARENT);
        dc.fillPolygon([
            [x + pushX * size, y + pushY * size],
            [x - pushX * size - pushY * size * 0.8, y - pushY * size + pushX * size * 0.8],
            [x - pushX * size + pushY * size * 0.8, y - pushY * size - pushX * size * 0.8]
        ]);
    }

    function drawCar(dc, car, isUp, isThere) {
        var trail = car["trail"];
        var end = trail.size() - 2;
        var size = larger(_cell * 0.36, 4);
        dc.setColor(Colors.CARS[car["color"]], Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(_cell >= 7 ? 3 : 2);
        for (var i = 0; i < end; i += 2) {
            drawLine(dc, toX(trail[i]), toY(trail[i + 1]), toX(trail[i + 2]), toY(trail[i + 3]));
            if (_cell >= 7) {
                dc.fillCircle(toX(trail[i]), toY(trail[i + 1]), 3);
            }
        }
        var x = toX(trail[end]);
        var y = toY(trail[end + 1]);
        if (isThere) {
            dc.fillCircle(x, y, size);
        }
        dc.setPenWidth(1);
        if (car["you"] && isThere) {
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
            dc.fillCircle(x, y, larger(size * 0.4, 2));
        }
        if (isUp) {
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawCircle(x, y, size + 2);
        }
    }

    //! A point the player can pick. A cross stands for a crash.
    function drawOption(dc, option, isPicked, fromX, fromY) {
        var x = toX(option[0]);
        var y = toY(option[1]);
        var size = larger(_cell * 0.24, 3);
        var color = option[4] == 0 ? 0x55FF55 : (option[4] == 1 ? 0xFF0000 : 0xAAAAAA);
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        if (isPicked) {
            dc.setPenWidth(3);
            dc.drawLine(toX(fromX), toY(fromY), x, y);
            dc.fillCircle(x, y, size + 3);
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.setPenWidth(2);
            dc.drawCircle(x, y, size + 4);
        }
        if (option[4] == 0) {
            dc.fillCircle(x, y, size);
        } else {
            dc.setPenWidth(3);
            dc.drawLine(x - size, y - size, x + size, y + size);
            dc.drawLine(x - size, y + size, x + size, y - size);
        }
        dc.setPenWidth(1);
    }
}

function larger(a, b) {
    return a > b ? a : b;
}

function smaller(a, b) {
    return a < b ? a : b;
}
