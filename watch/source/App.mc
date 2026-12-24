import Toybox.Application;
import Toybox.Lang;
import Toybox.WatchUi;

//! T3 Code's threads on the wrist: which ones want something, and a way to answer them.
(:glance)
class T3App extends Application.AppBase {
    function initialize() {
        AppBase.initialize();
    }

    //! Never runs in the glance, which has only the parts marked for it.
    (:typecheck(disableGlanceCheck))
    function getInitialView() as [Views] or [Views, InputDelegates] {
        var view = new DeckView();
        return [view, new StopsDelegate(view)];
    }

    function getGlanceView() as [GlanceView] or [GlanceView, GlanceViewDelegate] or Null {
        return [new DeckGlance()];
    }
}
