<?php
//
// zindello-cluster: live detection's boxes, for the event and watch pages
// (external-security.zindello.com.au/docs/live-detection.md, "The viewer").
//
// ?request=detections&what=event&eid=N    every stored frame of the event, and its exact start
// ?request=detections&what=live&mid=N&since=T   the camera's frames after T (seconds since the epoch)
// ?request=detections&what=token&mid=N    a short-lived ZoneMinder access token for the signed-in
//                                         page's own user, for the live boxes' WebSocket
//
// The token (cluster-docs docs/zoneminder-live-boxes-websocket.md, step 3; the owner, 4 December
// 2026: "the fork gives a signed-in page a short-lived token for its own user"): ZoneMinder's pages
// hold their sign-in as a session and an auth hash, and the live sidecar checks a viewer with
// ZoneMinder's API, which takes an access token. So a page signed in by its session, and only such
// a page (a request carrying a token or an auth hash of its own is refused, so no token makes
// another), may have one: its own user's, the same kind the API's login gives (signed with
// ZM_AUTH_HASH_SECRET, type access), but for ZM_LIVE_BOXES_TOKEN_SECONDS (10 minutes) rather than
// ZM_AUTH_HASH_TTL's hours. Only for a camera the user may view, though the token is the user's.
// The page asks for a fresh one at each connection; the sidecar checks it at once and every 5
// minutes, and a connection whose token has run out is refused and opened again with a new one.
//
// Behind ZoneMinder's own sign-in (index.php refuses any request without a user) and the same
// permission checks as the video it goes with: the event's canView, the camera's canView. The rows
// come from the `detector` database beside ZoneMinder's, written by the live sidecar; their times
// are UTC DATETIME(6), turned into seconds since the epoch by arithmetic, so no session time zone
// touches them. A frame with no row had no boxes. A box stored marked `ignored` (wholly inside an
// Inactive zone that lists its type) is never drawn, so it's left out here, and a frame with nothing
// left is left out too (includes/detection_frames.php; cluster-docs O564). The sampling interval is
// the camera's Analysis FPS (O553).
//
ini_set('display_errors', '');

require_once('includes/Event.php');
require_once('includes/Monitor.php');
require_once('includes/detection_frames.php');

define('ZM_DETECTIONS_DB', 'detector');
define('ZM_DETECTIONS_MAX_FRAMES', 20000);
define('ZM_LIVE_BOXES_TOKEN_SECONDS', 600);

function detections_settings($monitor_id) {
  $row = dbFetchOne('SELECT boxes_default, live FROM `'.ZM_DETECTIONS_DB.'`.detector_settings WHERE monitor_id=?', false, array($monitor_id));
  return array(
    'interval'      => detection_interval($monitor_id),
    'boxes_default' => $row ? (bool)$row['boxes_default'] : true,
    'live'          => $row ? (bool)$row['live'] : false,
  );
}

// Rows as [{t: seconds since the epoch (float), boxes: [...]}], oldest first, only the boxes drawn.
function detections_frames($sql, $params) {
  return detection_frames_shown(dbFetchAll($sql, false, $params));
}

// A ZoneMinder local-time DATETIME (whole seconds, or with a fraction once the seed has widened
// Events.StartDateTime) as seconds since the epoch, to the microsecond, and as a UTC DATETIME(6).
function detections_local_time($s) {
  $tz = new DateTimeZone(date_default_timezone_get());
  $d = DateTime::createFromFormat(strpos($s, '.') === false ? 'Y-m-d H:i:s' : 'Y-m-d H:i:s.u', $s, $tz);
  if (!$d) return null;
  $utc = clone $d;
  $utc->setTimezone(new DateTimeZone('UTC'));
  return array('epoch' => floatval($d->format('U.u')), 'utc' => $utc->format('Y-m-d H:i:s.u'));
}

$what = isset($_REQUEST['what']) ? $_REQUEST['what'] : '';

if ($what == 'event') {
  $eid = validInt($_REQUEST['eid']);
  $Event = new ZM\Event($eid);
  if (!$Event->Id() or !$Event->canView()) {
    ajaxError('Not found');
    return;
  }
  $start = detections_local_time($Event->StartDateTime());
  if (!$start) {
    ajaxError('The event has no start time');
    return;
  }
  $end = $Event->EndDateTime() ? detections_local_time($Event->EndDateTime()) : null;
  if ($end) {
    // Whole seconds in Events: take the second through.
    $end_utc = $end['utc'];
    $end_utc = (new DateTime($end_utc, new DateTimeZone('UTC')))->modify('+1 second')->format('Y-m-d H:i:s.u');
  } else {
    $end_utc = gmdate('Y-m-d H:i:s').'.999999';
  }
  $settings = detections_settings($Event->MonitorId());
  $frames = detections_frames(
    'SELECT TIMESTAMPDIFF(MICROSECOND, \'1970-01-01 00:00:00\', frame_time) AS us, boxes FROM `'.ZM_DETECTIONS_DB.'`.detector_frames '.
    'WHERE monitor_id=? AND frame_time >= ? AND frame_time < ? ORDER BY frame_time LIMIT '.ZM_DETECTIONS_MAX_FRAMES,
    array($Event->MonitorId(), $start['utc'], $end_utc));
  ajaxResponse(array(
    'video_start'   => $start['epoch'],
    'exact'         => strpos($Event->StartDateTime(), '.') !== false,
    'interval'      => $settings['interval'],
    'boxes_default' => $settings['boxes_default'],
    'frames'        => $frames,
  ));
  return;
}

if ($what == 'live') {
  $mid = validInt($_REQUEST['mid']);
  $Monitor = ZM\Monitor::find_one(array('Id' => $mid));
  if (!$Monitor or !$Monitor->canView()) {
    ajaxError('Not found');
    return;
  }
  $since = isset($_REQUEST['since']) ? floatval($_REQUEST['since']) : 0;
  if ($since <= 0) $since = microtime(true) - 5;  // the last few seconds, then only what's new
  $since_utc = gmdate('Y-m-d H:i:s', intval(floor($since))).sprintf('.%06d', intval(round(($since - floor($since)) * 1000000)));
  $settings = detections_settings($mid);
  $frames = detections_frames(
    'SELECT TIMESTAMPDIFF(MICROSECOND, \'1970-01-01 00:00:00\', frame_time) AS us, boxes FROM `'.ZM_DETECTIONS_DB.'`.detector_frames '.
    'WHERE monitor_id=? AND frame_time > ? ORDER BY frame_time LIMIT 200',
    array($mid, $since_utc));
  ajaxResponse(array(
    'interval'      => $settings['interval'],
    'boxes_default' => $settings['boxes_default'],
    'live'          => $settings['live'],
    'frames'        => $frames,
  ));
  return;
}

if ($what == 'token') {
  global $user;
  if (!empty($_REQUEST['token']) or !empty($_REQUEST['auth']) or !empty($_REQUEST['user'])
      or !empty($_REQUEST['username']) or !empty($_REQUEST['pass']) or !empty($_REQUEST['password'])) {
    ajaxError('Only a page signed in to ZoneMinder may have a token here');
    return;
  }
  $mid = validInt($_REQUEST['mid']);
  $Monitor = ZM\Monitor::find_one(array('Id' => $mid));
  if (!$Monitor or !$Monitor->canView()) {
    ajaxError('Not found');
    return;
  }
  if (!ZM_OPT_USE_AUTH) {
    ajaxResponse(array('token' => '', 'expires' => 0));  // nothing to sign in to
    return;
  }
  if (!$user or !authHashSecretIsSet()) {
    ajaxError('No token can be made');
    return;
  }
  $issued = time();
  $token = \Firebase\JWT\JWT::encode(array(
    'iss'  => 'ZoneMinder',
    'iat'  => $issued,
    'exp'  => $issued + ZM_LIVE_BOXES_TOKEN_SECONDS,
    'user' => $user->Username(),
    'type' => 'access',
  ), ZM_AUTH_HASH_SECRET, 'HS256');
  ajaxResponse(array('token' => $token, 'expires' => ZM_LIVE_BOXES_TOKEN_SECONDS));
  return;
}

ajaxError('what: event, live or token');
