import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

//! Race n Chase on the wrist. The server knows the rules and all races. This app shows
//! what the server says, and tells it what the player picked.
class RaceApp extends Application.AppBase {
    private var _link;

    function initialize() {
        AppBase.initialize();
        _link = new Link();
    }

    function onStart(state) {
        _link.start();
    }

    function onStop(state) {
        _link.stop();
    }

    function getInitialView() {
        var view = new GameView(_link);
        return [view, new GameInput(_link, view)];
    }

    //! Somebody typed another address in the phone app.
    function onSettingsChanged() {
        _link.stop();
        _link.start();
        WatchUi.requestUpdate();
    }
}
