import Toybox.Attention;
import Toybox.Lang;
import Toybox.WatchUi;

//! A screen that is one stop on a ring. The same keys and swipes do the same thing on each of them.
class StopsView extends WatchUi.View {
    function initialize() {
        View.initialize();
    }

    //! DOWN and a swipe up go forward, UP and a swipe down back.
    function step(by as Number) as Void {}

    //! START and a tap.
    function go() as Void {}

    //! BACK and a swipe to the right. False leaves it to the watch, which closes the screen.
    function back() as Boolean {
        return false;
    }
}

class StopsDelegate extends WatchUi.BehaviorDelegate {
    private var _view as StopsView;

    function initialize(view as StopsView) {
        BehaviorDelegate.initialize();
        _view = view;
    }

    function onNextPage() as Boolean {
        _view.step(1);
        return true;
    }

    function onPreviousPage() as Boolean {
        _view.step(-1);
        return true;
    }

    function onSelect() as Boolean {
        _view.go();
        return true;
    }

    function onBack() as Boolean {
        return _view.back();
    }
}

module Buzz {
    //! Something new wants the user.
    function call() as Void {
        Attention.vibrate([new Attention.VibeProfile(75, 150), new Attention.VibeProfile(0, 100), new Attention.VibeProfile(75, 150)]);
    }

    function sent() as Void {
        Attention.vibrate([new Attention.VibeProfile(75, 80)]);
    }

    function refused() as Void {
        Attention.vibrate([new Attention.VibeProfile(100, 400)]);
    }
}
