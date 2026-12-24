import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

//! The deck in the watch's own list of glances: what wants the user, and which thread.
(:glance)
class DeckGlance extends WatchUi.GlanceView {
    private var _deck as Deck;

    function initialize() {
        GlanceView.initialize();
        _deck = new Deck(method(:onDeck));
    }

    function onShow() as Void {
        _deck.fetch();
    }

    function onDeck() as Void {
        WatchUi.requestUpdate();
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        dc.setColor(Draw.WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        dc.setAntiAlias(true);
        var middle = dc.getHeight() / 2;
        if (_deck.heardAt == null) {
            Draw.say(dc, 0, middle - 4, "Agent Threads", Draw.bold(32), Draw.WHITE, Draw.LEFT);
            Draw.say(dc, 0, middle + 26, _deck.code == null ? "Asking" : "No contact", Draw.plain(24), Draw.QUIET, Draw.LEFT);
            return;
        }
        var counts = _deck.counts();
        var quiet = _deck.isQuiet();
        var fresh = _deck.isFresh();
        var x = 0;
        if (quiet) {
            Draw.say(dc, 0, middle - 16, _deck.quiet(), Draw.bold(32), Draw.WHITE, Draw.LEFT);
        }
        for (var i = 0; i < counts.size() && !quiet; i++) {
            // The first count has room for its word, the rest are known by their colour.
            var text = i == 0 ? counts[i][0] + " " + counts[i][1] : counts[i][0].toString();
            Draw.sayBlend(dc, x, middle - 16, text, Draw.bold(32), fresh ? counts[i][2] : Draw.GREY);
            x += dc.getTextWidthInPixels(text, Draw.bold(32)) + 14;
        }
        var line = quiet && counts.size() > 0 ? counts[0][0] + " " + counts[0][1] : quiet ? "" : _deck.cards[0].title;
        var color = Draw.QUIET;
        var note = _deck.note();
        if (!fresh || (quiet && note.length() > 0)) {
            line = quiet && _deck.isChecking() ? "" : note;
            color = _deck.noteColor();
        }
        Draw.say(dc, 0, middle + 14, new Flow(line, Draw.plain(24)).lastLine(dc, dc.getWidth() - 4), Draw.plain(24), color, Draw.LEFT);
        drawRing(dc, middle + 30);
    }

    //! The app's ring, unrolled.
    private function drawRing(dc as Graphics.Dc, y as Number) as Void {
        var blends = _deck.blends();
        if (blends.size() == 0) {
            return;
        }
        var step = dc.getWidth() / blends.size().toFloat();
        for (var i = 0; i < blends.size(); i++) {
            // Round ends in the outer colours, and what lies between them in slices.
            var x = i * step;
            var wide = step - 13;
            Draw.dot(dc, [x + 3, y + 3.0], 3, blends[i][0]);
            Draw.dot(dc, [x + 3 + wide, y + 3.0], 3, blends[i][1]);
            for (var part = 0; part < 8; part++) {
                dc.setColor(Draw.mix(blends[i], part / 7.0), Graphics.COLOR_TRANSPARENT);
                dc.fillRectangle(x + 3 + wide * part / 8, y, wide / 8 + 1, 7);
            }
        }
    }
}
