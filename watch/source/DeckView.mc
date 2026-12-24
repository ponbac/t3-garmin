import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Timer;
import Toybox.WatchUi;

const REFRESH_MS = 15000;

//! The first screen. One thread at a time, the most pressing first, with a summary before them. The ring shows them all.
class DeckView extends StopsView {
    private var _deck as Deck;
    private var _night as WatchUi.BitmapResource;
    private var _timer as Timer.Timer = new Timer.Timer();
    //! 0 is the summary, then the cards.
    private var _place as Number = 0;
    //! Until the first press the screen follows the news. After it, it stays with the chosen thread.
    private var _moved as Boolean = false;
    //! The question that the card on the screen shows whole.
    private var _read as String? = null;
    //! The threads that wanted something at the last answer, or null before the first one.
    private var _called as Array<String>? = null;

    function initialize() {
        StopsView.initialize();
        _night = WatchUi.loadResource(Rez.Drawables.Night) as WatchUi.BitmapResource;
        _deck = new Deck(method(:onDeck));
        _place = opening();
    }

    function onShow() as Void {
        _deck.fetch();
        _timer.start(method(:onTimer), REFRESH_MS, true);
    }

    function onHide() as Void {
        _timer.stop();
    }

    function onTimer() as Void {
        _deck.fetch();
        WatchUi.requestUpdate();
    }

    private function opening() as Number {
        return _deck.isQuiet() ? 0 : 1;
    }

    private var _chosen as Card? = null;

    function onDeck() as Void {
        var chosen = _chosen;
        if (!_moved) {
            _place = opening();
        } else if (chosen != null) {
            var index = _deck.indexOf(chosen);
            var last = _deck.cards.size();
            _place = index != null ? index + 1 : _place > last ? last : _place;
        }
        choose(_place);
        listen();
        WatchUi.requestUpdate();
    }

    private function choose(place as Number) as Void {
        _place = place;
        _chosen = place > 0 ? _deck.cards[place - 1] : null;
    }

    //! A short buzz when a thread starts to want something while the app is open.
    private function listen() as Void {
        if (_deck.code != 200) {
            return;
        }
        var calling = [] as Array<String>;
        var news = false;
        for (var i = 0; i < _deck.cards.size(); i++) {
            var card = _deck.cards[i];
            if (card.calls()) {
                var key = card.state + card.since + card.thread;
                calling.add(key);
                news = news || (_called != null && (_called as Array<String>).indexOf(key) < 0);
            }
        }
        _called = calling;
        if (news) {
            Buzz.call();
        }
    }

    function step(by as Number) as Void {
        var next = _place + by;
        if (next >= 0 && next <= _deck.cards.size()) {
            _moved = true;
            choose(next);
            WatchUi.requestUpdate();
        }
    }

    function go() as Void {
        if (_place > 0) {
            var view = new ThreadView(_deck.cards[_place - 1], _read, self);
            WatchUi.pushView(view, new StopsDelegate(view), WatchUi.SLIDE_LEFT);
        } else {
            _deck.fetch();
        }
    }

    //! The user has read the news on this card, so the next card takes its place. The bridge lists it further back.
    function read(card as Card) as Void {
        _deck.expect(card, true);
        var last = _deck.cards.size();
        choose(_place > last ? last : _place);
    }

    //! Something was sent to a thread, so the user is done with it. The next one that wants something comes up.
    function sent(card as Card, settled as Boolean) as Void {
        _deck.expect(card, settled);
        _moved = false;
        choose(opening());
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        Draw.clear(dc);
        if (_place == 0) {
            dc.drawBitmap(0, 0, _night);
        }
        if (_deck.heardAt == null) {
            drawNothing(dc);
            return;
        }
        Draw.ring(dc, _deck.cards.size() == 0 ? [Draw.VIOLET] : _deck.blends(), _place == 0 ? null : _place - 1);
        if (_place == 0) {
            drawSummary(dc);
        } else {
            drawCard(dc, _deck.cards[_place - 1]);
        }
    }

    private function drawNothing(dc as Graphics.Dc) as Void {
        var code = _deck.code;
        if (code == null) {
            Draw.say(dc, Draw.MID, 205, "Asking T3", Draw.plain(30), Draw.QUIET, Draw.CENTER);
            return;
        }
        new Column()
            .add(Bridge.trouble(code), Draw.bold(38), 44, Draw.WHITE, 3, 0)
            .add("Tries again by itself", Draw.plain(26), 32, Draw.QUIET, 2, 10)
            .fit(dc, 80, 310).draw(dc);
    }

    private function drawSummary(dc as Graphics.Dc) as Void {
        var counts = _deck.counts();
        var quiet = _deck.isQuiet();
        var rows = counts.size() + (quiet ? 1 : 0);
        var y = Draw.MID - rows * 27 + 8;
        if (quiet) {
            Draw.say(dc, Draw.MID, y + 24, _deck.quiet(), Draw.bold(46), Draw.WHITE, Draw.CENTER);
            y += 58;
        }
        var digits = 0;
        var words = 0;
        for (var i = 0; i < counts.size(); i++) {
            digits = larger(digits, dc.getTextWidthInPixels(counts[i][0].toString(), Draw.bold(46)));
            words = larger(words, dc.getTextWidthInPixels(counts[i][1], Draw.plain(30)));
        }
        var x = Draw.MID - (digits + 12 + words) / 2 + digits;
        for (var i = 0; i < counts.size(); i++) {
            Draw.say(dc, x, y + 24, counts[i][0].toString(), Draw.bold(46), Draw.mix(counts[i][2], 0.4), Graphics.TEXT_JUSTIFY_RIGHT);
            Draw.say(dc, x + 12, y + 24, counts[i][1], Draw.plain(30), Draw.WHITE, Draw.LEFT);
            y += 54;
        }
        var note = _deck.note();
        if (note.length() > 0) {
            Draw.say(dc, Draw.MID, 338, note, Draw.plain(24), _deck.noteColor(), Draw.CENTER);
        } else if (_deck.more > 0) {
            Draw.say(dc, Draw.MID, 338, _deck.more + " more in T3 Code", Draw.plain(24), Draw.WHITE, Draw.CENTER);
        }
    }

    private function larger(a as Number, b as Number) as Number {
        return a > b ? a : b;
    }

    //! The question is the news. Its thread only says where it comes from.
    private function question(dc as Graphics.Dc, card as Card, titleLines as Number) as Column {
        return new Column()
            .add(card.title, Draw.plain(25), 30, Draw.QUIET, titleLines, 0)
            .add(card.text.length() > 0 ? card.text : "Open to answer", Draw.bold(34), 39, Draw.WHITE, 5, 8)
            .fit(dc, 88, 312);
    }

    private function drawCard(dc as Graphics.Dc, card as Card) as Void {
        var word = State.word(card.state);
        var wide = dc.getTextWidthInPixels(word, Draw.bold(29)) + 9;
        var x = Draw.MID - (wide + dc.getTextWidthInPixels(card.age(), Draw.plain(25))) / 2;
        Draw.sayBlend(dc, x, 74, word, Draw.bold(29), card.blend());
        Draw.say(dc, x + wide, 74, card.age(), Draw.plain(25), Draw.QUIET, Draw.LEFT);
        var column;
        if (card.state.equals("asks")) {
            column = question(dc, card, 2);
            if (column.short || column.lines() > 5) {
                column = question(dc, card, 1);
            }
        } else {
            column = new Column()
                .add(card.title, Draw.bold(36), 41, Draw.WHITE, 3, 0)
                .add(card.text, Draw.plain(26), 32, Draw.QUIET, 3, 9)
                .fit(dc, 88, 312);
        }
        column.draw(dc);
        _read = column.short ? null : card.asks;
        var fresh = _deck.isFresh();
        Draw.say(dc, Draw.MID, 341, fresh ? card.project : _deck.note(), Draw.plain(23), fresh ? Draw.FAINT : _deck.noteColor(), Draw.CENTER);
    }
}
