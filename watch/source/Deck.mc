import Toybox.Application.Storage;
import Toybox.Lang;
import Toybox.System;
import Toybox.Time;

(:glance)
module State {
    function blend(state as String) as Blend {
        switch (state) {
            case "asks": return Draw.VIOLET;
            case "failed": return Draw.RED;
            case "woke":
            case "done": return Draw.GREEN;
            case "working":
            case "waiting": return Draw.BLUE;
        }
        return Draw.GREY;
    }

    function word(state as String) as String {
        switch (state) {
            case "asks": return "Asks you";
            case "failed": return "Failed";
            case "woke": return "Is back";
            case "done": return "Done";
            case "working": return "Working";
            case "waiting": return "Waiting";
        }
        return "Read";
    }

    //! The states that want the user to look.
    function calls(state as String) as Boolean {
        return state.equals("asks") || isNews(state);
    }

    //! The states that end when the user opens the thread.
    function isNews(state as String) as Boolean {
        return state.equals("failed") || state.equals("woke") || state.equals("done");
    }
}

//! One thread, as the bridge lists it.
(:glance)
class Card {
    var machine as String;
    var thread as String;
    var state as String;
    var title as String;
    var project as String;
    var since as Number;
    var text as String;
    //! Which question the text is, or null when it is none that the watch can answer.
    var asks as String?;

    function initialize(data as Dictionary) {
        machine = data["machine"] as String;
        thread = data["thread"] as String;
        state = data["state"] as String;
        title = data["title"] as String;
        project = data["project"] as String;
        since = data["since"] as Number;
        text = data["text"] as String;
        asks = data["asks"] as String?;
    }

    function blend() as Blend {
        return State.blend(state);
    }

    function calls() as Boolean {
        return State.calls(state);
    }

    function is(other as Card) as Boolean {
        return thread.equals(other.thread) && machine.equals(other.machine);
    }

    function age() as String {
        var minutes = (Time.now().value() - since) / 60;
        return minutes < 1 ? "now" : minutes < 60 ? minutes + " min" : minutes < 1440 ? minutes / 60 + " h" : minutes / 1440 + " d";
    }
}

//! The threads as last heard, kept so that the next look starts with them.
(:glance)
class Deck {
    var cards as Array<Card> = [] as Array<Card>;
    var away as Array<String> = [] as Array<String>;
    var more as Number = 0;
    //! When this was true, or null when nothing was ever heard.
    var heardAt as Number? = null;
    //! What the last try ended with, or null while the first one goes on.
    var code as Number? = null;
    private var _call as Call?;
    private var _askedAt as Number = 0;
    //! Whether the answer on its way was asked for before the last thing that was sent.
    private var _outdated as Boolean = false;
    private var _changed as Method() as Void;

    function initialize(changed as Method() as Void) {
        _changed = changed;
        var kept = Storage.getValue("deck") as Dictionary?;
        if (kept != null) {
            read(kept);
        }
    }

    private function read(data as Dictionary) as Void {
        var list = data["cards"] as Array<Dictionary>;
        var next = [] as Array<Card>;
        for (var i = 0; i < list.size(); i++) {
            next.add(new Card(list[i]));
        }
        cards = next;
        away = data["away"] as Array<String>;
        more = data["more"] as Number;
        heardAt = data["heardAt"] as Number;
    }

    function fetch() as Void {
        if (_call == null) {
            var call = new Call(method(:onDeck));
            _call = call;
            _askedAt = Time.now().value();
            call.get("");
        }
    }

    function onDeck(answer as Number, data as Dictionary?) as Void {
        _call = null;
        if (_outdated) {
            _outdated = false;
            fetch();
            return;
        }
        code = answer;
        if (answer == 200 && data != null) {
            // The watch's own clock, and from before a slow answer set out: the news is at least this new.
            data["heardAt"] = _askedAt;
            read(data);
            Storage.setValue("deck", data as Dictionary<Storage.KeyType, Storage.ValueType>);
        }
        _changed.invoke();
    }

    //! Whether the news is recent enough to go by.
    function isFresh() as Boolean {
        var heard = heardAt;
        return heard != null && Time.now().value() - heard <= 60;
    }

    //! Whether the news is old only because the answer is still on its way.
    function isChecking() as Boolean {
        return !isFresh() && (code == null || code == 200);
    }

    //! The line under the news: whatever makes it less than the whole truth, then the rest.
    function note() as String {
        if (!isFresh()) {
            return isChecking() ? "Checking" : "As of " + heardWhen();
        }
        var count = away.size();
        return count > 0 ? (count == 1 ? away[0] : count.toString()) + " offline" : "";
    }

    function noteColor() as Number {
        return isChecking() ? Draw.QUIET : Draw.ALARM;
    }

    private function heardWhen() as String {
        var info = Time.Gregorian.info(new Time.Moment(heardAt as Number), Time.FORMAT_SHORT);
        return info.hour.format("%02d") + ":" + info.min.format("%02d");
    }

    function indexOf(card as Card) as Number? {
        for (var i = 0; i < cards.size(); i++) {
            if (cards[i].is(card)) {
                return i;
            }
        }
        return null;
    }

    //! What was just sent shows at once. The next answer from the bridge has the last word.
    function expect(card as Card, leaves as Boolean) as Void {
        _outdated = _call != null;
        var index = indexOf(card);
        if (index == null) {
            return;
        }
        var known = cards[index];
        cards.remove(known);
        if (!leaves) {
            known.state = "working";
            known.since = Time.now().value();
            // Behind those that want something, which come first.
            cards.add(known);
        }
    }

    function blends() as Array<Blend> {
        var blends = [] as Array<Blend>;
        for (var i = 0; i < cards.size(); i++) {
            blends.add(cards[i].blend());
        }
        return blends;
    }

    //! The deck in a few words, most pressing first: a number, what it counts, and its colours.
    function counts() as Array<[Number, String, Blend]> {
        var groups = [
            [["asks"], "asks you", "ask you"],
            [["failed"], "failed", "failed"],
            [["done", "woke"], "done", "done"],
            [["working", "waiting"], "working", "working"]
        ] as Array<[Array<String>, String, String]>;
        var counts = [] as Array<[Number, String, Blend]>;
        for (var i = 0; i < groups.size(); i++) {
            var count = 0;
            for (var j = 0; j < cards.size(); j++) {
                count += groups[i][0].indexOf(cards[j].state) >= 0 ? 1 : 0;
            }
            if (count > 0) {
                counts.add([count, count == 1 ? groups[i][1] : groups[i][2], State.blend(groups[i][0][0])]);
            }
        }
        return counts;
    }

    function isQuiet() as Boolean {
        return cards.size() == 0 || !cards[0].calls();
    }

    //! What to say when nothing wants the user. Only the whole truth may be "All quiet".
    function quiet() as String {
        if (!isFresh()) {
            return isChecking() ? "Checking" : "No contact";
        }
        return away.size() > 0 ? "Quiet so far" : "All quiet";
    }
}
