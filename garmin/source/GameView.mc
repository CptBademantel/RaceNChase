import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;
import Toybox.WatchUi;

//! The one screen below all menus. It shows whatever the server says is on.
class GameView extends WatchUi.View {
    //! The place of the point that is picked, among the options in the answer, or -1.
    var picked = -1;
    var isWhole = false;

    private var _link;
    private var _board;
    //! The turn that `picked` is about.
    private var _turn = -1;
    private var _race = "";

    function initialize(link) {
        View.initialize();
        _link = link;
        _board = new Board();
    }

    function onUpdate(dc) {
        if (dc has :setAntiAlias) {
            dc.setAntiAlias(true);
        }
        if (_link.is("race") && _link.track != null && !_link.isRace("lobby")) {
            if (_link.track.isReady) {
                drawRace(dc);
            } else {
                _link.track.finish();
                WatchUi.requestUpdate();
            }
            return;
        }
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        if (_link.is("race")) {
            drawLobby(dc);
        } else if (_link.is("code")) {
            drawCode(dc);
        } else if (_link.is("home")) {
            drawHome(dc);
        } else {
            text(dc, 0.4, Graphics.FONT_SMALL, "Race n Chase", Graphics.COLOR_WHITE);
            text(dc, 0.55, Graphics.FONT_XTINY, status("Connecting..."), 0xFFAA00);
        }
    }

    //! What went wrong, or that something is on its way, or else this text.
    private function status(otherwise) {
        if (_link.problem != null) {
            return _link.problem;
        }
        return _link.isSending ? "One moment..." : otherwise;
    }

    private function drawHome(dc) {
        var data = _link.data;
        text(dc, 0.28, Graphics.FONT_SMALL, "Race n Chase", 0x55AAFF);
        text(dc, 0.44, Graphics.FONT_XTINY, data["me"] == null ? "Playing as a guest" : data["me"], Graphics.COLOR_WHITE);
        var count = data["races"].size();
        text(dc, 0.56, Graphics.FONT_XTINY, count == 0 ? "No open races" : (count == 1 ? "1 open race" : count + " open races"), 0xAAAAAA);
        text(dc, 0.72, Graphics.FONT_XTINY, status("Start or tap for more"), _link.problem == null ? 0x55FF55 : 0xFFAA00);
    }

    private function drawCode(dc) {
        text(dc, 0.18, Graphics.FONT_XTINY, "Log in", 0x55AAFF);
        var code = _link.data["code"];
        text(dc, 0.36, Graphics.FONT_NUMBER_MILD, code.substring(0, 3) + " " + code.substring(3, 6), Graphics.COLOR_WHITE);
        text(dc, 0.58, Graphics.FONT_XTINY, "Type this code in the", 0xAAAAAA);
        text(dc, 0.68, Graphics.FONT_XTINY, "browser, in the window", 0xAAAAAA);
        text(dc, 0.78, Graphics.FONT_XTINY, status("of your account"), _link.problem == null ? 0xAAAAAA : 0xFFAA00);
    }

    private function drawLobby(dc) {
        var data = _link.data;
        text(dc, 0.14, Graphics.FONT_XTINY, "Race " + data["code"], 0x55AAFF);
        text(dc, 0.25, Graphics.FONT_XTINY, _link.track == null ? "" : _link.track.name, Graphics.COLOR_WHITE);
        var cars = data["cars"];
        for (var i = 0; i < cars.size(); i++) {
            text(dc, 0.38 + i * 0.1, Graphics.FONT_XTINY, cars[i]["name"], Colors.CARS[cars[i]["color"]]);
        }
        var hint = !data["plays"] ? "Start or tap to join" : (data["host"] ? "Start or tap for more" : "Waiting for the host");
        text(dc, 0.82, Graphics.FONT_XTINY, status(hint), _link.problem == null ? 0x55FF55 : 0xFFAA00);
    }

    private function drawRace(dc) {
        var data = _link.data;
        var cars = data["cars"];
        var options = data["options"];
        keepPick();
        var followed = carToFollow();
        var trail = cars[followed]["trail"];
        var x = trail[trail.size() - 2];
        var y = trail[trail.size() - 1];
        if (isWhole) {
            _board.show(dc, 0, 0, _link.track.width, _link.track.height, 100);
        } else {
            showAround(dc, x, y, options);
        }
        _board.drawTrack(dc, _link.track);
        for (var i = 0; i < cars.size(); i++) {
            _board.drawCar(dc, cars[i], i == data["current"], !cars[i]["gone"] || _link.isRace("over"));
        }
        for (var i = 0; i < options.size(); i++) {
            if (i != picked) {
                _board.drawOption(dc, options[i], false, x, y);
            }
        }
        if (picked >= 0) {
            _board.drawOption(dc, options[picked], true, x, y);
        }
        drawWords(dc, cars[followed]);
    }

    //! The car and all points it can go to, with some room around them.
    private function showAround(dc, x, y, options) {
        var left = x - 3;
        var right = x + 3;
        var top = y - 3;
        var bottom = y + 3;
        for (var i = 0; i < options.size(); i++) {
            left = smaller(left, options[i][0]);
            right = larger(right, options[i][0]);
            top = smaller(top, options[i][1]);
            bottom = larger(bottom, options[i][1]);
        }
        _board.show(dc, left, top, right, bottom, dc.getWidth() / 11.0);
    }

    private function drawWords(dc, car) {
        var data = _link.data;
        var color = Colors.CARS[data["cars"][data["current"]]["color"]];
        var title = data["title"];
        var left = _link.secondsLeft();
        if (left >= 0) {
            title += "  " + left;
        }
        band(dc, 0.0, 0.18);
        text(dc, 0.10, Graphics.FONT_XTINY, title, color);
        band(dc, 0.82, 1.0);
        var speed = "Lap " + smaller(car["laps"] + 1, data["laps"]) + "/" + data["laps"] + "  Speed " + car["speed"];
        var detail = data["detail"].length() > 0 && !(_link.isMyTurn() && data["options"].size() < 9) ? data["detail"] : speed;
        if (picked >= 0) {
            detail = data["options"][picked][4] == 1 ? "Crash!" : speed;
        }
        text(dc, 0.88, Graphics.FONT_XTINY, status(detail), _link.problem == null ? Graphics.COLOR_WHITE : 0xFFAA00);
    }

    private function band(dc, from, to) {
        var height = dc.getHeight();
        dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_BLACK);
        dc.fillRectangle(0, (height * from).toNumber(), dc.getWidth(), (height * (to - from)).toNumber() + 1);
    }

    //! The own car, or the one that is up when somebody only watches.
    private function carToFollow() {
        var cars = _link.data["cars"];
        if (cars[_link.data["current"]]["you"]) {
            return _link.data["current"];
        }
        for (var i = 0; i < cars.size(); i++) {
            if (cars[i]["you"] && !cars[i]["gone"]) {
                return i;
            }
        }
        return _link.data["current"];
    }

    //! With a new turn, begins with the point that keeps the speed, or else the first one without a crash.
    private function keepPick() {
        var data = _link.data;
        var options = data["options"];
        if (options.size() == 0) {
            picked = -1;
            _turn = -1;
            return;
        }
        if (data["turn"] == _turn && data["code"].equals(_race) && picked >= 0 && picked < options.size()) {
            return;
        }
        _turn = data["turn"];
        _race = data["code"];
        picked = -1;
        for (var kind = 0; kind < 2 && picked < 0; kind++) {
            for (var i = 0; i < options.size(); i++) {
                if (options[i][4] == kind && (picked < 0 || (options[i][2] == 0 && options[i][3] == 0))) {
                    picked = i;
                }
            }
        }
    }

    //! Goes on to the next point that is not blocked, or to the one before.
    function pickNext(step) {
        var options = _link.data["options"];
        var next = picked;
        for (var i = 0; i < options.size(); i++) {
            next = (next + step + options.size()) % options.size();
            if (options[next][4] != 2) {
                picked = next;
                break;
            }
        }
        WatchUi.requestUpdate();
    }

    //! The option closest to a place on the screen, or -1 when none is near.
    function optionAt(x, y) {
        var options = _link.data["options"];
        var best = -1;
        var reach = larger(_board.cell(), 24);
        var least = reach * reach * 2.0;
        for (var i = 0; i < options.size(); i++) {
            var dx = _board.toX(options[i][0]) - x;
            var dy = _board.toY(options[i][1]) - y;
            var far = dx * dx + dy * dy;
            if (options[i][4] != 2 && far < least) {
                least = far;
                best = i;
            }
        }
        return best;
    }

    //! One line of text in the middle, cut off where the screen is too narrow for it.
    private function text(dc, y, font, words, color) {
        var height = dc.getFontHeight(font);
        var middle = dc.getHeight() * y;
        var room = widthAt(dc, middle, height);
        if (dc.getTextWidthInPixels(words, font) > room) {
            var length = words.length();
            while (length > 1 && dc.getTextWidthInPixels(words.substring(0, length) + "...", font) > room) {
                length--;
            }
            words = words.substring(0, length) + "...";
        }
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.drawText(dc.getWidth() / 2, middle, font, words, Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER);
    }

    //! How wide the screen is where a line of this height goes. Counts every screen as round, which only costs the others some room.
    private function widthAt(dc, middle, height) {
        var radius = dc.getHeight() / 2.0;
        var away = (middle - radius).abs() + height * 0.35;
        return away >= radius ? 20 : 2 * Math.sqrt(radius * radius - away * away) * dc.getWidth() / dc.getHeight() - 8;
    }
}
