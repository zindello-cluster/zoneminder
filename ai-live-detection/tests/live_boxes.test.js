// The live boxes' WebSocket client (web/skins/classic/js/detections.js, subscribe; cluster-docs
// docs/zoneminder-live-boxes-websocket.md, step 3), on its own, with a fake WebSocket:
//   node ai-live-detection/tests/live_boxes.test.js
// It opens /zm/live/boxes on the page's own host (wss on https), subscribes to the camera with the
// token and the newest stamp it has; hands on the settings and each frame; a refusal or a drop is
// said, with no fallback, and tried again after 1, 2, 4, 8, then 15 s, asking only for what it
// missed; once back, the line clears; closed, it stays closed.
'use strict';
const assert = require('assert');

const sockets = [];
class FakeSocket {
  constructor(url) { this.url = url; this.sent = []; sockets.push(this); }
  send(text) { this.sent.push(JSON.parse(text)); }
  close() { this.closed = true; }
  open() { this.onopen(); }
  push(m) { this.onmessage({data: JSON.stringify(m)}); }
  end(code) { this.onclose({code: code}); }
}
const timers = [];
global.WebSocket = FakeSocket;
global.location = {protocol: 'https:', host: 'security.zindello.com.au'};
global.setTimeout = (fn, ms) => { timers.push({fn: fn, ms: ms}); return timers.length; };
global.clearTimeout = () => {};
const D = require('../../web/skins/classic/js/detections.js');

const got = {settings: [], frames: [], status: []};
let token = 'token-1';
const sub = D.subscribe(15, () => token, 0, {
  settings: (m) => got.settings.push(m),
  frame: (m) => got.frames.push(m),
  status: (why) => got.status.push(why),
});
let ws = sockets[0];
assert.strictEqual(ws.url, 'wss://security.zindello.com.au/zm/live/boxes');
ws.open();
assert.deepStrictEqual(ws.sent, [{subscribe: 15, token: 'token-1', since: 0}]);
ws.push({type: 'settings', mid: 15, interval: 0.2, boxes_default: true, live: true});
const PERSON = {label: 'person', confidence: 0.87, box: [0.41, 0.22, 0.48, 0.61], track: 12};
ws.push({type: 'frame', mid: 15, t: 1733291191.123456, boxes: [PERSON]});
assert.strictEqual(got.settings[0].interval, 0.2);
assert.deepStrictEqual(got.frames.map((f) => [f.t, f.boxes]), [[1733291191.123456, [PERSON]]]);

// Refused (the 5-minute check, or a token run out): said, tried again after 1 s with the token then.
ws.end(4403);
assert.deepStrictEqual(got.status, ['ZoneMinder refused the sign-in for the boxes']);
assert.strictEqual(timers[0].ms, 1000);
token = 'token-2';
timers[0].fn();
ws = sockets[1];
ws.end(1006);  // never opened
assert.strictEqual(got.status[1], 'the boxes can\'t be reached');
assert.strictEqual(timers[1].ms, 2000, 'then 2 s');
timers[1].fn();
ws = sockets[2];
ws.open();
assert.deepStrictEqual(ws.sent, [{subscribe: 15, token: 'token-2', since: 1733291191.123456}], 'only what it missed');
ws.push({type: 'frame', mid: 15, t: 1733291191.323456, boxes: [PERSON]});
assert.strictEqual(got.status[2], null, 'back: the line clears');
// The back-off doubles to 15 s.
for (const [i, want] of [[0, 1000], [1, 2000], [2, 4000], [3, 8000], [4, 15000], [5, 15000]].entries()) {
  sockets[sockets.length - 1].end(1006);
  assert.strictEqual(timers[timers.length - 1].ms, want[1], 'try ' + i);
  timers[timers.length - 1].fn();
}
// Closed on purpose: no more tries.
const n = timers.length;
sub.close();
assert.ok(sockets[sockets.length - 1].closed);
sockets[sockets.length - 1].end(1000);
assert.strictEqual(timers.length, n);
console.log('live boxes: subscribed, refusals and drops said and retried, closed for good');
