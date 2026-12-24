import Toybox.Communications;
import Toybox.Lang;
import Toybox.Math;
import Toybox.PersistedContent;
import Toybox.Time;

typedef Answered as Method(code as Number, data as Dictionary?) as Void;

//! One request to the bridge on the tailnet.
(:glance)
class Call {
    private var _answered as Answered;

    function initialize(answered as Answered) {
        _answered = answered;
    }

    function get(path as String) as Void {
        request(path, null, Communications.HTTP_REQUEST_METHOD_GET);
    }

    function post(path as String, body as Dictionary<Object, Object>) as Void {
        request(path, body, Communications.HTTP_REQUEST_METHOD_POST);
    }

    private function request(path as String, body as Dictionary<Object, Object>?, how as Communications.HttpRequestMethod) as Void {
        var headers = { "Authorization" => "Bearer " + BRIDGE_KEY } as Dictionary;
        if (body != null) {
            headers["Content-Type"] = Communications.REQUEST_CONTENT_TYPE_JSON;
        }
        Communications.makeWebRequest(BRIDGE_URL + "/v1/threads" + path, body, {
            :method => how,
            :headers => headers,
            :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_JSON
        }, method(:onAnswer));
    }

    function onAnswer(code as Number, data as Dictionary or String or PersistedContent.Iterator or Null) as Void {
        var body = data instanceof Dictionary ? data : null;
        // Garmin also says 404 when it reaches no server at all. The bridge's own 404 has a body.
        _answered.invoke(code == 404 && body == null ? Communications.NETWORK_REQUEST_TIMED_OUT : code, body);
    }
}

module Bridge {
    function path(machine as String, thread as String) as String {
        return "/" + machine + "/" + Communications.encodeURL(thread);
    }

    //! Names one press. The bridge does the same press only once, however often it is sent.
    function press() as String {
        return "w" + Time.now().value() + "x" + (Math.rand() & 0x7FFFFFFF);
    }

    //! Whether sending the same thing again can help.
    function mayWork(code as Number) as Boolean {
        return code < 0 || code >= 500;
    }

    function trouble(code as Number) as String {
        switch (code) {
            case Communications.BLE_CONNECTION_UNAVAILABLE:
                return "Phone not connected";
            case 401:
                return "Wrong watch key";
            case 403:
                return "Not allowed there";
            case 404:
                return "The thread is gone";
            case 409:
                return "The thread moved on";
            case 503:
                return "Its machine is not reached";
        }
        return "No contact";
    }
}
