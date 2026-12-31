import Toybox.Application;
import Toybox.Attention;
import Toybox.Communications;
import Toybox.Cryptography;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

//! Asks the server what is new, again and again. The server answers as soon as something is, or after a few seconds.
class Link {
    //! The last answer, or null before the first one. docs/garmin.md in the project says what is in it.
    var data = null;
    //! The track of the race on the screen, or null.
    var track = null;
    //! What went wrong, or null.
    var problem = null;
    //! Whether something the player did is on its way.
    var isSending = false;
    //! Whether the player wants to log in, on a server that also works without.
    var wantsCode = false;

    private var _server = "";
    private var _device = "";
    private var _session = null;
    private var _key = null;
    private var _isOn = false;
    //! The request that is under way. Answers to older ones do not count.
    private var _request = null;
    private var _failures = 0;
    private var _retry;
    private var _clock;
    private var _clockAt = 0;
    //! Called once with the list of tracks.
    private var _onTracks = null;

    function initialize() {
        _retry = new Timer.Timer();
        _clock = new Timer.Timer();
    }

    function start() {
        _isOn = true;
        data = null;
        problem = null;
        _failures = 0;
        wantsCode = false;
        forgetTrack();
        readSettings();
        _clock.start(method(:onSecond), 1000, true);
        ask([], null);
    }

    function stop() {
        _isOn = false;
        _request = null;
        _onTracks = null;
        isSending = false;
        _retry.stop();
        _clock.stop();
        Communications.cancelAllRequests();
    }

    //! Tells the server what the player did, in the words that browsers use too.
    function send(messages) {
        problem = null;
        isSending = true;
        ask(messages, null);
        WatchUi.requestUpdate();
    }

    function loadTracks(callback) {
        problem = null;
        isSending = true;
        _onTracks = callback;
        ask([], "tracks");
        WatchUi.requestUpdate();
    }

    function showCode(isWanted) {
        wantsCode = isWanted;
        problem = null;
        // Nothing may have changed on the server, so this must not wait for news.
        if (data != null) {
            data["seen"] = 0;
        }
        ask([], null);
    }

    //! What is on the screen: "race", "home" or "code", or null before the first answer.
    function at() {
        return data == null ? null : data["at"];
    }

    function is(place) {
        var now = at();
        return now != null && now.equals(place);
    }

    //! Whether the race on the screen is in this state: "lobby", "racing" or "over".
    function isRace(status) {
        return is("race") && data["status"].equals(status);
    }

    //! Seconds left for the car that is up, or -1.
    function secondsLeft() {
        if (!is("race") || data["clock"] < 0) {
            return -1;
        }
        var left = data["clock"] - (System.getTimer() - _clockAt) / 1000;
        return left < 0 ? 0 : left;
    }

    function onSecond() as Void {
        if (secondsLeft() >= 0) {
            WatchUi.requestUpdate();
        }
    }

    function onRetry() as Void {
        ask([], null);
    }

    function onAnswer(request, code, answer) {
        if (request != _request || !_isOn) {
            return;
        }
        _request = null;
        isSending = false;
        if (code != 200 || !(answer instanceof Lang.Dictionary) || !answer.hasKey("at")) {
            fail(code, answer);
            return;
        }
        if (_failures > 0) {
            _failures = 0;
            problem = null;
        }
        take(answer);
        WatchUi.requestUpdate();
        if (_request == null) {
            ask([], null);
        }
    }

    private function ask(messages, want) {
        if (!_isOn) {
            return;
        }
        _retry.stop();
        if (_request != null) {
            // It may only be waiting for news.
            _request = null;
            Communications.cancelAllRequests();
        }
        var body = {
            "device" => _device,
            "seen" => data == null ? 0 : data["seen"],
            "send" => messages
        };
        if (_session != null) {
            body["session"] = _session;
        }
        if (_key != null) {
            body["key"] = _key;
        }
        if (is("race")) {
            body["race"] = data["code"];
        }
        if (want != null) {
            body["want"] = want;
        } else if (wantsCode) {
            body["want"] = "code";
        }
        _request = new Request(self);
        Communications.makeWebRequest(_server + "/garmin", body, {
            :method => Communications.HTTP_REQUEST_METHOD_POST,
            :headers => { "Content-Type" => Communications.REQUEST_CONTENT_TYPE_JSON },
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        }, _request.method(:onReceive));
    }

    private function take(answer) {
        var wasMyTurn = isMyTurn();
        if (answer.hasKey("error")) {
            problem = answer["error"];
        }
        if (answer.hasKey("session")) {
            _session = answer["session"];
            if (_session == null) {
                Application.Storage.deleteValue("session");
            } else {
                Application.Storage.setValue("session", _session);
            }
        }
        var tracks = answer["tracks"];
        answer.remove("tracks");
        if (answer.hasKey("track")) {
            track = new Track(answer["track"]);
            _key = answer["key"];
            answer.remove("track");
        }
        data = answer;
        _clockAt = System.getTimer();
        if (is("home")) {
            forgetTrack();
            if (data["me"] != null) {
                wantsCode = false;
            }
        }
        if (isMyTurn() && !wasMyTurn) {
            buzz();
        }
        if (tracks != null && _onTracks != null) {
            var callback = _onTracks;
            _onTracks = null;
            callback.invoke(tracks);
        }
    }

    function isMyTurn() {
        return is("race") && data["options"].size() > 0;
    }

    //! A track takes a good part of the memory, so it goes as soon as nobody needs it.
    private function forgetTrack() {
        track = null;
        _key = null;
    }

    private function fail(code, answer) {
        _onTracks = null;
        _failures += 1;
        if (answer instanceof Lang.Dictionary && answer.hasKey("error")) {
            problem = answer["error"];
        } else if (code == Communications.BLE_CONNECTION_UNAVAILABLE) {
            problem = "No phone in reach";
        } else {
            problem = "No connection (" + code + ")";
        }
        // The answers are quick again once the server is back, and until then the battery lasts longer.
        _retry.start(method(:onRetry), _failures < 5 ? 3000 : 15000, false);
        WatchUi.requestUpdate();
    }

    private function buzz() {
        if (Attention has :vibrate) {
            Attention.vibrate([new Attention.VibeProfile(50, 200)]);
        }
    }

    //! Another server must not get to know the secrets that are for this one.
    private function readSettings() {
        var server = Application.Properties.getValue("server");
        _server = server == null ? "" : server;
        while (_server.length() > 0 && _server.substring(_server.length() - 1, _server.length()).equals("/")) {
            _server = _server.substring(0, _server.length() - 1);
        }
        var before = Application.Storage.getValue("server");
        _device = Application.Storage.getValue("device");
        _session = Application.Storage.getValue("session");
        if (_device == null || before == null || !before.equals(_server)) {
            _device = newSecret();
            _session = null;
            Application.Storage.setValue("server", _server);
            Application.Storage.setValue("device", _device);
            Application.Storage.deleteValue("session");
        }
    }

    private function newSecret() {
        var bytes = Cryptography.randomBytes(16);
        var text = "";
        for (var i = 0; i < bytes.size(); i++) {
            text += bytes[i].format("%02x");
        }
        return text;
    }
}

//! One question to the server. It knows which one it is, since a late answer to an old one can still come.
class Request {
    private var _link;

    function initialize(link) {
        _link = link;
    }

    function onReceive(code as Number, answer as Dictionary or String or Null) as Void {
        _link.onAnswer(self, code, answer);
    }
}
