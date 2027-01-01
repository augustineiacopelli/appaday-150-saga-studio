// === STUDIO:EXPORT BEGIN ===
// Saga Studio, Day 150, Phase 6: Build game.
//
// The Game stage writes the project out as a game that stands on its own, in two forms:
//   one file   <slug>.html: player.css in a style element, the five engines inline in contract order, the bundle as an
//              application/json script, then player.js. It opens from disk with no network and nothing beside it.
//   a folder   <slug>-game.zip holding <slug>/index.html (the player and the bundle inline, the five engines loaded from the
//              files beside it), the five engine files, bundle.json, the Day 149 story manifest and a README. Upload the
//              folder to any static host (GitHub Pages included) and it is a web game. JSZip comes from cdnjs; when it cannot
//              be reached the same files download one by one instead, as Day 149's game kit does.
//
//   a Pi pack  <slug>-retropie.zip holding the one file game.html, install.sh, the Ports launcher <slug>.sh and a README. Run
//              install.sh on a Raspberry Pi with RetroPie and the game appears under Ports in EmulationStation, played full
//              screen in Chromium with a game controller (the player reads the Gamepad API). Select plus Start quits.
// What a game is comes from Day 149's Day 150 contract: the five engine files in load order (render, audio, world, battle,
// story) and the Final bundle, nothing from any forge, no Kit, no network, no key. The player (player/player.js) is the
// same file Test Play runs in its frame, so what was tested is what ships.
//
// The gate: every forge stage Final and none stale, and the unresolved drawer empty (nothing blocking, nothing owed, every
// check actually run). Both forms recheck each engine's sha256 against the game kit table (STUDIO_ENGINE_FILES) and the
// player's against core/player-text.js before anything is written; a mismatch stops the build and names the file.
//
// DECISION, byte for byte: the one file inlines every engine exactly as the game kit holds it. No engine, player.js or
// player.css contains a closing script or style tag or any non ASCII character, and vendor.js asserts both permanently.
// The bundle is the only text escaped: '<', '>' and '&' as <, > and &, and every non ASCII character as
// \uXXXX, which leaves the JSON's meaning unchanged and the file pure ASCII.
// DECISION, the bundle hash: the one file names it in a comment; the folder's engine-story.js carries it on the
// '/* Bundle hash <hex> */' line under its header, exactly as Day 149's Final writes it. The sha256 rule ignores that line.
// DECISION, the bundle written is the one in memory with kit.contentHash stamped on a copy, so building changes nothing in
// the project and marks nothing dirty. Both outputs are deterministic: the same project builds the same bytes. The one stamp
// that would vary, the manifest's exportedAt, takes the project's last saved time, as do the zip's entry dates.
// Needs core/pipeline.js, core/unresolved.js, core/testplay.js, core/engine-text.js and core/player-text.js. Plain ES5.
(function () {
  'use strict';
  var Kit = window.Kit, Studio = window.Studio, U = Kit.util;
  if (!Studio || !Studio.pipeline) throw new Error('Studio export: core/pipeline.js must load first.');
  var B = Studio.build = {};
  B.VERSION = '1.0.0';
  B.JSZIP_URL = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
  B.LOAD_ORDER = ['render', 'audio', 'world', 'battle', 'story'];
  var FORGE_STAGES = ['charter', 'art', 'world', 'story'];
  // Closing tags are built from parts, so this file can itself be inlined into a page (a test harness does) without ending
  // the script element it sits in.
  var END_SCRIPT = '<' + '/script>', END_STYLE = '<' + '/style>';

  function bundle() { return Kit.bundle.current(); }
  function engineFiles() { return (window.STUDIO_ENGINE_FILES || []).slice(); }
  function noHashLine(s) { return String(s).replace(/^\/\* Bundle hash [0-9a-f]+ \*\/\n/m, ''); }
  function kb(n) { return n < 1024 ? n + ' bytes' : n < 1048576 ? Math.round(n / 1024) + ' KB' : (n / 1048576).toFixed(1) + ' MB'; }
  function bytes(s) { try { return new TextEncoder().encode(s).length; } catch (e) { return String(s).length; } }
  // ASCII for HTML text: anything outside ASCII becomes a numeric character reference.
  function asciiHtml(s) { return U.esc(String(s == null ? '' : s)).replace(/[^\x00-\x7f]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  // JSON that is safe inside a script element and pure ASCII. Every escaped character can only sit inside a JSON string.
  B.scriptJson = function (value) {
    return JSON.stringify(value).replace(/[<>&\u007f-\uffff]/g, function (c) { return '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4); });
  };

  // ---------------------------------------------------------------- the gate
  // Every requirement with whether it holds, in the order the Game panel lists them.
  B.requirements = function (b) {
    b = b || bundle();
    var P = Studio.pipeline, out = [];
    FORGE_STAGES.forEach(function (id) {
      var s = b ? P.stateOf(id, b) : null, ok = !!s && s.final && !s.stale.length;
      out.push({ key: id, label: P.LABEL[id] + ' is Final', ok: ok,
        why: !s ? 'No project is open.' : s.stale.length ? s.stale[0] : s.final ? null : 'Mark the ' + P.LABEL[id] + ' stage Final.' });
    });
    var sum = b && Studio.unresolved ? Studio.unresolved.summary(b) : null;
    out.push({ key: 'unresolved', label: 'Nothing unresolved', ok: !!sum && sum.empty,
      why: !sum ? 'The unresolved drawer is not loaded.' : sum.empty ? null : sum.pending ? 'Some checks have not run yet. Open the unresolved drawer to run them.' : (sum.blocking + sum.owed + sum.failed) + ' unresolved. Open the drawer to fix them.' });
    return out;
  };
  // Null when the project can be built, else the first reason it cannot.
  B.blocked = function (b) {
    b = b || bundle();
    if (!b) return 'No project is open.';
    var miss = B.requirements(b).filter(function (r) { return !r.ok; })[0];
    if (miss) return miss.why || miss.label;
    if (Studio.testplay) { var tp = Studio.testplay.blocked(b); if (tp) return tp; }
    return null;
  };

  // True when the one thing in the way is a stage check that has not run on the project as it is (the drawer's 'unchecked'):
  // every stage Final and current, nothing blocking, nothing owed, nothing failed. The Build buttons run the checks first then.
  B.onlyUnchecked = function (b) {
    b = b || bundle();
    if (!b || !Studio.unresolved) return false;
    var req = B.requirements(b), sum = Studio.unresolved.summary(b);
    if (req.some(function (r) { return !r.ok && r.key !== 'unresolved'; })) return false;
    if (Studio.testplay && Studio.testplay.blocked(b)) return false;
    return !sum.empty && sum.pending > 0 && !sum.blocking && !sum.owed && !sum.failed;
  };
  // Runs the unrun checks when they are all that stands in the way, then resolves; otherwise resolves at once.
  B.ensureChecked = function () {
    if (!B.onlyUnchecked()) return Promise.resolve(false);
    return Studio.unresolved.runStoryChecks().then(function () { try { Kit.rerender(); } catch (e) { /* the panel repaints on its next render */ } return true; });
  };

  // ---------------------------------------------------------------- the parts, each checked
  // The five engines in load order, each against the sha256 the game kit table holds. Throws naming every file that fails.
  B.engines = function () {
    var text = window.STUDIO_ENGINE_TEXT || {}, table = engineFiles(), bad = [];
    var order = table.map(function (f) { return f.key; });
    if (order.join() !== B.LOAD_ORDER.join()) throw new Error('The game kit lists its engines out of the contract order (' + order.join(', ') + ').');
    var out = table.map(function (f) {
      var t = text[f.key];
      if (typeof t !== 'string' || !t) { bad.push(f.file + ' (missing)'); return null; }
      if (U.sha256(noHashLine(t)) !== f.sha256) bad.push(f.file + ' (its sha256 is not the one in the game kit)');
      if (/<\/script/i.test(t) || /[^\x00-\x7f]/.test(t)) bad.push(f.file + ' (it cannot be inlined byte for byte)');
      return { key: f.key, file: f.file, global: f.global, owner: f.owner, version: f.version, sha256: f.sha256, text: t };
    });
    if (bad.length) throw new Error('Build game stopped: ' + bad.join('; ') + '.');
    return out;
  };
  // player.js and player.css, against the sha256 core/player-text.js was derived with.
  B.player = function () {
    var P = window.STUDIO_PLAYER_TEXT;
    if (!P || typeof P.js !== 'string' || typeof P.css !== 'string') throw new Error('Build game stopped: core/player-text.js is not loaded.');
    var bad = [];
    if (U.sha256(P.js) !== P.sha256.js) bad.push('player.js');
    if (U.sha256(P.css) !== P.sha256.css) bad.push('player.css');
    if (/<\/script/i.test(P.js) || /<\/style/i.test(P.css)) bad.push('the player (a closing tag inside it)');
    if (bad.length) throw new Error('Build game stopped: ' + bad.join(', ') + ' does not match its sha256.');
    return { js: P.js, css: P.css, sha256: { js: P.sha256.js, css: P.sha256.css } };
  };
  // The bundle as written: a copy of the one in memory with its content hash stamped.
  B.bundleOut = function (b) {
    b = b || bundle();
    var copy = JSON.parse(JSON.stringify(b)), hash = Kit.bundle.hash(b);
    copy.kit.contentHash = hash;
    return { value: copy, hash: hash, text: JSON.stringify(copy, null, 2) };
  };
  // Day 149's Final manifest for this bundle, built by the Story forge itself (with its stage live, the way Mark stage Final
  // runs it). Its day150 block is the contract; a manifest without one means the story is not proven, and nothing is built.
  B.manifest = function (b, hash) {
    var st = Studio.stages.story, api = st && st.api;
    if (!api || typeof api.manifest !== 'function') throw new Error('Build game stopped: the Story stage is not loaded.');
    var prev = Studio.stage, hop = prev !== 'story', m = null, err = null;
    if (hop) Studio.enter('story');
    try { m = api.manifest(b, hash); } catch (e) { err = e; }
    if (hop && prev) Studio.enter(prev);
    if (err) throw new Error('Build game stopped: the story manifest failed: ' + (err.message || String(err)));
    if (!m || !m.day150) throw new Error('Build game stopped: the story checks have not proven a path to an ending.');
    if (m.unresolved && m.unresolved.length) throw new Error('Build game stopped: the story manifest lists ' + m.unresolved.length + ' unresolved ID' + (m.unresolved.length === 1 ? '' : 's') + '.');
    return m;
  };

  // ---------------------------------------------------------------- the page
  // mode 'single' inlines the engines; mode 'folder' loads them from the files beside index.html.
  B.page = function (o) {
    var title = asciiHtml(o.title);
    var head = [
      '<!doctype html>',
      '<html lang="en">',
      '<head>',
      '<meta charset="utf-8">',
      '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">',
      '<meta name="theme-color" content="#07070c">',
      '<meta name="generator" content="Saga Studio ' + B.VERSION + ' (AppADay 150)">',
      '<title>' + title + '</title>',
      '<meta name="description" content="' + title + ', a role playing game built with Saga Studio.">',
      '<style>',
      o.player.css + END_STYLE,
      '</head>',
      '<body>',
      '<!-- ' + title + '. Built with Saga Studio (AppADay 150, https://augustineiacopelli.github.io/appaday/).',
      '     Bundle hash ' + o.hash + '. Engines, in load order, with the sha256 of each (any Bundle hash line removed):',
      o.engines.map(function (e) { return '       ' + e.file + ' ' + e.sha256; }).join('\n'),
      '     The game is this page: the player, the five engines and the bundle. It needs nothing else, not even a network. -->'
    ];
    var eng = o.mode === 'single'
      ? o.engines.map(function (e) { return '<script>\n' + e.text + END_SCRIPT; })
      : o.engines.map(function (e) { return '<script src="' + e.file + '">' + END_SCRIPT; });
    return head.concat(eng, [
      '<script type="application/json" id="saga-bundle">' + B.scriptJson(o.bundle) + END_SCRIPT,
      '<script>\n' + o.player.js + END_SCRIPT,
      '</body>',
      '</html>',
      ''
    ]).join('\n');
  };
  // engine-story.js as the folder ships it: the bundle hash on its own line under the header, as Day 149's Final writes it.
  B.storyWithHash = function (text, hash) {
    var t = noHashLine(text), at = t.indexOf('*/\n');
    return at < 0 ? t : t.slice(0, at + 3) + '/* Bundle hash ' + hash + ' */\n' + t.slice(at + 3);
  };

  function readme(o) {
    var t = String(o.title || 'Untitled Saga').replace(/[^\x00-\x7f]/g, '?');
    return [
      '# ' + t,
      '',
      'A role playing game built with Saga Studio (AppADay 150).',
      '',
      '## Playing it',
      '',
      'Open `index.html` in a browser. Everything the game needs is in this folder, and it runs with no network.',
      'On a computer: arrows or WASD to walk, Enter, Space or Z to act, Escape or X to go back, M for the menu. On a phone the touch pad appears.',
      '',
      'To put it on the web, upload the contents of this folder to any static host. On GitHub Pages: make a repository, add',
      'these files at its root, and turn on Pages for the main branch.',
      '',
      'Saves live in the browser that plays the game, under keys named after the game. The save menu can download a save',
      'file and the title screen can load one back, which is the way to move a save between browsers or devices.',
      '',
      '## What is here',
      '',
      '| File | What it is |',
      '| --- | --- |',
      '| `index.html` | The player and the game bundle. It loads the five engines below, in this order. |',
      o.engines.map(function (e) { return '| `' + e.file + '` | ' + e.global + ', from AppADay ' + e.owner + ', version ' + e.version + '. sha256 `' + e.sha256 + '` |'; }).join('\n'),
      '| `bundle.json` | The Saga Bundle. Import it into Saga Studio to keep working on the game. |',
      '| `' + o.manifestName + '` | The Story forge manifest. Its `day150` block is the contract this game runs on. |',
      '',
      'Bundle hash `' + o.hash + '`. Each engine sha256 is taken over the file with any `/* Bundle hash ... */` line removed.',
      '',
      'Saga Studio: https://augustineiacopelli.github.io/appaday-150-saga-studio/',
      ''
    ].join('\n');
  }

  // ---------------------------------------------------------------- building (no download)
  // The date a build carries (the manifest's exportedAt, every zip entry): the project's last saved time, so the same project
  // builds the same bytes. A project with no usable time gets the day Build game shipped.
  function buildDate(b) {
    var d = new Date(b && b.kit && b.kit.updatedAt || 0);
    return isNaN(d.getTime()) || d.getTime() <= 0 ? new Date(Date.UTC(2026, 9, 4)) : d;
  }
  // Everything both forms share, checked. Throws with the reason when the gate is shut or a part fails its check.
  B.prepare = function (b) {
    b = b || bundle();
    var why = B.blocked(b);
    if (why) throw new Error('Build game is not ready. ' + why);
    var engines = B.engines(), player = B.player(), out = B.bundleOut(b), slug = Kit.bundle.slug(b);
    var manifest = B.manifest(b, out.hash);
    var order = (manifest.day150.loadOrder || []).join();
    if (order !== engines.map(function (e) { return e.file; }).join()) throw new Error('Build game stopped: the story manifest asks for the engines in a different order (' + order + ').');
    // Day 149 stamps exportedAt with the time of the call. A build stamps the project's own last saved time instead, the same
    // date the zip's entries carry, so the same project builds the same manifest.
    manifest.exportedAt = buildDate(b).toISOString();
    var pins = {};
    (manifest.day150.engines || []).forEach(function (f) { pins[f.file] = f.sha256; });
    var drift = engines.filter(function (e) { return pins[e.file] !== e.sha256; }).map(function (e) { return e.file; });
    if (drift.length) throw new Error('Build game stopped: the story manifest pins a different sha256 for ' + drift.join(', ') + '.');
    return { bundle: b, out: out, slug: slug, title: b.kit && b.kit.title || 'Untitled Saga', engines: engines, player: player, manifest: manifest,
      manifestName: slug + '-story-manifest.json' };
  };
  // The one file: {name, text, bytes, hash}.
  B.buildSingle = function (b) {
    var p = B.prepare(b);
    var text = B.page({ mode: 'single', title: p.title, hash: p.out.hash, engines: p.engines, player: p.player, bundle: p.out.value });
    return { name: p.slug + '.html', text: text, bytes: bytes(text), hash: p.out.hash };
  };
  // The folder: {folder, name, hash, files [{path, name, text, mime}]}, index.html first.
  B.buildFolder = function (b) {
    var p = B.prepare(b);
    var files = [{ path: 'index.html', text: B.page({ mode: 'folder', title: p.title, hash: p.out.hash, engines: p.engines, player: p.player, bundle: p.out.value }), mime: 'text/html' }];
    p.engines.forEach(function (e) { files.push({ path: e.file, text: e.key === 'story' ? B.storyWithHash(e.text, p.out.hash) : e.text, mime: 'text/javascript' }); });
    files.push({ path: 'bundle.json', text: p.out.text, mime: 'application/json' });
    files.push({ path: p.manifestName, text: JSON.stringify(p.manifest, null, 2), mime: 'application/json' });
    files.push({ path: 'README.md', text: readme({ title: p.title, hash: p.out.hash, engines: p.engines, manifestName: p.manifestName }), mime: 'text/markdown' });
    // A file downloaded on its own carries the game's slug, so two games' files never collide in a downloads folder.
    files.forEach(function (f) { f.name = f.path === 'index.html' ? p.slug + '.html' : f.path === 'bundle.json' ? p.slug + '-bundle.json' : f.path === 'README.md' ? p.slug + '-README.md' : f.path; });
    return { folder: p.slug, name: p.slug + '-game.zip', hash: p.out.hash, files: files, date: buildDate(p.bundle) };
  };

  // ---------------------------------------------------------------- JSZip, on demand
  // ---------------------------------------------------------------- the Raspberry Pi pack
  // Plain ASCII shell with LF line ends, so it runs on the Pi whatever machine built the zip. The launcher and the installer
  // read only the game's slug and title, both made safe for a shell before they are written.
  function shSafe(t) { return String(t == null ? '' : t).replace(/[^A-Za-z0-9 ._-]/g, '').replace(/\s+/g, ' ').trim() || 'game'; }
  function sh(lines) { return lines.join('\n') + '\n'; }
  // PI:LAUNCHER BEGIN (written by tools/pi/embed.js from tools/pi/launcher.sh; edit that file)
  var PI_LAUNCHER = [
    '#!/bin/bash',
    '# __TITLE__: RetroPie Ports launcher. Built with Saga Studio (AppADay 150).',
    '# Plays game.html full screen in Chromium. Every joystick on the Pi works, with the buttons set up in EmulationStation.',
    '# Hold Select and Start together to quit. What happened last time is in /tmp/__SLUG__.log',
    'SELF="$(readlink -f "$0")"',
    'GAME="$HOME/RetroPie/roms/ports/__SLUG__/game.html"',
    'PLAY="$HOME/RetroPie/roms/ports/__SLUG__/play.html"',
    'LOG="/tmp/__SLUG__.log"',
    'BROWSER="$(command -v chromium-browser || command -v chromium)"',
    '',
    '# Second half: runs inside the X screen, where the real screen size is known. There is no window manager to stretch the',
    '# window, so the browser is told the size.',
    'if [ "$1" = "--inside" ]; then',
    '  SIZE="$(xrandr 2>/dev/null | sed -n \'s/.*current \\([0-9]*\\) x \\([0-9]*\\).*/\\1,\\2/p\' | head -1)"',
    '  [ -n "$SIZE" ] || SIZE="$(cat /sys/class/graphics/fb0/virtual_size 2>/dev/null)"',
    '  [ -n "$SIZE" ] || SIZE="1280,720"',
    '  echo "Screen $SIZE"',
    '  xset s off -dpms 2>/dev/null',
    '  exec "$BROWSER" --kiosk --noerrdialogs --disable-infobars --disable-session-crashed-bubble --no-first-run --autoplay-policy=no-user-gesture-required --disable-features=Translate --user-data-dir="$HOME/.config/__SLUG__-chromium" --window-position=0,0 --window-size="$SIZE" $SAGA_FLAGS "file://$PLAY#retropie"',
    'fi',
    '',
    'if [ -z "$BROWSER" ] || [ ! -f "$GAME" ]; then',
    '  echo "Cannot start __TITLE__: Chromium or game.html is missing. Run install.sh again."',
    '  sleep 6',
    '  exit 1',
    'fi',
    '',
    '# The joystick reader. It makes play.html (the game plus a few lines that take the joystick from here instead of from the',
    '# browser), sends every press to the game, and closes the game on Select plus Start.',
    'rm -f "$PLAY"',
    'python3 - "$GAME" "$PLAY" >"$LOG" 2>&1 <<\'PY\' &',
    'import array, fcntl, glob, json, os, queue, select, struct, subprocess, sys, threading, time',
    'import xml.etree.ElementTree as ET',
    'from http.server import BaseHTTPRequestHandler, HTTPServer',
    'from socketserver import ThreadingMixIn',
    '',
    'GAME, PLAY = sys.argv[1], sys.argv[2]',
    'DEV = os.environ.get("SAGA_JS", "/dev/input/js*")',
    'SYS = os.environ.get("SAGA_SYS", "/sys/class/input")',
    'CFG = [os.path.expanduser("~/.emulationstation/es_input.cfg"), "/etc/emulationstation/es_input.cfg", "/opt/retropie/configs/all/emulationstation/es_input.cfg"]',
    'WANT = ("up", "down", "left", "right", "a", "b", "start", "select")',
    '# Used for a joystick EmulationStation has no entry for.',
    'USUAL = {"up": [("axis", 1, -1), ("hat", 0, 1)], "down": [("axis", 1, 1), ("hat", 0, 4)], "left": [("axis", 0, -1), ("hat", 0, 8)], "right": [("axis", 0, 1), ("hat", 0, 2)],',
    '         "a": [("button", 0, 1)], "b": [("button", 1, 1)], "start": [("button", 7, 1), ("button", 9, 1)], "select": [("button", 6, 1), ("button", 8, 1)]}',
    '',
    'def say(*a):',
    '    print(*a)',
    '    sys.stdout.flush()',
    '',
    'def layouts():',
    '    out = []',
    '    for path in CFG:',
    '        try:',
    '            root = ET.parse(path).getroot()',
    '        except Exception:',
    '            continue',
    '        for c in root.iter("inputConfig"):',
    '            g = (c.get("deviceGUID") or "").lower()',
    '            if c.get("type") != "joystick" or len(g) < 32:',
    '                continue',
    '            m = {}',
    '            for i in c.iter("input"):',
    '                n = i.get("name")',
    '                if n in WANT:',
    '                    try:',
    '                        m.setdefault(n, []).append((i.get("type"), int(i.get("id")), int(i.get("value"))))',
    '                    except (TypeError, ValueError):',
    '                        pass',
    '            if m:',
    '                out.append((g[10:12] + g[8:10], g[18:20] + g[16:18], g[26:28] + g[24:26], m))',
    '    return out',
    '',
    'def layout_for(ids):',
    '    known = layouts()',
    '    for full in (True, False):',
    '        for v, p, ver, m in known:',
    '            if v == ids[0] and p == ids[1] and (ver == ids[2] or not full):',
    '                return m, "EmulationStation layout"',
    '    return USUAL, "usual layout"',
    '',
    'def read(path):',
    '    try:',
    '        with open(path) as f:',
    '            return f.read().strip()',
    '    except Exception:',
    '        return ""',
    '',
    'class Pad:',
    '    def __init__(self, path):',
    '        self.path = path',
    '        self.fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK)',
    '        base = os.path.join(SYS, os.path.basename(path), "device")',
    '        ids = [read(os.path.join(base, "id", k)).lower() for k in ("vendor", "product", "version")]',
    '        self.map, how = layout_for(ids)',
    '        # The kernel numbers a hat after the sticks; EmulationStation counts hats on their own.',
    '        codes = []',
    '        try:',
    '            n = array.array("B", [0])',
    '            fcntl.ioctl(self.fd, 0x80016A11, n, True)',
    '            b = array.array("B", [0] * 64)',
    '            fcntl.ioctl(self.fd, 0x80406A32, b, True)',
    '            codes = list(b[:n[0]])',
    '        except Exception:',
    '            codes = list(range(8))',
    '        self.sticks = [i for i, c in enumerate(codes) if not 0x10 <= c <= 0x17]',
    '        self.hats = dict((c - 0x10, i) for i, c in enumerate(codes) if 0x10 <= c <= 0x17)',
    '        self.buttons, self.axes = {}, {}',
    '        say(path, read(os.path.join(base, "name")), ":".join(ids), how)',
    '',
    '    def feed(self):',
    '        data = os.read(self.fd, 8 * 64)',
    '        if not data:',
    '            raise OSError("gone")',
    '        for k in range(0, len(data) - 7, 8):',
    '            t, v, kind, n = struct.unpack("IhBB", data[k:k + 8])',
    '            first = kind & 0x80',
    '            kind &= 0x7F',
    '            if kind == 1:',
    '                self.buttons[n] = bool(v) and not first',
    '            elif kind == 2:',
    '                self.axes[n] = 0 if first else v',
    '',
    '    def on(self, name):',
    '        for kind, i, v in self.map.get(name, []):',
    '            if kind == "button" and self.buttons.get(i):',
    '                return True',
    '            if kind == "axis" and i < len(self.sticks) and self.axes.get(self.sticks[i], 0) * (1 if v > 0 else -1) > 16000:',
    '                return True',
    '            if kind == "hat":',
    '                x, y = self.axes.get(self.hats.get(2 * i, -1), 0), self.axes.get(self.hats.get(2 * i + 1, -1), 0)',
    '                if (v & 1 and y < -16000) or (v & 4 and y > 16000) or (v & 8 and x < -16000) or (v & 2 and x > 16000):',
    '                    return True',
    '        return False',
    '',
    'listeners, state, lock = [], [], threading.Lock()',
    '',
    'class Feed(BaseHTTPRequestHandler):',
    '    def do_GET(self):',
    '        q = queue.Queue()',
    '        with lock:',
    '            listeners.append(q)',
    '            q.put(list(state))',
    '        try:',
    '            self.send_response(200)',
    '            self.send_header("Content-Type", "text/event-stream")',
    '            self.send_header("Cache-Control", "no-cache")',
    '            self.send_header("Access-Control-Allow-Origin", "*")',
    '            self.end_headers()',
    '            self.wfile.write(b"retry: 500\\n\\n")',
    '            while True:',
    '                try:',
    '                    m = "data: " + json.dumps(q.get(timeout=5)) + "\\n\\n"',
    '                except queue.Empty:',
    '                    m = ": still here\\n\\n"',
    '                self.wfile.write(m.encode())',
    '                self.wfile.flush()',
    '        except Exception:',
    '            pass',
    '        finally:',
    '            with lock:',
    '                if q in listeners:',
    '                    listeners.remove(q)',
    '    def log_message(self, *a):',
    '        pass',
    '',
    'class Server(ThreadingMixIn, HTTPServer):',
    '    daemon_threads = True',
    '',
    'server = Server(("127.0.0.1", 0), Feed)',
    'threading.Thread(target=server.serve_forever, daemon=True).start()',
    '',
    'HEAD = """<script>(function(){var on=[],at={up:12,down:13,left:14,right:15,a:0,b:1,start:9,select:8};',
    'function pad(){var b=[],i;for(i=0;i<17;i++)b.push({pressed:false,touched:false,value:0});on.forEach(function(n){var x=b[at[n]];if(x){x.pressed=x.touched=true;x.value=1;}});',
    'return{id:"RetroPie joystick",index:0,connected:true,mapping:"standard",axes:[0,0,0,0],buttons:b,timestamp:Date.now()};}',
    'try{Object.defineProperty(navigator,"getGamepads",{configurable:true,value:function(){return[pad()];}});}catch(e){}',
    'var s=new EventSource("http://127.0.0.1:PORT/");s.onmessage=function(e){try{on=JSON.parse(e.data);}catch(x){on=[];}};s.onerror=function(){on=[];};})();<\/script>""".replace("PORT", str(server.server_port))',
    'with open(GAME, encoding="utf-8") as f:',
    '    page = f.read()',
    'cut = page.find("<head>")',
    'cut = cut + 6 if cut >= 0 else 0',
    'with open(PLAY + ".new", "w", encoding="utf-8") as f:',
    '    f.write(page[:cut] + HEAD + page[cut:])',
    'os.rename(PLAY + ".new", PLAY)',
    'say("ready on port", server.server_port)',
    '',
    'pads, scan = {}, 0',
    'while True:',
    '    if time.time() > scan:',
    '        scan = time.time() + 2',
    '        for p in sorted(glob.glob(DEV)):',
    '            if p not in pads:',
    '                try:',
    '                    pads[p] = Pad(p)',
    '                except Exception as e:',
    '                    say(p, "cannot be read:", e)',
    '                    pads[p] = None',
    '        for p in list(pads):',
    '            if not os.path.exists(p):',
    '                del pads[p]',
    '    live = dict((x.fd, x) for x in pads.values() if x)',
    '    if live:',
    '        for fd in select.select(list(live), [], [], 1)[0]:',
    '            try:',
    '                live[fd].feed()',
    '            except BlockingIOError:',
    '                pass',
    '            except OSError:',
    '                os.close(fd)',
    '                del pads[live[fd].path]',
    '    else:',
    '        time.sleep(1)',
    '    now = [n for n in WANT if any(x and x.on(n) for x in pads.values())]',
    '    if now != state:',
    '        with lock:',
    '            state[:] = now',
    '            for q in listeners:',
    '                q.put(list(now))',
    '    if any(x and x.on("select") and x.on("start") for x in pads.values()):',
    '        say("Select and Start: closing the game")',
    '        subprocess.call(["pkill", "-f", "file://" + PLAY])',
    '        break',
    'PY',
    'READER=$!',
    'for i in $(seq 1 100); do [ -f "$PLAY" ] && break; sleep 0.1; done',
    'if [ ! -f "$PLAY" ]; then echo "The joystick reader did not start, so the game opens without it." >>"$LOG"; cp "$GAME" "$PLAY"; fi',
    '',
    'if [ -n "$DISPLAY" ] || [ -n "$WAYLAND_DISPLAY" ]; then',
    '  /bin/bash "$SELF" --inside >>"$LOG" 2>&1',
    'else',
    '  VT="$(fgconsole 2>/dev/null || echo 1)"',
    '  xinit /bin/bash "$SELF" --inside -- :0 -nocursor "vt$VT" >>"$LOG" 2>&1',
    'fi',
    'kill "$READER" 2>/dev/null',
    'rm -f "$PLAY"',
    'exit 0'
  ];
  // PI:LAUNCHER END
  B.piLauncher = function (slug, title) {
    return sh(PI_LAUNCHER.map(function (l) { return l.split('__SLUG__').join(slug).split('__TITLE__').join(title); }));
  };
  B.piInstaller = function (slug, title) {
    return sh([
      '#!/bin/bash',
      '# Installs ' + title + ' on a Raspberry Pi running RetroPie. Run it from the folder it came in: bash install.sh',
      'set -e',
      'HERE="$(cd "$(dirname "$0")" && pwd)"',
      'PORTS="$HOME/RetroPie/roms/ports"',
      'if [ ! -d "$HOME/RetroPie" ]; then echo "No RetroPie folder found for this user. Run this as the user that runs EmulationStation."; exit 1; fi',
      'need=""',
      'command -v chromium-browser >/dev/null 2>&1 || command -v chromium >/dev/null 2>&1 || need="$need chromium-browser"',
      'command -v xinit >/dev/null 2>&1 || need="$need xserver-xorg xinit x11-xserver-utils"',
      'if [ -n "$need" ]; then',
      '  echo "The game needs:$need"',
      '  read -r -p "Install them now with apt (needs internet and sudo)? [y/N] " a',
      '  if [ "$a" = "y" ] || [ "$a" = "Y" ]; then',
      '    sudo apt-get update',
      '    sudo apt-get install -y $need || sudo apt-get install -y ${need//chromium-browser/chromium}',
      '  else',
      '    echo "Skipped. Install them yourself, then run this script again."',
      '    exit 1',
      '  fi',
      'fi',
      '# Let a program started from EmulationStation open its own X screen.',
      'if [ ! -f /etc/X11/Xwrapper.config ] || ! grep -q "^allowed_users=anybody" /etc/X11/Xwrapper.config; then',
      '  printf "allowed_users=anybody\\nneeds_root_rights=yes\\n" | sudo tee /etc/X11/Xwrapper.config >/dev/null',
      'fi',
      'NEW=1; [ -f "$PORTS/' + slug + '.sh" ] && NEW=0',
      'mkdir -p "$PORTS/' + slug + '"',
      'cp "$HERE/game.html" "$PORTS/' + slug + '/game.html"',
      'cp "$HERE/' + slug + '.sh" "$PORTS/' + slug + '.sh"',
      'chmod +x "$PORTS/' + slug + '.sh"',
      'echo',
      'if [ "$NEW" = 1 ]; then',
      '  echo "Installed. Restart EmulationStation (Start menu, Quit, Restart EmulationStation), then open Ports and choose ' + slug + '."',
      'else',
      '  echo "Updated. Saves are kept, and nothing needs restarting: open Ports and choose ' + slug + '."',
      'fi'
    ]);
  };
  B.piReadme = function (o) {
    return sh([
      o.title.toUpperCase() + ' ON A RASPBERRY PI (RETROPIE)',
      '',
      'This folder was built by Saga Studio (AppADay 150). The game is the single file game.html. It needs no network.',
      'Bundle hash ' + o.hash,
      '',
      'WHAT YOU NEED',
      'A Raspberry Pi with RetroPie, a USB or Bluetooth game controller that EmulationStation already works with, and internet',
      'for the first install only (to fetch Chromium). A Pi 3 plays it but loads slowly; a Pi 4 or Pi 5 is comfortable.',
      '',
      'INSTALL',
      '1. Copy this whole folder to the Pi. Easiest is the RetroPie share on your network (\\\\retropie\\ or the Pi\'s IP address),',
      '   or a USB stick. Put it anywhere, for example in the home folder.',
      '2. On the Pi open a terminal (Start menu, Quit, Quit to Command Line, or SSH from another computer): ssh pi@<the Pi IP address>',
      '3. Go to the folder and run the installer:',
      '     cd ' + o.folder,
      '     bash install.sh',
      '   It installs Chromium and a small X server if they are missing (it asks first), puts game.html in',
      '   ~/RetroPie/roms/ports/' + o.slug + '/ and the launcher ' + o.slug + '.sh in ~/RetroPie/roms/ports/.',
      '4. Restart EmulationStation: Start menu, Quit, Restart EmulationStation.',
      '5. Open Ports and start ' + o.slug + '.',
      '',
      'PLAYING WITH THE CONTROLLER',
      'D pad or left stick: move and choose. A (bottom button on most pads): confirm and talk. B (right button): back.',
      'Start: the game menu. Hold Select and Start together to quit back to EmulationStation.',
      'The buttons are the ones you set up in EmulationStation, and every joystick plugged into the Pi works.',
      'A keyboard works too: arrow keys, Enter, Escape, M. Ctrl+Shift+Q also quits.',
      '',
      'IF IT DOES NOT START',
      '* The screen flashes and returns to the menu: run the launcher by hand to see the message: bash ~/RetroPie/roms/ports/' + o.slug + '.sh',
      '* "Cannot open display" or "no screens found": run  sudo dpkg-reconfigure x11-common  and choose Anybody, then try again.',
      '* Chromium is not found: the package is chromium-browser on RetroPie 4.8 and older Raspberry Pi OS, and chromium on newer',
      '  Raspberry Pi OS. Install whichever your system offers with apt.',
      '* The controller does nothing or the buttons are mixed up: set it up again in EmulationStation (Start menu, Configure',
      '  Input), then start the game again. The file /tmp/' + o.slug + '.log lists the joysticks the game found.',
      '* Slow or choppy on a Pi 3: close other programs, and keep the Pi cool. A Pi 4 or newer is recommended.',
      '* No sound: set the Pi audio output in raspi-config (System Options, Audio) and check the TV or speaker volume.',
      '',
      'REMOVE IT',
      'Delete ~/RetroPie/roms/ports/' + o.slug + '.sh and the folder ~/RetroPie/roms/ports/' + o.slug + '/ .'
    ]);
  };
  // {folder, name, hash, files [{path, text, mime, exec}], date}: the Raspberry Pi pack.
  B.buildPi = function (b) {
    var p = B.prepare(b), slug = shSafe(p.slug).replace(/ /g, '-'), title = shSafe(p.title);
    var game = B.page({ mode: 'single', title: p.title, hash: p.out.hash, engines: p.engines, player: p.player, bundle: p.out.value });
    var folder = slug + '-retropie';
    var files = [
      { path: 'install.sh', text: B.piInstaller(slug, title), mime: 'text/x-shellscript', exec: true },
      { path: slug + '.sh', text: B.piLauncher(slug, title), mime: 'text/x-shellscript', exec: true },
      { path: 'game.html', text: game, mime: 'text/html' },
      { path: 'README-RETROPIE.txt', text: B.piReadme({ title: title, slug: slug, folder: folder, hash: p.out.hash }), mime: 'text/plain' }
    ];
    files.forEach(function (f) { f.name = f.path === 'game.html' ? slug + '-game.html' : f.path === 'README-RETROPIE.txt' ? slug + '-README-RETROPIE.txt' : f.path; });
    return { folder: folder, name: folder + '.zip', hash: p.out.hash, files: files, date: buildDate(p.bundle) };
  };

  var zipLoad = null;
  B.loadZip = function (ms) {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (zipLoad) return zipLoad;
    zipLoad = new Promise(function (resolve, reject) {
      var s = document.createElement('script'), done = false;
      var finish = function (ok) {
        if (done) return; done = true;
        clearTimeout(timer);
        if (ok && window.JSZip) resolve(window.JSZip);
        else { if (s.parentNode) s.parentNode.removeChild(s); zipLoad = null; reject(new Error('JSZip could not be loaded from cdnjs.')); }
      };
      var timer = setTimeout(function () { finish(false); }, ms || 12000);
      s.src = B.JSZIP_URL; s.async = true; s.crossOrigin = 'anonymous';
      s.onload = function () { finish(true); }; s.onerror = function () { finish(false); };
      document.head.appendChild(s);
    });
    return zipLoad;
  };
  B.zip = function (folder, JSZip) {
    // Every entry, the folder's own included, carries the project's date (JSZip would stamp a folder it makes itself with the
    // time of the build), so the same project zips to the same bytes.
    var z = new JSZip(), root = folder.folder + '/';
    z.file(root, null, { dir: true, date: folder.date });
    folder.files.forEach(function (f) {
      var o = { date: folder.date, createFolders: false };
      if (f.exec) o.unixPermissions = 493;
      z.file(root + f.path, f.text, o);
    });
    return z.generateAsync({ type: 'blob', mimeType: 'application/zip', compression: 'DEFLATE', compressionOptions: { level: 6 }, platform: 'UNIX' });
  };

  // ---------------------------------------------------------------- downloading
  function saveBlob(name, blob) {
    var a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
    document.body.appendChild(a); a.click();
    setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); URL.revokeObjectURL(url); }, 4000);
  }
  function each(files) { files.forEach(function (f, i) { setTimeout(function () { U.download(f.name, f.text, f.mime); }, i * 350); }); }
  B.last = null;
  function report(kind, info) { B.last = { kind: kind, at: U.now(), info: info }; paintResult(); }
  // The buttons' handlers. Each returns a promise of {ok, kind, name, bytes, hash} or {ok:false, reason}.
  B.downloadSingle = function () { return B.ensureChecked().then(singleNow); };
  function singleNow() {
    var r;
    try { r = B.buildSingle(); } catch (e) { Kit.ui.toast(e.message, 'warn', 8000); report('error', { reason: e.message }); return Promise.resolve({ ok: false, reason: e.message }); }
    saveBlob(r.name, new Blob([r.text], { type: 'text/html' }));
    Kit.ui.toast('Built ' + r.name + ' (' + kb(r.bytes) + '). Open it in any browser to play.', 'ok', 6000);
    var res = { ok: true, kind: 'single', name: r.name, bytes: r.bytes, hash: r.hash };
    report('single', res);
    return Promise.resolve(res);
  }
  B.downloadZip = function (opts) { return B.ensureChecked().then(function () { return zipNow(opts || {}); }); };
  function zipNow(opts) {
    var f;
    try { f = B.buildFolder(); } catch (e) { Kit.ui.toast(e.message, 'warn', 8000); report('error', { reason: e.message }); return Promise.resolve({ ok: false, reason: e.message }); }
    return B.loadZip(opts.timeout).then(function (JSZip) {
      return B.zip(f, JSZip).then(function (blob) {
        saveBlob(f.name, blob);
        Kit.ui.toast('Built ' + f.name + ' (' + kb(blob.size) + '). Unzip it and open index.html, or upload the folder to a web host.', 'ok', 7000);
        var res = { ok: true, kind: 'zip', name: f.name, bytes: blob.size, hash: f.hash, files: f.files.map(function (x) { return x.path; }) };
        report('zip', res);
        return res;
      });
    }, function () {
      // No JSZip (offline, or cdnjs blocked): the same files, one download each, under names that cannot collide.
      each(f.files);
      Kit.ui.toast('JSZip could not be loaded, so the ' + f.files.length + ' game files are downloading one by one. Put them in one folder and rename ' + f.files[0].name + ' to index.html.', 'warn', 10000);
      var res = { ok: true, kind: 'files', name: f.folder, bytes: f.files.reduce(function (n, x) { return n + bytes(x.text); }, 0), hash: f.hash, files: f.files.map(function (x) { return x.name; }) };
      report('files', res);
      return res;
    });
  }

  B.downloadPi = function (opts) { return B.ensureChecked().then(function () { return piNow(opts || {}); }); };
  function piNow(opts) {
    var f;
    try { f = B.buildPi(); } catch (e) { Kit.ui.toast(e.message, 'warn', 8000); report('error', { reason: e.message }); return Promise.resolve({ ok: false, reason: e.message }); }
    return B.loadZip(opts.timeout).then(function (JSZip) {
      return B.zip(f, JSZip).then(function (blob) {
        saveBlob(f.name, blob);
        Kit.ui.toast('Built ' + f.name + ' (' + kb(blob.size) + '). Copy it to the Pi, unzip it and run bash install.sh. The README inside has the steps.', 'ok', 9000);
        var res = { ok: true, kind: 'pi', name: f.name, bytes: blob.size, hash: f.hash, files: f.files.map(function (x) { return x.path; }) };
        report('pi', res);
        return res;
      });
    }, function () {
      Kit.ui.toast('JSZip could not be loaded, so the Raspberry Pi pack cannot be zipped. Try again online.', 'warn', 9000);
      var res = { ok: false, reason: 'JSZip could not be loaded.' };
      report('error', { reason: res.reason });
      return res;
    });
  }

  // ---------------------------------------------------------------- the Game panel section
  var resultEl = null;
  function paintResult() {
    if (!resultEl || !resultEl.isConnected) return;
    var l = B.last;
    if (!l) { resultEl.textContent = ''; return; }
    if (l.kind === 'error') { resultEl.className = 'build-result build-error'; resultEl.textContent = l.info.reason; return; }
    resultEl.className = 'build-result build-ok';
    resultEl.textContent = (l.kind === 'files' ? 'Downloaded ' + l.info.files.length + ' files for ' + l.info.name : 'Built ' + l.info.name) + ', ' + kb(l.info.bytes) + ', bundle hash ' + String(l.info.hash).slice(0, 12) + '.';
  }
  B.renderPanel = function (p) {
    var sec = U.el('section', 'build-panel');
    sec.id = 'buildPanel';
    sec.appendChild(U.el('h3', 'section-h', 'Build game'));
    var why = B.blocked(), runFirst = !!why && B.onlyUnchecked();
    if (runFirst) why = null;
    sec.appendChild(U.el('p', 'muted', why
      ? U.esc('Build game opens when every stage is Final and nothing is unresolved. ' + why)
      : (runFirst ? 'The story checks have not run on the project as it is now, so building runs them first. ' : '') + 'Writes the project out as a game that plays on its own: the player, the five engines and the bundle. Nothing from Saga Studio comes along, and the game needs no network.'));
    var row = U.el('div', 'build-actions');
    var one = U.el('button', 'btn btn-primary', Kit.icon('export') + '<span class="lbl">One HTML file</span>'); one.type = 'button'; one.id = 'btnBuildSingle';
    var zip = U.el('button', 'btn', Kit.icon('export') + '<span class="lbl">Folder as a .zip</span>'); zip.type = 'button'; zip.id = 'btnBuildZip';
    var pi = U.el('button', 'btn', Kit.icon('export') + '<span class="lbl">Raspberry Pi (RetroPie)</span>'); pi.type = 'button'; pi.id = 'btnBuildPi';
    [[one, B.downloadSingle, 'One file that opens in any browser, from disk or a web host.'], [pi, B.downloadPi, 'A .zip for a Raspberry Pi running RetroPie: the game, an installer, a Ports launcher and step by step instructions.'], [zip, B.downloadZip, 'index.html, the five engine files, bundle.json, the story manifest and a README, ready for a web host.']].forEach(function (x) {
      var btn = x[0];
      if (why) { btn.setAttribute('aria-disabled', 'true'); btn.title = why; } else btn.title = x[2];
      btn.addEventListener('click', function () {
        if (btn.getAttribute('aria-disabled') === 'true' || btn.getAttribute('aria-busy') === 'true') { if (why) Kit.ui.toast(why, 'warn', 6000); return; }
        btn.setAttribute('aria-busy', 'true');
        x[1]().then(function () { btn.removeAttribute('aria-busy'); }, function () { btn.removeAttribute('aria-busy'); });
      });
      row.appendChild(btn);
    });
    sec.appendChild(row);
    if (Studio.guide && Studio.guide.addButtons) Studio.guide.addButtons(sec);
    resultEl = U.el('p', 'build-result');
    resultEl.setAttribute('aria-live', 'polite');
    sec.appendChild(resultEl);
    paintResult();
    p.appendChild(sec);
  };
  B.installed = true;
})();
// === STUDIO:EXPORT END ===
