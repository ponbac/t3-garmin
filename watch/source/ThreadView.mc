import Toybox.Graphics;
import Toybox.Lang;
import Toybox.WatchUi;

//! One thing the user can press START on.
class Choice {
    var label as String;
    var note as String;
    var best as Boolean;
    //! Whether it ends the list and is not one of the things to choose between.
    var isEnd as Boolean;

    function initialize(label as String, note as String, best as Boolean, isEnd as Boolean) {
        self.label = label;
        self.note = note;
        self.best = best;
        self.isEnd = isEnd;
    }
}

//! A page is there to be read, so its part of the ring has no colour.
const PAGE = [0xD8D8EC, 0xB0B0CC] as Blend;

//! A stop in a thread: a page to read, or a choice.
typedef Stop as Array<[String, Number]> or String or Choice;

//! One thread as a single line of stops: first what it says, then what can be answered. DOWN always goes on.
//! A question with several parts asks one at a time, and nothing is sent before the last.
class ThreadView extends StopsView {
    private var _card as Card;
    //! The question the user has read on the card already.
    private var _read as String?;
    private var _deck as DeckView;
    private var _path as String;
    //! Whether T3 knows that the user has seen the news.
    private var _opened as Boolean = false;
    private var _code as Number? = null;
    private var _page as Dictionary? = null;
    private var _question as Number = 0;
    private var _picks as Array<Array<Number>> = [] as Array<Array<Number>>;
    private var _stops as Array<Stop>? = null;
    private var _firstChoice as Number = 0;
    private var _at as Number = 0;
    //! Whether the choice on the screen has words that did not fit. Nobody picks what they cannot read.
    private var _isCut as Boolean = false;

    function initialize(card as Card, read as String?, deck as DeckView) {
        StopsView.initialize();
        _card = card;
        _read = read;
        _deck = deck;
        _path = Bridge.path(card.machine, card.thread);
        fetch();
    }

    private function fetch() as Void {
        _code = null;
        new Call(method(:onPage)).get(_path);
    }

    function onPage(code as Number, data as Dictionary?) as Void {
        _code = code;
        if (code == 200 && data != null) {
            _page = data;
            _card = new Card(data);
        }
        WatchUi.requestUpdate();
    }

    //! Read on the wrist is read everywhere, once it is on the screen. If it fails, the thread only stays unread.
    private function open() as Void {
        if (!_opened && State.isNews(_card.state)) {
            _opened = true;
            _deck.read(_card);
            new Call(method(:onOpened)).post(_path + "/open", { "request" => Bridge.press(), "at" => (_page as Dictionary)["at"] as String });
        }
    }

    function onOpened(code as Number, data as Dictionary?) as Void {}

    private function ask() as Dictionary? {
        return (_page as Dictionary)["ask"] as Dictionary?;
    }

    private function questions() as Array<Dictionary> {
        var ask = ask();
        return ask == null ? [] as Array<Dictionary> : ask["questions"] as Array<Dictionary>;
    }

    private function isMany() as Boolean {
        return questions().size() > 0 && questions()[_question]["many"] as Boolean;
    }

    //! Whether T3 takes what is picked for the question on the screen as an answer.
    private function isEnough() as Boolean {
        var count = picks().size();
        return count >= questions()[_question]["least"] as Number || (count == 0 && questions()[_question]["optional"] as Boolean);
    }

    //! Short texts are set large on one page. Longer ones get pages to read.
    private function addText(dc as Graphics.Dc, stops as Array<Stop>, text as String) as Void {
        if (text.length() == 0) {
            return;
        }
        if (!large(text).fit(dc, 80, 310).short) {
            stops.add(text);
            return;
        }
        var pages = Pages.of(dc, text);
        for (var i = 0; i < pages.size(); i++) {
            stops.add(pages[i]);
        }
    }

    private function large(text as String) as Column {
        return new Column().add(text, Draw.bold(34), 40, Draw.WHITE, 5, 0);
    }

    private function lay(dc as Graphics.Dc) as Array<Stop> {
        var page = _page as Dictionary;
        var stops = [] as Array<Stop>;
        addText(dc, stops, page["text"] as String);
        var asked = questions();
        if (asked.size() > 0) {
            var question = asked[_question];
            addText(dc, stops, question["text"] as String);
            _firstChoice = stops.size();
            var options = question["options"] as Array<Dictionary>;
            for (var i = 0; i < options.size(); i++) {
                stops.add(new Choice(options[i]["label"] as String, options[i]["note"] as String, options[i]["best"] as Boolean, false));
            }
            if (isMany()) {
                stops.add(new Choice("Done", "", false, true));
            }
        } else {
            var replies = page["replies"] as Array<String>;
            if (stops.size() + replies.size() == 0 && !(page["settles"] as Boolean)) {
                stops.add("Nothing to read here yet");
            }
            _firstChoice = stops.size();
            for (var i = 0; i < replies.size(); i++) {
                stops.add(new Choice(replies[i], "", false, false));
            }
            if (page["settles"] as Boolean) {
                stops.add(new Choice("Settle", "Takes the thread off the list", false, true));
            }
        }
        return stops;
    }

    private function blends(stops as Array<Stop>) as Array<Blend> {
        var blends = [] as Array<Blend>;
        for (var i = 0; i < stops.size(); i++) {
            blends.add(!(stops[i] instanceof Choice) ? PAGE : isPicked(i) ? Draw.GREEN : Draw.VIOLET);
        }
        return blends;
    }

    function step(by as Number) as Void {
        var stops = _stops;
        if (stops != null && _at + by >= 0 && _at + by < stops.size()) {
            _at += by;
            WatchUi.requestUpdate();
        }
    }

    function go() as Void {
        var stops = _stops;
        if (stops == null) {
            if (_code != null && _code != 200) {
                fetch();
                WatchUi.requestUpdate();
            }
            return;
        }
        if (_at < _firstChoice) {
            // A message may be left unread. A question is read to its end before it is answered.
            var skips = questions().size() == 0 && _firstChoice < stops.size();
            step(skips ? _firstChoice - _at : 1);
        } else if (_isCut) {
            Buzz.refused();
        } else {
            choose(stops, _at - _firstChoice);
            WatchUi.requestUpdate();
        }
    }

    private function choose(stops as Array<Stop>, index as Number) as Void {
        var choice = stops[_at] as Choice;
        if (questions().size() == 0) {
            var body = { "run" => (_page as Dictionary)["run"] } as Dictionary<Object, Object>;
            if (!choice.isEnd) {
                body["text"] = choice.label;
            }
            send(_path + (choice.isEnd ? "/settle" : "/reply"), body, choice.label, choice.isEnd);
            return;
        }
        if (isMany() && !choice.isEnd) {
            // What was picked after this question may not go with the new answer.
            _picks = _picks.slice(0, _question + 1);
            var picked = picks();
            if (picked.indexOf(index) >= 0) {
                picked.remove(index);
            } else {
                picked.add(index);
            }
            return;
        }
        if (!isMany()) {
            _picks = _picks.slice(0, _question);
            _picks.add([index]);
        } else if (!isEnough()) {
            Buzz.refused();
            return;
        }
        if (_question < questions().size() - 1) {
            turnTo(_question + 1);
        } else {
            var ask = ask() as Dictionary;
            // A subagent's question shows on the thread it works for, but is answered where it was asked.
            var path = Bridge.path(_card.machine, ask["thread"] as String) + "/answer";
            send(path, { "ask" => ask["id"] as String, "picks" => _picks }, said(), false);
        }
    }

    //! What is picked for the question on the screen.
    private function picks() as Array<Number> {
        while (_picks.size() <= _question) {
            _picks.add([] as Array<Number>);
        }
        return _picks[_question];
    }

    private function isPicked(stop as Number) as Boolean {
        return isMany() && picks().indexOf(stop - _firstChoice) >= 0;
    }

    private function turnTo(question as Number) as Void {
        _question = question;
        _stops = null;
        _at = 0;
    }

    //! The picked options in words, one line for each question.
    private function said() as String {
        var said = "";
        for (var i = 0; i < _picks.size(); i++) {
            var options = questions()[i]["options"] as Array<Dictionary>;
            var line = "";
            for (var j = 0; j < _picks[i].size(); j++) {
                line += (j == 0 ? "" : " + ") + (options[_picks[i][j]]["label"] as String);
            }
            said += (i == 0 ? "" : "\n") + (line.equals("") ? "None" : line);
        }
        return said;
    }

    private function send(path as String, body as Dictionary<Object, Object>, words as String, settles as Boolean) as Void {
        var view = new SendView(path, body, words, settles, _card, _deck);
        WatchUi.pushView(view, new StopsDelegate(view), WatchUi.SLIDE_LEFT);
    }

    //! Steps back to the question before, then out.
    function back() as Boolean {
        if (_question == 0) {
            return false;
        }
        turnTo(_question - 1);
        WatchUi.requestUpdate();
        return true;
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        Draw.clear(dc);
        if (_page == null) {
            drawNothing(dc);
            return;
        }
        var stops = _stops;
        if (stops == null) {
            stops = lay(dc);
            _stops = stops;
            // A question that was read on its card is one step up from the first answer. The agent may ask another now.
            var ask = ask();
            var isRead = ask != null && (ask["id"] as String).equals(_read);
            _at = isRead ? _firstChoice : 0;
        }
        open();
        Draw.ring(dc, blends(stops), _at);
        var stop = stops[_at];
        if (stop instanceof Choice) {
            drawChoice(dc, stops, stop);
        } else {
            drawText(dc, stops, stop);
        }
    }

    private function drawNothing(dc as Graphics.Dc) as Void {
        Draw.ring(dc, [_card.blend()], null);
        var code = _code;
        new Column()
            .add(_card.title, Draw.bold(34), 40, code == null ? Draw.QUIET : Draw.WHITE, 3, 0)
            .add(code == null ? "" : Bridge.trouble(code), Draw.plain(26), 32, Draw.ALARM, 2, 10)
            .add(code == null ? "" : "START tries again", Draw.plain(26), 32, Draw.QUIET, 1, 4)
            .fit(dc, 80, 310).draw(dc);
    }

    private function drawText(dc as Graphics.Dc, stops as Array<Stop>, stop as Array<[String, Number]> or String) as Void {
        var count = questions().size();
        head(dc, count > 1 ? "Question " + (_question + 1) + " of " + count : count == 1 ? "Question" : _card.title, count > 0 ? Draw.LILAC : Draw.QUIET);
        if (stop instanceof String) {
            large(stop).fit(dc, 80, 310).draw(dc);
        } else {
            for (var i = 0; i < stop.size(); i++) {
                Draw.say(dc, Pages.LEFT, stop[i][1], stop[i][0], Pages.face(), Draw.WHITE, Draw.LEFT);
            }
        }
        if (_at + 1 == _firstChoice && _at + 1 < stops.size()) {
            foot(dc, count > 0 ? "START answers" : "START replies");
        }
    }

    private function head(dc as Graphics.Dc, text as String, color as Number) as Void {
        new Column().add(text, Draw.narrow(24), 28, color, 1, 0).fit(dc, 50, 78).draw(dc);
    }

    private function foot(dc as Graphics.Dc, text as String) as Void {
        new Column().add(text, Draw.narrow(24), 28, Draw.FAINT, 1, 0).fit(dc, 314, 342).draw(dc);
    }

    //! The chosen one in the middle, with its neighbours in sight above and below it unless it needs their room. A long
    //! one is set smaller until its label is all there, and its note if that can be.
    private function drawChoice(dc as Graphics.Dc, stops as Array<Stop>, choice as Choice) as Void {
        _isCut = false;
        var column = describe(choice, 38, 26).fit(dc, 88, 304);
        if (column.short || column.shortBefore) {
            column = describe(choice, 34, 26).fit(dc, 88, 304);
        }
        if (column.short || column.shortBefore) {
            var sizes = [[34, 26], [30, 23], [25, 21]] as Array<[Number, Number]>;
            for (var i = 0; i < sizes.size() && (i == 0 || column.short || column.shortBefore); i++) {
                column = describe(choice, sizes[i][0], sizes[i][1]).fit(dc, 48, 342);
            }
            _isCut = choice.note.length() > 0 ? column.shortBefore : column.short;
            if (_isCut) {
                column = describe(choice, 25, 21).fit(dc, 48, 342);
            }
            column.draw(dc);
            return;
        }
        column.draw(dc);
        if (_at > 0) {
            var before = stops[_at - 1];
            head(dc, before instanceof Choice ? before.label : questions().size() > 0 ? "Question" : "Message", Draw.FAINT);
        }
        if (_at + 1 < stops.size()) {
            foot(dc, (stops[_at + 1] as Choice).label);
        }
    }

    private function describe(choice as Choice, size as Number, noteSize as Number) as Column {
        var column = new Column();
        var note = choice.note;
        if (_isCut) {
            column.add("Too long here", Draw.plain(24), 31, Draw.ALARM, 1, 0);
        } else if (isPicked(_at)) {
            column.add("Picked", Draw.plain(24), 31, Draw.FRESH, 1, 0);
        } else if (choice.best) {
            column.add("Recommended", Draw.plain(24), 31, Draw.LILAC, 1, 0);
        } else if (isMany()) {
            if (choice.isEnd) {
                note = isEnough() ? (picks().size() == 0 ? "None" : picks().size().toString()) + " picked" : "Pick at least " + (questions()[_question]["least"] as Number);
            } else {
                column.add("START picks it", Draw.plain(24), 31, Draw.QUIET, 1, 0);
            }
        }
        return column
            .add(choice.label, Draw.bold(size), size * 113 / 100, Draw.WHITE, 12, 0)
            .add(note, Draw.narrow(noteSize), noteSize * 119 / 100, Draw.QUIET, 12, 8);
    }
}
