import Toybox.Lang;
import Toybox.WatchUi;

//! All menus. What they offer depends on what is on the screen.
class Menus {
    private var _link;
    private var _view;
    private var _track = null;
    private var _opponent = null;

    function initialize(link, view) {
        _link = link;
        _view = view;
    }

    function open() {
        if (_link.is("home")) {
            openHome();
        } else if (_link.is("race")) {
            openRace();
        }
    }

    private function push(menu, callback) {
        WatchUi.pushView(menu, new MenuInput(callback), WatchUi.SLIDE_UP);
    }

    private function add(menu, label, detail, id) {
        menu.addItem(new WatchUi.MenuItem(label, detail, id, {}));
    }

    private function openHome() {
        var data = _link.data;
        var menu = new WatchUi.Menu2({ :title => "Races" });
        add(menu, "New race", null, :newRace);
        var races = data["races"];
        for (var i = 0; i < races.size(); i++) {
            add(menu, races[i][1], races[i][2], races[i][0]);
        }
        if (data["me"] == null) {
            add(menu, "Log in", "With a code", :logIn);
        } else {
            add(menu, "Log out", data["me"], :logOut);
        }
        push(menu, method(:onHome));
    }

    function onHome(id) as Void {
        if (id == :newRace) {
            _link.loadTracks(method(:onTracks));
        } else if (id == :logIn) {
            _link.showCode(true);
        } else if (id == :logOut) {
            WatchUi.pushView(new WatchUi.Confirmation("Log out?"), new Sure(method(:logOut)), WatchUi.SLIDE_UP);
        } else {
            _link.send([{ "type" => "open", "code" => id }]);
        }
    }

    function logOut() as Void {
        _link.send([{ "type" => "logout" }]);
    }

    function onTracks(tracks) as Void {
        // Somebody else may have started a race in the meantime.
        if (!_link.is("home")) {
            return;
        }
        var menu = new WatchUi.Menu2({ :title => "Track" });
        for (var i = 0; i < tracks.size(); i++) {
            add(menu, tracks[i][1], null, tracks[i][0]);
        }
        push(menu, method(:onTrack));
    }

    function onTrack(id) as Void {
        _track = id;
        var menu = new WatchUi.Menu2({ :title => "Against" });
        addLevels(menu);
        add(menu, "Other players", "Opens a lobby", "people");
        push(menu, method(:onOpponent));
    }

    private function addLevels(menu) {
        add(menu, "Easy AI", null, "easy");
        add(menu, "Medium AI", null, "medium");
        add(menu, "Hard AI", null, "hard");
        add(menu, "Perfect AI", null, "perfect");
    }

    function onOpponent(id) as Void {
        _opponent = id;
        var menu = new WatchUi.Menu2({ :title => "Laps" });
        for (var i = 1; i <= 5; i++) {
            add(menu, i.toString(), null, i);
        }
        push(menu, method(:onLaps));
    }

    function onLaps(id) as Void {
        var create = {
            "type" => "create", "trackId" => _track, "laps" => id, "time" => "none",
            "zones" => ["oil", "gravel", "turbo"], "names" => ["Watch"]
        };
        if (_opponent.equals("people")) {
            _link.send([create]);
        } else {
            _link.send([create, { "type" => "addAi", "level" => _opponent }, { "type" => "start" }]);
        }
    }

    private function openRace() {
        var data = _link.data;
        var menu = new WatchUi.Menu2({ :title => data["code"] });
        if (_link.isRace("lobby")) {
            if (!data["plays"]) {
                add(menu, "Join", null, :join);
            }
            if (data["host"]) {
                add(menu, "Start", null, :start);
                add(menu, "Add AI car", null, :addAi);
            }
            if (data["plays"]) {
                add(menu, "Leave", null, :leave);
            }
        } else {
            if (_link.isRace("over") && data["host"]) {
                add(menu, "Rematch", null, :rematch);
                add(menu, "Lobby", null, :backToLobby);
            }
            add(menu, _view.isWhole ? "Close up" : "Whole track", null, :zoom);
            if (data["undo"]) {
                add(menu, "Undo last move", null, :undo);
            }
            if (data["quit"] >= 0) {
                add(menu, "Give up", null, :giveUp);
            }
        }
        add(menu, "All races", null, :close);
        push(menu, method(:onRace));
    }

    function onRace(id) as Void {
        // The race can have been closed while the menu was open.
        if (!_link.is("race")) {
            return;
        }
        if (id == :zoom) {
            _view.isWhole = !_view.isWhole;
            WatchUi.requestUpdate();
        } else if (id == :addAi) {
            var menu = new WatchUi.Menu2({ :title => "AI car" });
            addLevels(menu);
            push(menu, method(:onLevel));
        } else if (id == :giveUp) {
            WatchUi.pushView(new WatchUi.Confirmation("Give up?"), new Sure(method(:giveUp)), WatchUi.SLIDE_UP);
        } else if (id == :join) {
            _link.send([{ "type" => "join", "code" => _link.data["code"], "names" => ["Watch"] }]);
        } else if (id == :undo) {
            _link.send([{ "type" => "undo", "turn" => _link.data["turn"] }]);
        } else if (id == :start) {
            _link.send([{ "type" => "start" }]);
        } else if (id == :leave) {
            _link.send([{ "type" => "leave" }]);
        } else if (id == :rematch) {
            _link.send([{ "type" => "rematch" }]);
        } else if (id == :backToLobby) {
            _link.send([{ "type" => "backToLobby" }]);
        } else if (id == :close) {
            _link.send([{ "type" => "close" }]);
        }
    }

    function onLevel(id) as Void {
        _link.send([{ "type" => "addAi", "level" => id }]);
    }

    function giveUp() as Void {
        if (_link.is("race") && _link.data["quit"] >= 0) {
            _link.send([{ "type" => "giveUp", "seat" => _link.data["quit"] }]);
        }
    }
}

//! Closes a menu as soon as something is picked, and passes it on.
class MenuInput extends WatchUi.Menu2InputDelegate {
    private var _callback;

    function initialize(callback) {
        Menu2InputDelegate.initialize();
        _callback = callback;
    }

    function onSelect(item) {
        WatchUi.popView(WatchUi.SLIDE_DOWN);
        _callback.invoke(item.getId());
    }

    function onBack() {
        WatchUi.popView(WatchUi.SLIDE_DOWN);
    }
}

//! Goes on only after a yes.
class Sure extends WatchUi.ConfirmationDelegate {
    private var _callback;

    function initialize(callback) {
        ConfirmationDelegate.initialize();
        _callback = callback;
    }

    function onResponse(answer) {
        if (answer == WatchUi.CONFIRM_YES) {
            _callback.invoke();
        }
        return true;
    }
}
