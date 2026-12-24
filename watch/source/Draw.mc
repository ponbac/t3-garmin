import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Math;

//! Two colours, and everything between them.
typedef Blend as [Number, Number];

//! What every screen is drawn with: a violet night, the watch's own Roboto, and the ring around
//! the rim. Violet always means that it is the user's turn.
(:glance)
module Draw {
    const VIOLET = [0x9C8BFF, 0xDB6CFF] as Blend;
    const RED = [0xFF9A8A, 0xF2508A] as Blend;
    const GREEN = [0x62E6A0, 0x1FB5AE] as Blend;
    const BLUE = [0x54C2FF, 0x2F74DC] as Blend;
    const GREY = [0x7A7A96, 0x5C5C78] as Blend;
    const WHITE = 0xF4F4FA;
    const QUIET = 0xAAAAC4;
    const FAINT = 0x8080A0;
    const LILAC = 0xB9A5FF;
    const ALARM = 0xFF8A93;
    const FRESH = 0x5FE0A6;

    const MID = 195;
    const RING = 186;
    //! Text stays inside this, clear of the ring.
    const INSIDE = 173;

    const LEFT = Graphics.TEXT_JUSTIFY_LEFT;
    const CENTER = Graphics.TEXT_JUSTIFY_CENTER;

    //! A font's height is this much more than the size of its letters.
    const LINE = 1.172;

    var _fonts as Dictionary<String, Graphics.VectorFont> = {} as Dictionary<String, Graphics.VectorFont>;

    function font(face as String, size as Number) as Graphics.VectorFont {
        var key = face + size;
        var known = _fonts[key];
        if (known == null) {
            known = Graphics.getVectorFont({ :face => face, :size => size * LINE }) as Graphics.VectorFont;
            _fonts[key] = known;
        }
        return known;
    }

    function bold(size as Number) as Graphics.VectorFont {
        return font("RobotoCondensedBold", size);
    }

    function plain(size as Number) as Graphics.VectorFont {
        return font("RobotoRegular", size);
    }

    function narrow(size as Number) as Graphics.VectorFont {
        return font("RobotoCondensedRegular", size);
    }

    //! Text standing on a baseline.
    function say(dc as Graphics.Dc, x as Numeric, baseline as Numeric, text as String, face as Graphics.VectorFont, color as Number, justify as Graphics.TextJustification) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, baseline - Graphics.getFontAscent(face), face, text, justify);
    }

    //! How wide the round screen is, inside the ring, for a line between two heights.
    function room(top as Numeric, bottom as Numeric) as Number {
        var up = MID - top;
        var down = bottom - MID;
        var off = up > down ? up : down;
        return off >= INSIDE ? 0 : (2 * Math.sqrt(INSIDE * INSIDE - off * off)).toNumber();
    }

    function clear(dc as Graphics.Dc) as Void {
        dc.setColor(WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        dc.setAntiAlias(true);
    }

    function at(degrees as Numeric, radius as Numeric) as [Float, Float] {
        var angle = Math.toRadians(degrees);
        return [(MID + radius * Math.cos(angle)).toFloat(), (MID - radius * Math.sin(angle)).toFloat()];
    }

    function dot(dc as Graphics.Dc, place as [Float, Float], radius as Numeric, color as Number) as Void {
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.fillCircle(place[0], place[1], radius);
    }

    //! Clockwise from one whole degree to a smaller one, with round ends, from the first colour to the second.
    function arc(dc as Graphics.Dc, from as Number, to as Number, width as Number, blend as Blend) as Void {
        dc.setPenWidth(width);
        for (var angle = from; angle > to; angle -= 5) {
            var end = angle - 5 > to ? angle - 5 : to;
            dc.setColor(mix(blend, (from - angle) / (from - to).toFloat()), Graphics.COLOR_TRANSPARENT);
            // Each piece reaches under the one before it, so that no seam shows.
            dc.drawArc(MID, MID, RING, Graphics.ARC_COUNTER_CLOCKWISE, end, angle == from ? angle : angle + 1);
        }
        // A slanted arc comes out a little thinner than its width.
        dot(dc, at(from, RING), width / 2.0 - 1, blend[0]);
        dot(dc, at(to, RING), width / 2.0 - 1, blend[1]);
    }

    //! The map of where you are: one piece for each stop, clockwise from twelve. The chosen one is bright and wide.
    //! With no chosen one they are all bright.
    function ring(dc as Graphics.Dc, blends as Array<Blend>, chosen as Number?) as Void {
        var count = blends.size();
        if (count == 1) {
            circle(dc, chosen == null ? 6 : 11, blends[0]);
            return;
        }
        var step = 360.0 / count;
        var gap = count > 16 ? 5 : 7;
        for (var i = 0; i < count; i++) {
            var from = 90 - Math.round(i * step + gap / 2.0).toNumber();
            var to = 90 - Math.round((i + 1) * step - gap / 2.0).toNumber();
            var here = chosen != null && i == chosen;
            arc(dc, from, to, here ? 11 : 6, here || chosen == null ? blends[i] : dim(blends[i]));
        }
    }

    //! The whole ring. It goes to the second colour and back, so that it closes without a seam.
    function circle(dc as Graphics.Dc, width as Number, blend as Blend) as Void {
        arc(dc, 90, -90, width, blend);
        arc(dc, 270, 90, width, [blend[1], blend[0]]);
    }

    //! Fills clockwise from twelve as a share goes from 0 to 1.
    function sweep(dc as Graphics.Dc, share as Float, blend as Blend) as Void {
        circle(dc, 6, dim(blend));
        var end = (360 * share).toNumber();
        if (end >= 360) {
            circle(dc, 11, blend);
        } else if (end > 0) {
            arc(dc, 90, 90 - end, 11, [blend[0], mix(blend, share)]);
        }
    }

    function mix(blend as Blend, share as Float) as Number {
        var mixed = 0;
        for (var shift = 0; shift <= 16; shift += 8) {
            var a = (blend[0] >> shift) & 0xFF;
            var b = (blend[1] >> shift) & 0xFF;
            mixed |= (a + (b - a) * share).toNumber() << shift;
        }
        return mixed;
    }

    function dim(blend as Blend) as Blend {
        return [mix([0, blend[0]], 0.36), mix([0, blend[1]], 0.36)];
    }

    //! Words that go from one colour to the other, letter by letter.
    function sayBlend(dc as Graphics.Dc, x as Number, baseline as Number, text as String, face as Graphics.VectorFont, blend as Blend) as Void {
        for (var i = 0; i < text.length(); i++) {
            var before = i == 0 ? 0 : dc.getTextWidthInPixels(text.substring(0, i) as String, face);
            say(dc, x + before, baseline, text.substring(i, i + 1) as String, face, mix(blend, i / text.length().toFloat()), LEFT);
        }
    }

    function check(dc as Graphics.Dc, x as Numeric, y as Numeric, scale as Float, color as Number) as Void {
        var corners = [[x - 9 * scale, y], [x - 3 * scale, y + 6.5 * scale], [x + 9.5 * scale, y - 7 * scale]] as Array<[Float, Float]>;
        var width = Math.round(4.6 * scale).toNumber();
        dc.setColor(color, Graphics.COLOR_TRANSPARENT);
        dc.setPenWidth(width);
        dc.drawLine(corners[0][0], corners[0][1], corners[1][0], corners[1][1]);
        dc.drawLine(corners[1][0], corners[1][1], corners[2][0], corners[2][1]);
        for (var i = 0; i < corners.size(); i++) {
            dc.fillCircle(corners[i][0], corners[i][1], width / 2.0 - 0.3);
        }
    }
}
