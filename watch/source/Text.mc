import Toybox.Graphics;
import Toybox.Lang;

//! Hands out a text line by line, each as wide as asked for. The watch stops an app that computes for long, so the text
//! is taken apart only once, and `rewind` starts over.
(:glance)
class Flow {
    private var _words as Array<String> = [] as Array<String>;
    private var _next as Number = 0;
    //! How much of the next word is in the lines before.
    private var _used as Number = 0;
    private var _face as Graphics.VectorFont;

    //! Line breaks in the text are words of their own.
    function initialize(text as String, face as Graphics.VectorFont) {
        _face = face;
        var lines = split(text, "\n");
        for (var i = 0; i < lines.size(); i++) {
            if (i > 0) {
                _words.add("\n");
            }
            _words.addAll(split(lines[i], " "));
        }
        _words.removeAll("");
    }

    private function split(text as String, by as String) as Array<String> {
        var parts = [] as Array<String>;
        var rest = text;
        for (var at = rest.find(by); at != null; at = rest.find(by)) {
            parts.add(rest.substring(0, at) as String);
            rest = rest.substring(at + 1, null) as String;
        }
        parts.add(rest);
        return parts;
    }

    function rewind() as Void {
        _next = 0;
        _used = 0;
    }

    function ended() as Boolean {
        return _next >= _words.size();
    }

    //! Whether the next line starts a new paragraph. Asking moves on to it.
    function breaks() as Boolean {
        var from = _next;
        while (!ended() && _words[_next].equals("\n")) {
            _next++;
        }
        return _next > from;
    }

    function line(dc as Graphics.Dc, width as Number) as String {
        var line = "";
        var used = 0;
        var space = dc.getTextWidthInPixels(" ", _face);
        while (!ended() && !_words[_next].equals("\n")) {
            var word = _words[_next].substring(_used, null) as String;
            var wide = dc.getTextWidthInPixels(word, _face);
            if (used + wide > width) {
                if (used > 0) {
                    return line;
                }
                // A path or an address longer than the line goes on in the next one.
                var head = cut(dc, word, width, "");
                _used += head.length();
                return head;
            }
            line += word + " ";
            used += wide + space;
            _next++;
            _used = 0;
        }
        return line;
    }

    //! The last line there is room for. It says so when more follows.
    function lastLine(dc as Graphics.Dc, width as Number) as String {
        var last = line(dc, width);
        return ended() ? last : cut(dc, last, width, "…");
    }

    //! As much of the text as there is room for, and `end` after it. At least one letter, or a word would never end.
    private function cut(dc as Graphics.Dc, text as String, width as Number, end as String) as String {
        var length = 1;
        var most = text.length();
        while (length < most) {
            var middle = (length + most + 1) / 2;
            if (dc.getTextWidthInPixels((text.substring(0, middle) as String) + end, _face) <= width) {
                length = middle;
            } else {
                most = middle - 1;
            }
        }
        while (end.length() > 0 && length > 1 && " ".equals(text.substring(length - 1, length))) {
            length--;
        }
        return (text.substring(0, length) as String) + end;
    }
}

//! Texts under each other in the middle of the round screen. Every line is as wide as the glass is there.
class Column {
    private var _pieces as Array<[Flow, Graphics.VectorFont, Number, Number, Number, Number]> = [] as Array<[Flow, Graphics.VectorFont, Number, Number, Number, Number]>;
    private var _lines as Array<[String, Number, Number]> = [] as Array<[String, Number, Number]>;

    //! Whether the last text is not all there.
    var short as Boolean = false;
    //! Whether one of the others is not, or nothing of the last one is.
    var shortBefore as Boolean = false;

    //! `most` is the most lines it may take, `gap` the space above it.
    function add(text as String, face as Graphics.VectorFont, height as Number, color as Number, most as Number, gap as Number) as Column {
        if (text.length() > 0) {
            _pieces.add([new Flow(text, face), face, height, color, most, gap]);
        }
        return self;
    }

    //! Lays the texts out between two heights, and centres them there.
    function fit(dc as Graphics.Dc, top as Number, bottom as Number) as Column {
        var end = place(dc, top, bottom);
        // Lines get wider towards the middle, so a text that moves there may need fewer of them.
        for (var tries = 0; tries < 3; tries++) {
            var from = top + (bottom - end) / 2;
            var next = place(dc, from, bottom) - from + top;
            if (next == end) {
                break;
            }
            end = next;
        }
        return self;
    }

    function lines() as Number {
        return _lines.size();
    }

    private function place(dc as Graphics.Dc, top as Number, bottom as Number) as Number {
        var y = top;
        _lines = [] as Array<[String, Number, Number]>;
        short = false;
        shortBefore = false;
        for (var i = 0; i < _pieces.size(); i++) {
            var piece = _pieces[i];
            var height = piece[2];
            var flow = piece[0];
            flow.rewind();
            y += i == 0 ? 0 : piece[5];
            for (var n = 1; !flow.ended(); n++) {
                if (n > piece[4] || y + height > bottom) {
                    var isLast = i == _pieces.size() - 1;
                    short = isLast;
                    shortBefore = shortBefore || !isLast || n == 1;
                    break;
                }
                if (flow.breaks() && n > 1) {
                    y += 10;
                }
                var last = n == piece[4] || y + 2 * height > bottom;
                var width = Draw.room(y, y + height);
                _lines.add([last ? flow.lastLine(dc, width) : flow.line(dc, width), y + height * 77 / 100, i]);
                y += height;
            }
        }
        return y;
    }

    function draw(dc as Graphics.Dc) as Void {
        for (var i = 0; i < _lines.size(); i++) {
            var piece = _pieces[_lines[i][2]];
            Draw.say(dc, Draw.MID, _lines[i][1], trimmed(_lines[i][0]), piece[1], piece[3], Draw.CENTER);
        }
    }

    private function trimmed(line as String) as String {
        var length = line.length();
        return length > 0 && " ".equals(line.substring(length - 1, length)) ? line.substring(0, length - 1) as String : line;
    }
}

//! A longer text in pages, for reading: the lines start at the same edge.
module Pages {
    const TOP = 84;
    const BOTTOM = 308;
    const LEFT = 64;
    const HEIGHT = 32;
    const PARAGRAPH = 12;

    function face() as Graphics.VectorFont {
        return Draw.narrow(28);
    }

    function of(dc as Graphics.Dc, text as String) as Array<Array<[String, Number]>> {
        var flow = new Flow(text, face());
        var pages = [] as Array<Array<[String, Number]>>;
        while (!flow.ended()) {
            var lines = [] as Array<[String, Number]>;
            var y = TOP;
            while (!flow.ended()) {
                if (flow.breaks() && lines.size() > 0) {
                    y += PARAGRAPH;
                }
                if (y + HEIGHT > BOTTOM) {
                    break;
                }
                lines.add([flow.line(dc, Draw.MID + Draw.room(y, y + HEIGHT) / 2 - LEFT), y + HEIGHT * 77 / 100]);
                y += HEIGHT;
            }
            pages.add(lines);
        }
        return pages;
    }
}
