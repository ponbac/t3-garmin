import Toybox.Communications;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.System;
import Toybox.Timer;
import Toybox.WatchUi;

const COUNT_MS = 3000;
const RETRY_MS = 3000;
const GIVE_UP_MS = 30000;
const RECEIPT_MS = 1100;

enum Phase { COUNTING, SENDING, SENT, GAVE_UP, REFUSED }

//! The last look before something is sent. The ring fills up and then it goes, unless BACK stops it. A second press
//! of START does nothing, for it may be an accident.
class SendView extends StopsView {
    private var _path as String;
    private var _body as Dictionary<Object, Object>;
    private var _words as String;
    private var _settles as Boolean;
    private var _card as Card;
    private var _deck as DeckView;
    private var _phase as Phase = COUNTING;
    private var _since as Number = System.getTimer();
    private var _call as Call?;
    private var _code as Number = 0;
    private var _triedAt as Number = 0;
    //! Whether a try may have arrived although its answer did not.
    private var _mayHaveArrived as Boolean = false;
    private var _night as WatchUi.BitmapResource;
    private var _timer as Timer.Timer = new Timer.Timer();

    function initialize(path as String, body as Dictionary<Object, Object>, words as String, settles as Boolean, card as Card, deck as DeckView) {
        StopsView.initialize();
        _night = WatchUi.loadResource(Rez.Drawables.Night) as WatchUi.BitmapResource;
        _path = path;
        _body = body;
        _words = words;
        _settles = settles;
        _card = card;
        _deck = deck;
        // One name for all tries, so that a lost answer never makes it happen twice.
        _body["request"] = Bridge.press();
    }

    function onShow() as Void {
        _timer.start(method(:onTimer), 100, true);
    }

    function onHide() as Void {
        _timer.stop();
    }

    private function passed(since as Number) as Number {
        return System.getTimer() - since;
    }

    private function enter(phase as Phase) as Void {
        _phase = phase;
        _since = System.getTimer();
        WatchUi.requestUpdate();
    }

    function onTimer() as Void {
        if (_phase == COUNTING) {
            if (passed(_since) >= COUNT_MS) {
                enter(SENDING);
                send();
            }
            WatchUi.requestUpdate();
        } else if (_phase == SENDING) {
            if (passed(_since) >= GIVE_UP_MS) {
                // A try that still waits for its answer may have arrived.
                _mayHaveArrived = _mayHaveArrived || _call != null;
                Buzz.refused();
                enter(GAVE_UP);
            } else if (_call == null && passed(_triedAt) >= RETRY_MS) {
                send();
            }
        } else if (_phase == SENT && passed(_since) >= RECEIPT_MS) {
            leave();
        }
    }

    private function send() as Void {
        var call = new Call(method(:onAnswer));
        _call = call;
        call.post(_path, _body);
    }

    //! The answer to any of the tries, which can come after the watch gave up. The first clear one counts.
    function onAnswer(code as Number, data as Dictionary?) as Void {
        if (_phase == SENT || _phase == REFUSED) {
            return;
        }
        _call = null;
        _code = code;
        _triedAt = System.getTimer();
        if (code == 200) {
            Buzz.sent();
            enter(SENT);
        } else if (Bridge.mayWork(code)) {
            _mayHaveArrived = _mayHaveArrived || code != Communications.BLE_CONNECTION_UNAVAILABLE;
            WatchUi.requestUpdate();
        } else {
            Buzz.refused();
            enter(REFUSED);
        }
    }

    //! Back to the threads, past the one this was about.
    private function leave() as Void {
        _timer.stop();
        if (_phase == SENT) {
            _deck.sent(_card, _settles);
        }
        WatchUi.popView(WatchUi.SLIDE_IMMEDIATE);
        WatchUi.popView(WatchUi.SLIDE_RIGHT);
    }

    function go() as Void {
        if (_phase == GAVE_UP) {
            enter(SENDING);
            send();
        } else if (_phase == SENT || _phase == REFUSED) {
            leave();
        }
    }

    //! Once it has gone out it may have arrived, so BACK then leaves the thread and does not offer the choice again.
    function back() as Boolean {
        if (_phase == COUNTING) {
            return false;
        }
        leave();
        return true;
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        Draw.clear(dc);
        switch (_phase) {
            case COUNTING:
                var share = passed(_since) / COUNT_MS.toFloat();
                Draw.sweep(dc, share > 1 ? 1.0 : share, Draw.VIOLET);
                message(dc, _settles ? "Settles" : "Sends", Draw.LILAC, _settles ? _card.title : _words, "BACK stops it");
                break;
            case SENDING:
                Draw.sweep(dc, 1.0, Draw.VIOLET);
                message(dc, _code == 0 ? "Sending" : "Trying again", Draw.LILAC, _words, _code == 0 ? "" : Bridge.trouble(_code));
                break;
            case SENT:
                dc.drawBitmap(0, 0, _night);
                Draw.sweep(dc, 1.0, Draw.GREEN);
                Draw.check(dc, Draw.MID, 170, 4.0, Draw.FRESH);
                Draw.say(dc, Draw.MID, 262, _settles ? "Settled" : "Sent", Draw.bold(40), Draw.WHITE, Draw.CENTER);
                break;
            default:
                Draw.sweep(dc, 1.0, Draw.RED);
                message(dc, _mayHaveArrived ? "May have arrived" : "Not sent", Draw.ALARM, Bridge.trouble(_code), _phase == GAVE_UP ? "START tries again" : "");
        }
    }

    //! The words are what goes out, so they are set smaller until they are all there.
    private function message(dc as Graphics.Dc, head as String, color as Number, words as String, foot as String) as Void {
        Draw.say(dc, Draw.MID, 86, head, Draw.bold(29), color, Draw.CENTER);
        var column = new Column();
        for (var size = 36; size >= 21 && (size == 36 || column.short); size -= 5) {
            column = new Column().add(words, Draw.bold(size), size * 119 / 100, Draw.WHITE, 9, 0).fit(dc, 100, 290);
        }
        column.draw(dc);
        Draw.say(dc, Draw.MID, 326, foot, Draw.plain(25), Draw.QUIET, Draw.CENTER);
    }
}
