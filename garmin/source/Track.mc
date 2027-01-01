import Toybox.Graphics;
import Toybox.Lang;

//! A track, made ready for drawing.
//!
//! All corners are on whole squares. So between two neighbouring lines of the paper every wall is one straight piece,
//! and the track is exactly a row of shapes with four corners. That allows walls of any length, while a watch
//! can only fill shapes with up to 64 corners.
class Track {
    var name;
    var width;
    var height;
    var outer;
    var inner;
    var line;
    var zones;
    //! Whether it can be drawn. Call `finish` when it cannot.
    var isReady = false;
    //! For each strip between two lines: where walls cross its top and its bottom, from left to right.
    private var _strips;

    function initialize(data as Dictionary) {
        name = data["name"];
        width = data["w"];
        height = data["h"];
        outer = data["outer"];
        inner = data["inner"];
        line = data["line"];
        zones = data["zones"];
        _strips = new [height];
        for (var i = 0; i < height; i++) {
            _strips[i] = [];
        }
        cut(outer);
    }

    //! The second half of the work, which has to wait for the next time the app is called. Half of it is as much as
    //! a watch puts up with in one go when the track is long.
    function finish() {
        cut(inner);
        isReady = true;
    }

    //! Pairs of numbers: where a wall is at the top of the strip, and at its bottom.
    function strip(y) {
        return y < 0 || y >= height ? [] : _strips[y];
    }

    private function cut(wall) {
        var count = wall.size();
        for (var i = 0; i < count; i += 2) {
            var x1 = wall[i];
            var y1 = wall[i + 1];
            var x2 = wall[(i + 2) % count];
            var y2 = wall[(i + 3) % count];
            if (y1 > y2) {
                var x = x1;
                x1 = x2;
                x2 = x;
                var y = y1;
                y1 = y2;
                y2 = y;
            }
            if (y1 == y2) {
                continue;
            }
            var slope = (x2 - x1).toFloat() / (y2 - y1);
            // This runs hundreds of times for a long track, and a watch stops an app that does too much in one go.
            var top = x1.toFloat();
            for (var row = y1; row < y2; row++) {
                var bottom = top + slope;
                insert(_strips[row], top, bottom);
                top = bottom;
            }
        }
    }

    private function insert(strip, top, bottom) {
        var i = strip.size();
        strip.add(top);
        strip.add(bottom);
        var sum = top + bottom;
        // Two walls can meet at a corner, but never cross inside a strip, so the middle says which one is first.
        while (i > 0 && strip[i - 2] + strip[i - 1] > sum) {
            strip[i] = strip[i - 2];
            strip[i + 1] = strip[i - 1];
            i -= 2;
            strip[i] = top;
            strip[i + 1] = bottom;
        }
    }
}
