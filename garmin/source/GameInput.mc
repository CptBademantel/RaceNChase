import Toybox.Lang;
import Toybox.WatchUi;

//! Buttons and touches on the screen below the menus. All watches have a button that counts as Enter,
//! so everything works without a touch screen.
class GameInput extends WatchUi.BehaviorDelegate {
    private var _link;
    private var _view;
    private var _menus;

    function initialize(link, view) {
        BehaviorDelegate.initialize();
        _link = link;
        _view = view;
        _menus = new Menus(link, view);
    }

    function onKey(event) {
        if (event.getKey() != WatchUi.KEY_ENTER) {
            return false;
        }
        go();
        return true;
    }

    //! The first touch picks a point and the second one drives there, since the points are small.
    function onTap(event) {
        if (!_link.isMyTurn()) {
            _menus.open();
            return true;
        }
        var place = event.getCoordinates();
        var option = _view.optionAt(place[0], place[1]);
        if (option >= 0 && option == _view.picked) {
            go();
        } else if (option >= 0) {
            _view.picked = option;
            WatchUi.requestUpdate();
        }
        return true;
    }

    function onNextPage() {
        return turn(1);
    }

    function onPreviousPage() {
        return turn(-1);
    }

    function onMenu() {
        _menus.open();
        return true;
    }

    function onBack() {
        if (_link.is("race")) {
            _link.send([{ "type" => "close" }]);
            return true;
        }
        if (_link.is("code") && _link.wantsCode) {
            _link.showCode(false);
            return true;
        }
        // Closes the app.
        return false;
    }

    private function turn(step) {
        if (!_link.isMyTurn()) {
            return false;
        }
        _view.pickNext(step);
        return true;
    }

    //! Drives to the picked point, or opens the menu when there is nothing to pick.
    private function go() {
        if (!_link.isMyTurn() || _view.picked < 0) {
            _menus.open();
            return;
        }
        // A second press must not count for the next turn.
        if (_link.isSending) {
            return;
        }
        var option = _link.data["options"][_view.picked];
        _link.send([{
            "type" => "move",
            "turn" => _link.data["turn"],
            "accel" => { "x" => option[2], "y" => option[3] }
        }]);
    }
}
