// The live boxes' WebSocket client (web/skins/classic/js/detections.js, subscribe and
// liveBoxesToken; cluster-docs docs/zoneminder-live-boxes-websocket.md, step 3), on its own, with a
// fake WebSocket and a fake fetch:
//   node ai-live-detection/tests/live_boxes.test.js
// The token: a fresh short-lived one for the page's own user at each connection, from the fork's
// request with the page's own sign-in (its cookie), for that camera. The connection: /zm/live/boxes
// on the page's own host (wss on https), subscribed with the token and the newest stamp it has; the
// settings and each frame handed on; a refusal or a drop said, with no fallback, and tried again
// after 1, 2, 4, 8, then 15 s, asking only for what it missed; a working connection refused at a
// later check (its token run out) signed in again at once, without a word; once back, the line
// clears; closed, it stays closed.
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
const fetched = [];
let tokens = 0, fetchFails = false;
global.WebSocket = FakeSocket;
global.location = {protocol: 'https:', host: 'security.zindello.com.au', pathname: '/zm/index.php'};
global.setTimeout = (fn, ms) => { timers.push({fn: fn, ms: ms}); return timers.length; };
global.clearTimeout = () => {};
global.fetch = (url, opts) => {
  fetched.push([url, opts.credentials]);
  if (fetchFails) return Promise.resolve({ok: false, status: 500});
  tokens++;
  return Promise.resolve({ok: true, json: () => Promise.resolve({result: 'Ok', token: 'token-' + tokens, expires: 600})});
};
const D = require('../../web/skins/classic/js/detections.js');
const flush = () => new Promise((ok) => setImmediate(ok));
const last = () => sockets[sockets.length - 1];
const fire = async () => { timers[timers.length - 1].fn(); await flush(); };

(async () => {
  const got = {settings: [], frames: [], status: []};
  const sub = D.subscribe(15, D.liveBoxesToken, 0, {
    settings: (m) => got.settings.push(m),
    frame: (m) => got.frames.push(m),
    status: (why) => got.status.push(why),
  });
  await flush();
  // The token first: the fork's request, with the page's own sign-in, for the camera.
  assert.deepStrictEqual(fetched[0], ['/zm/index.php?view=request&request=detections&what=token&mid=15', 'same-origin']);
  assert.strictEqual(last().url, 'wss://security.zindello.com.au/zm/live/boxes');
  last().open();
  assert.deepStrictEqual(last().sent, [{subscribe: 15, token: 'token-1', since: 0}]);
  last().push({type: 'settings', mid: 15, interval: 0.2, boxes_default: true, live: true});
  const PERSON = {label: 'person', confidence: 0.87, box: [0.41, 0.22, 0.48, 0.61], track: 12};
  last().push({type: 'frame', mid: 15, t: 1733291191.123456, boxes: [PERSON]});
  assert.strictEqual(got.settings[0].interval, 0.2);
  assert.deepStrictEqual(got.frames.map((f) => [f.t, f.boxes]), [[1733291191.123456, [PERSON]]]);

  // Its token run out (refused at a later check, after it worked): signed in again at once, a new
  // token, nothing said.
  last().end(4403);
  assert.strictEqual(timers[timers.length - 1].ms, 0);
  await fire();
  assert.deepStrictEqual(got.status, [], 'nothing said');
  last().open();
  assert.deepStrictEqual(last().sent, [{subscribe: 15, token: 'token-2', since: 1733291191.123456}], 'a new token, only what it missed');

  // Refused before anything came (a fresh token refused: the user may no longer view the camera):
  // said, tried again after 1 s; never reached: then 2 s.
  last().end(4403);
  assert.deepStrictEqual(got.status, ['ZoneMinder refused the sign-in for the boxes']);
  assert.strictEqual(timers[timers.length - 1].ms, 1000);
  await fire();
  last().end(1006);
  assert.strictEqual(got.status[1], 'the boxes can\'t be reached');
  assert.strictEqual(timers[timers.length - 1].ms, 2000, 'then 2 s');
  // No token to be had: said, and tried again too.
  fetchFails = true;
  await fire();
  assert.strictEqual(got.status[2], 'the sign-in for the boxes failed');
  assert.strictEqual(timers[timers.length - 1].ms, 4000);
  fetchFails = false;
  await fire();
  last().open();
  last().push({type: 'frame', mid: 15, t: 1733291191.323456, boxes: [PERSON]});
  assert.strictEqual(got.status[3], null, 'back: the line clears');
  // The back-off doubles to 15 s.
  for (const [i, want] of [[0, 1000], [1, 2000], [2, 4000], [3, 8000], [4, 15000], [5, 15000]]) {
    last().end(1006);
    assert.strictEqual(timers[timers.length - 1].ms, want, 'try ' + i);
    await fire();
  }
  // Closed on purpose: no more tries.
  const n = timers.length;
  sub.close();
  assert.ok(last().closed);
  last().end(1000);
  assert.strictEqual(timers.length, n);
  console.log('live boxes: a short-lived token at each connection, refusals and drops said and retried, closed for good');
})().catch((e) => { console.error(e); process.exit(1); });
