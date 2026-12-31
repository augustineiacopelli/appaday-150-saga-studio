// Phase 5 acceptance: Test Play from anywhere. Runs the shipped Studio page (no native mode) in headless Chromium with
// Playwright, because the player draws on a canvas inside an iframe. Writes test/out/phase5-report.json and screenshots.
//   1. static rules: core/testplay.js and the player are ASCII, parse, use no forbidden API; index.html loads testplay after
//      unresolved and before studio-boot; the frame loads player/player.html, the same page and engines Build game packages;
//      vendor.js --check is clean
//   2. where the button lives: Test Play shows on the Story and Game stages only, and a project whose Story stage is locked
//      cannot open it (the reason is said, nothing opens)
//   3. a new game: the frame opens, the bundle and spec arrive by postMessage, and the opening lands on the contract's hash
//   4. every chapter of both fixtures: the Studio's golden path replay lands the player in that chapter, at its start town,
//      on exactly the story state the replay reached (hash for hash), with no fault
//   5. consistency: from a chapter start the rest of the golden path plays to the golden ending by walking (the Phase 4 bot)
//   6. a map start stands the player on that map (a town, a dungeon floor, the overworld) in the map's chapter
//  6b. a scene typed on the Scenes tab is saved, opened by Save and play, staged on its map, and cleared away after
//   7. a battle start fights the troop at once with the chapter's party, reports the outcome to the Studio, and leaves the
//      story state untouched
//   8. test saves live under saga150test:, never under the game's own saga150: keys
//   9. Restart, Change start, Close and Escape; the Game stage's own picker starts a test too
//  10. layout at 390 by 844 and 1280 by 800: the frame fills the screen, the bar's targets are 44 px, no page scroll
// Run from test/ after node make-demo.js once, with the Day 149 clone beside this repository (for its Day 148 fixture).
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const { serve } = require('./serve');
const { botRun } = require('./player-bot');
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('/opt/pw-browsers')) process.env.PLAYWRIGHT_BROWSERS_PATH = '/opt/pw-browsers';
let chromium;
try { chromium = require('playwright').chromium; } catch (e) { chromium = require('/opt/npm-tools/node_modules/playwright').chromium; }
const ROOT = path.join(__dirname, '..'), OUT = path.join(__dirname, 'out');
const read = (f) => fs.readFileSync(f, 'utf8');
const results = [];
let failed = 0;
function check(name, ok, info) { results.push({ name, ok: !!ok, info: ok ? undefined : info }); if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok || info === undefined ? '' : ' :: ' + JSON.stringify(info).slice(0, 600))); }
const J = JSON.stringify;
const FX = { demo: read(path.join(OUT, 'demo149-bundle.json')), four: read(path.join(OUT, 'four149-bundle.json')) };
const MAN = { demo: JSON.parse(read(path.join(OUT, 'demo149-manifest.json'))).day150, four: JSON.parse(read(path.join(OUT, 'four149-manifest.json'))).day150 };
let D148 = null;
try { D148 = read(path.join(require('../day149'), 'test', 'out', 'demo148-bundle.json')); } catch (e) { D148 = null; }

async function studio(br, url, o) {
  o = o || {};
  const ctx = await br.newContext({ viewport: o.viewport || { width: 1280, height: 800 }, hasTouch: !!o.touch, isMobile: !!o.touch });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('studio: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|fonts\.g/.test(m.text())) errors.push('studio console: ' + m.text()); });
  await page.goto(url + '/index.html');
  await page.waitForFunction(() => window.Studio && window.Studio.testplay && window.Studio.testplay.installed, null, { timeout: 60000 });
  await page.evaluate(() => window.Studio.booted);
  return { ctx, page, errors };
}
async function openProject(page, text) {
  await page.evaluate((t) => { const r = Studio.projects.importText(t); Studio.show(r.placement.stage); }, text);
  await page.waitForTimeout(400);
}
// The player frame, once SagaPlayer has started the test (saga:started reached the Studio).
async function frameOf(page) {
  await page.waitForFunction(() => { const s = Studio.testplay.state(); return s.open && (s.started || s.statusKind === 'error'); }, null, { timeout: 90000 });
  const f = page.frames().find((x) => /player\/player\.html/.test(x.url()));
  if (f && !(await f.evaluate(() => typeof window.botRun === 'function'))) await f.addScriptTag({ content: 'window.botRun = ' + botRun.toString() });
  return f;
}
async function settle(f) {
  return f.evaluate(() => { const D = SagaPlayer.debug; D.pause(true); for (let i = 0; i < 300; i++) { const s = D.tick(100, 25); if (s.mode === 'title') { D.press('a'); continue; } if (s.mode === 'event') { if (s.text || s.card) D.press('a'); continue; } if (s.mode === 'battle') continue; return s; } return D.state(); });
}
async function testOpen(page, req) { return page.evaluate((r) => { Studio.testplay.close(true); const o = Studio.testplay.open(r); return o.pending ? o.done : o; }, req); }

(async () => {
  // ---------------------------------------------------------------- 1. static rules
  const tp = read(path.join(ROOT, 'core', 'testplay.js')), pj = read(path.join(ROOT, 'player', 'player.js')), html = read(path.join(ROOT, 'index.html'));
  const scss = read(path.join(ROOT, 'core', 'studio.css'));
  check('core/testplay.js, studio.css and player.js are pure ASCII', ![tp, scss, pj].some((t) => /[^\x00-\x7f]/.test(t)));
  check('core/testplay.js and player.js parse', [tp, pj].every((t) => { try { new Function(t); return true; } catch (e) { return false; } }));
  const code = tp.replace(/\/\/.*$/gm, '');
  check('core/testplay.js is plain ES5 (no arrows, let, const, classes, template strings), like the rest of core/', !/=>|\blet\s|\bconst\s|\bclass\s|`/.test(code));
  check('core/testplay.js uses no forbidden API (roundRect, ellipse, confirm, bare remove, eval)', !/roundRect|\.ellipse\(|window\.confirm|[^.\w]confirm\(|\.remove\(\)|[^.\w]eval\(|new Function/.test(code));
  check('core/testplay.js makes no network call and holds no key', !/\bfetch\(|XMLHttpRequest|anthropic|x-api-key/i.test(code));
  const pcode = pj.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  check('the player is still Kit free with its one development fetch', !/\b(Kit|STORY|WORLD|ART|WSX?)\./.test(pcode) && (pcode.match(/\bfetch\(/g) || []).length === 1);
  const order = ['core/unresolved.js', 'core/testplay.js', 'core/studio-boot.js'].map((s) => html.indexOf('<script src="' + s + '"></script>'));
  check('index.html loads unresolved, testplay, then studio-boot', order.every((i) => i > 0) && order[0] < order[1] && order[1] < order[2], order);
  check('the frame loads player/player.html, the page Build game packages', /TP\.PLAYER = 'player\/player\.html'/.test(tp));
  const v = cp.spawnSync(process.execPath, [path.join(ROOT, 'vendor.js'), '--check'], { encoding: 'utf8' });
  check('vendor.js --check: no vendored file changed', v.status === 0, (v.stdout + v.stderr).split('\n').slice(-3).join(' | '));

  const { srv, url } = await serve();
  const br = await chromium.launch();
  try {
    const S = await studio(br, url);
    const page = S.page;

    // ---------------------------------------------------------------- 2. where the button lives
    if (D148) {
      await openProject(page, D148);
      const lk = await page.evaluate(() => ({ stage: Studio.stage, hidden: document.getElementById('btnTestPlay').hidden, blocked: Studio.testplay.blocked(), open: Studio.testplay.open({ kind: 'new' }), st: Studio.testplay.state() }));
      check('a project whose Story stage is locked cannot Test Play: the button is hidden on its stage', lk.hidden === true, lk);
      check('and opening says why and opens nothing', !!lk.blocked && lk.open.ok === false && lk.st.open === false, lk);
    } else check('the Day 148 fixture is present for the locked case', false, 'clone appaday-149-story-forge beside this repository');
    await openProject(page, FX.four);
    const vis = await page.evaluate(() => ['charter', 'art', 'world', 'story', 'game'].map((s) => { Studio.show(s); Studio.pipeline.paint(); return s + ':' + (document.getElementById('btnTestPlay').hidden ? 'hidden' : 'shown'); }).join(' '));
    check('Test Play shows on the Story and Game stages only', vis === 'charter:hidden art:hidden world:hidden story:shown game:shown', vis);

    // ---------------------------------------------------------------- 3. a new game
    await page.evaluate(() => Studio.show('story'));
    let o = await testOpen(page, { kind: 'new' });
    let f = await frameOf(page);
    let st = await page.evaluate(() => Studio.testplay.state());
    check('a new game: the frame said ready, then took the bundle and the spec by postMessage, then started', J(st.log.slice(0, 2)) === J(['saga:ready', 'saga:started']) && st.posted === 1 && o.ok, st);
    check('the frame is player/player.html with the five engines in contract order', !!f && J(await f.evaluate(() => Array.from(document.scripts).map((s) => s.getAttribute('src')).filter(Boolean))) === J(['engine-render', 'engine-audio', 'engine-world', 'engine-battle', 'engine-story'].map((e) => '../engines/' + e + '.js').concat(['player.js'])));
    let s = await settle(f);
    check('the opening lands on the contract opening hash (four continents)', s.hash === MAN.four.opening.hash && s.chapter === MAN.four.opening.chapter, { hash: s.hash, want: MAN.four.opening.hash });
    check('the frame knows it is a test (kind new)', J(await f.evaluate(() => SagaPlayer.debug.test())) === J({ kind: 'new', chapter: null, map: null, trp: null }));

    // ---------------------------------------------------------------- 4. every chapter of both fixtures
    for (const fx of ['demo', 'four']) {
      await openProject(page, FX[fx]);
      const chs = await page.evaluate(() => Studio.testplay.options().chapters);
      for (const c of chs) {
        const want = await page.evaluate((id) => { const b = Kit.bundle.current(), g = Studio.testplay.golden(b), r = Studio.testplay.replayTo(b, id, g.steps); return { ok: r.ok, hash: r.ok ? ENGINE_STORY.host.hash(r.state) : null, town: ((b.world.records.map_ && Object.values(b.world.records.map_)) || []).filter((m) => m.kind === 'town' && m.chapter === id && /start/.test(m.key)).map((m) => m.id)[0] || null }; }, c.id);
        o = await testOpen(page, { kind: 'chapter', chapter: c.id });
        f = await frameOf(page);
        st = await page.evaluate(() => Studio.testplay.state());
        const fs0 = st.startedState || {};
        check(fx + ' chapter ' + (c.index + 1) + ' (' + c.name + '): starts in that chapter at its start town', o.ok && fs0.chapter === c.id && fs0.map === want.town && fs0.mode !== 'title', { o: o.ok && o.spec.label, fs0, want });
        check(fx + ' chapter ' + (c.index + 1) + ': on exactly the state the golden path replay reached, with no fault', want.ok && fs0.hash === want.hash && fs0.faults === 0, { got: fs0.hash, want: want.hash });
      }
    }

    // ---------------------------------------------------------------- 5. consistency: finish the game from a chapter start
    for (const fx of ['demo', 'four']) {
      await openProject(page, FX[fx]);
      await page.evaluate(() => { Studio.testplay.golden(); });  // the manifest's own path, not a quicker one
      const last = await page.evaluate(() => { const c = Studio.testplay.options().chapters; return c[c.length - 1].id; });
      o = await testOpen(page, { kind: 'chapter', chapter: last });
      f = await frameOf(page);
      const rest = MAN[fx].golden.steps.slice(o.spec.replayed), choices = [];
      rest.forEach((x) => (x.choices || []).forEach((t) => choices.push(t)));
      const g = await f.evaluate((a) => window.botRun(a), { golden: rest, choices });
      check(fx + ': from the last chapter\'s start, the rest of the golden path (' + rest.length + ' steps) walks to the golden ending', g.ok && g.ending === MAN[fx].golden.ending, { reason: g.reason, ending: g.ending, log: (g.log || []).slice(-5) });
      check(fx + ': and no fault on the way', !(await f.evaluate(() => SagaPlayer.debug.faults().length)));
    }

    // ---------------------------------------------------------------- 6. map starts
    await openProject(page, FX.four);
    const pick = await page.evaluate(() => {
      const o = Studio.testplay.options(), ms = o.maps;
      return { ow: ms.filter((m) => m.kind === 'overworld')[0], town: ms.filter((m) => m.kind === 'town')[3], deep: ms.filter((m) => m.kind !== 'town' && m.kind !== 'overworld' && /\|2$/.test(Kit.bundle.current().world.records.map_[m.id].key || ''))[0] || ms.filter((m) => m.kind === 'dungeon')[2] };
    });
    for (const k of ['town', 'deep', 'ow']) {
      const m = pick[k];
      o = await testOpen(page, { kind: 'map', map: m.id });
      f = await frameOf(page);
      const fs1 = (await page.evaluate(() => Studio.testplay.state())).startedState || {};
      const stand = await f.evaluate(() => { const D = SagaPlayer.debug, s = D.state(); return { ok: D.plan(s.map, s.x, s.y) !== null }; });
      check('map start (' + k + ', ' + m.name + '): the player stands on that map in its chapter', o.ok && fs1.map === m.id && fs1.chapter === m.chapter && stand.ok, { fs1, m, stand });
    }

    // ---------------------------------------------------------------- 6b. a cut scene, typed on the Scenes tab and played from there
    const sc = await page.evaluate(() => {
      Studio.testplay.close(true); Studio.enter('story');
      const b = Kit.bundle.current(), S = STORY.scenes, chp = STORY.chapters(b)[1].id, m = STORY.world.list('map_', b).filter((x) => x.kind === 'town' && x.chapter === chp)[0];
      const g = S.grid(m.id, b), cells = [];
      g.rows.forEach((r, y) => { for (let x = 0; x + 3 < r.length; x++) if (/^\.{4}$/.test(r.slice(x, x + 4))) cells.push([x, y]); });
      const from = cells[0], to = cells[cells.length - 1], look = S.looks(b)[0], r = S.add({ name: 'The Herald', chapter: chp, text: 'WAIT 10' }, b);
      if (!r.ok) return { fail: JSON.stringify(r).slice(0, 300) };
      STORY.scenesUi.open[r.record.id] = true; Kit.go('scenes'); Kit.rerender();
      const item = document.querySelector('[data-scene="' + r.record.id + '"]'), ta = item.querySelector('.sc-script'), btn = [...item.querySelectorAll('button')].filter((x) => x.textContent.trim() === 'Save and play')[0];
      ta.value = ['FADE out 10', 'GOTO ' + m.name + ' ' + from.join(',') + ' right', 'PLACE Herald as ' + (look || 'guard') + ' ' + (from[0] + 1) + ',' + from[1] + ' right', 'FADE in 10', 'WALK Player + Herald: to ' + to.join(','), 'NARRATE: Here we are.', 'FADE out 10'].join('\n');
      ta.dispatchEvent(new Event('input')); if (btn) btn.click();
      return { id: r.record.id, map: m.id, chp, from, to, look, btn: !!btn, msg: item.querySelector('.field-msg').textContent, open: Studio.testplay.state().open };
    });
    const list = await page.evaluate(() => { const h = document.createElement('div'); Studio.testplay.picker(h, () => {}, 'chk'); const s = h.querySelector('#chkScene'); return { first: s.options[0].textContent, groups: [...s.querySelectorAll('optgroup')].map((g) => g.label), tab: (document.querySelector('[data-scene]') || {}).textContent }; });
    check('the author\'s scenes lead the Test Play list and the Scenes tab, ahead of the title cards', !sc.fail && list.first === 'Chapter 2: The Herald' && list.groups.length === 2 && /The Herald/.test(list.tab || ''), list);
    check('Save and play saves a staged scene and opens it in Test Play', !sc.fail && sc.btn && sc.open, sc);
    if (sc.open) {
      f = await frameOf(page);
      const run = await f.evaluate(() => {
        const D = SagaPlayer.debug; D.pause(true); let mid = null;
        for (let i = 0; i < 1500; i++) { const s = D.state(); if (s.mode === 'field') break; if (s.text && !mid) mid = { at: D.stage().at, map: s.map, cast: Object.keys(D.stage().actors).length, here: D.stage().actors.Herald && D.stage().actors.Herald.at }; if (s.text) D.press('a'); D.tick(100, 25); }
        for (let i = 0; i < 20; i++) D.tick(100, 25);
        return { mid, end: D.state().mode, left: Object.keys(D.stage().actors).length, chapter: D.state().chapter, faults: D.faults().length };
      });
      check('it plays in its own chapter: both walk to the cell, side by side', run.mid && run.mid.map === sc.map && run.mid.at.join() === sc.to.join() && run.mid.cast === 1 && Math.abs(run.mid.here[0] - run.mid.at[0]) + Math.abs(run.mid.here[1] - run.mid.at[1]) <= 2 && run.chapter === sc.chp, { run, sc });
      check('and hands the field back with the stage cleared and no fault', run.end === 'field' && run.left === 0 && run.faults === 0, run);
      await page.screenshot({ path: path.join(OUT, 'phase5-scene.png') });
    }
    await openProject(page, FX.four);

    // ---------------------------------------------------------------- 6c. the wait has a bar, and an edit does not bring it back
    const lateChap = await page.evaluate(() => { const c = Studio.testplay.options().chapters; return c[c.length - 1].id; });
    const wait1 = await page.evaluate(async (id) => {
      Studio.testplay.close(true); localStorage.removeItem('sagastudio:testplay-path'); Kit.emit && Kit.emit('load'); Kit.bundle.current().story.records.evt_[Object.keys(Kit.bundle.current().story.records.evt_)[0]].notes += ' x'; Kit.index.invalidate();
      const o = Studio.testplay.open({ kind: 'chapter', chapter: id }), seen = [], m = () => document.querySelector('.tp-meter');
      const shown = !!m(), waiting = Studio.testplay.state().waiting, iv = new MutationObserver(() => { if (m()) seen.push(Number(m().getAttribute('aria-valuenow'))); }); iv.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['aria-valuenow'] });
      const r = o.pending ? await o.done : o; iv.disconnect();
      return { pending: !!o.pending, shown, waiting, seen: [...new Set(seen)], ok: r.ok, gone: !m() };
    }, lateChap);
    check('a start that needs the story checked opens at once on a progress bar that moves forward, then plays', wait1.pending && wait1.shown && wait1.waiting && wait1.ok && wait1.gone && wait1.seen.length > 0 && wait1.seen.every((v, i, a) => !i || v >= a[i - 1]), wait1);
    f = await frameOf(page);
    check('and lands in the chapter', (await f.evaluate(() => SagaPlayer.debug.state().chapter)) === lateChap);
    const wait2 = await page.evaluate((id) => {
      Studio.testplay.close(true); const R = Kit.bundle.current().story.records.evt_, k = Object.keys(R)[0]; R[k].notes += ' y'; Kit.index.invalidate();
      const t = performance.now(), o = Studio.testplay.open({ kind: 'chapter', chapter: id }); return { pending: !!o.pending, ok: o.ok, ms: Math.round(performance.now() - t) };
    }, lateChap);
    check('after another edit the same path is proven by playing it, with no wait', wait2.ok && !wait2.pending, wait2);
    const wait3 = await page.evaluate(async (id) => {
      Studio.testplay.close(true); localStorage.removeItem('sagastudio:testplay-path'); STORY.checks.invalidate(); const R = Kit.bundle.current().story.records.evt_, k = Object.keys(R)[0]; R[k].notes += ' z'; Kit.index.invalidate();
      const o = Studio.testplay.open({ kind: 'chapter', chapter: id }); Studio.testplay.close(true); const r = o.pending ? await o.done : o; return { pending: !!o.pending, ok: r.ok, open: Studio.testplay.state().open };
    }, lateChap);
    check('closing during the wait calls it off', wait3.pending && !wait3.ok && !wait3.open, wait3);
    // The whole walk must never run in one pass here: that is what holds the page until Chrome calls it unresponsive.
    const wait4 = await page.evaluate(async (id) => {
      const TP = Studio.testplay, C = STORY.checks, set = Storage.prototype.setItem, replay = TP.replayTo, golden = TP.golden, sliced = C.walkAsync, out = {};
      let single = 0, walked = false;
      // TP.golden walks in one pass unless the sliced walk has already filled the memo.
      TP.golden = function () { if (!walked) single++; return golden.apply(this, arguments); };
      C.walkAsync = function () { return sliced.apply(this, arguments).then((w) => { walked = true; return w; }); };
      const go = async (req) => {
        walked = false;
        TP.close(true); localStorage.removeItem('sagastudio:testplay-path'); STORY.checks.invalidate(); const R = Kit.bundle.current().story.records.evt_, k = Object.keys(R)[0]; R[k].notes += ' w'; Kit.index.invalidate();
        single = 0; const o = TP.open(req), r = o.pending ? await o.done : o; return { pending: !!o.pending, ok: r.ok, reason: r.reason, single, walked };
      };
      try {
        Storage.prototype.setItem = function (k) { if (k === 'sagastudio:testplay-path') throw new Error('QuotaExceededError'); return set.apply(this, arguments); };
        out.full = await go({ kind: 'chapter', chapter: id });
        const late = TP.options().scenes.filter((x) => x.chapter === id)[0];
        out.scene = late ? await go({ kind: 'scene', scene: late.id }) : null;
        Storage.prototype.setItem = set;
        const c1 = TP.options().chapters[0].id, s1 = TP.options().scenes.filter((x) => x.chapter === c1)[0];
        out.first = s1 ? await go({ kind: 'scene', scene: s1.id }) : null;
        TP.replayTo = () => ({ ok: false, reason: 'does not play' });
        out.noReplay = await go({ kind: 'chapter', chapter: id });
      } finally { Storage.prototype.setItem = set; TP.replayTo = replay; TP.golden = golden; C.walkAsync = sliced; TP.close(true); }
      return out;
    }, lateChap);
    check('with browser storage full the path just found still starts the chapter, with no walk in one pass', wait4.full.pending && wait4.full.ok && wait4.full.single === 0, wait4.full);
    check('and a cut scene in that chapter then starts at once', !!wait4.scene && !wait4.scene.pending && wait4.scene.ok && wait4.scene.single === 0, wait4.scene);
    check('a cut scene in the first chapter starts without the whole walk, opening and all', !!wait4.first && wait4.first.ok && wait4.first.single === 0 && !wait4.first.walked, wait4.first);
    check('a path that does not play has the whole story checked in slices, then says why', wait4.noReplay.pending && !wait4.noReplay.ok && wait4.noReplay.reason === 'does not play' && wait4.noReplay.walked && wait4.noReplay.single === 0, wait4.noReplay);
    await openProject(page, FX.four);

    // ---------------------------------------------------------------- 6d. the world is round for ships and airships
    await testOpen(page, { kind: 'map', map: pick.ow.id });
    f = await frameOf(page);
    const round = await f.evaluate((ow) => {
      const D = SagaPlayer.debug; D.pause(true); D.encounters(false);
      const o = D.ow(), W = o.w, H = o.h, sea = (x, y) => !!o.sea[y * W + x], out = {};
      let row = -1, col = -1;
      for (let y = 12; y < H - 12 && row < 0; y++) if ([0, 1, 2, W - 1, W - 2, W - 3].every((x) => sea(x, y))) row = y;
      for (let x = 12; x < W - 12 && col < 0; x++) if ([0, 1, 2, H - 1, H - 2, H - 3].every((y) => sea(x, y))) col = x;
      const settle = () => { for (let i = 0; i < 40; i++) D.tick(50, 25); };
      const go = (kind, at, dir, n) => {
        D.scene([{ op: 'changeMap', map: ow, at, dir }, { op: 'vehicle', kind }]); settle();
        const seen = [], cams = []; D.hold(dir);
        for (let i = 0; i < n * 8 + 4; i++) { D.tick(24, 24); const s = D.state(); seen.push([s.x, s.y].join()); }
        D.hold(null); settle(); return { on: D.vehicle().on, parked: D.stage().veh[kind], at: [D.state().x, D.state().y], seen: [...new Set(seen)], mode: D.state().mode };
      };
      out.row = row; out.col = col; out.W = W; out.H = H;
      out.shipE = go('ship', [W - 2, row], 'right', 4); out.shipW = go('ship', [1, row], 'left', 4);
      out.airN = go('airship', [col, 1], 'up', 4); out.airS = go('airship', [col, H - 2], 'down', 4);
      // the picture at the seam: one cell before the edge and one after differ by a cell of scroll, never by a jump to black
      const cv = document.querySelector('canvas'), black = () => { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] < 12) n++; return n / (d.length / 4); };
      D.scene([{ op: 'changeMap', map: ow, at: [0, row], dir: 'left' }, { op: 'vehicle', kind: 'ship' }]); settle(); out.black = black();
      out.faults = D.faults().length;
      return out;
    }, pick.ow.id);
    const crossed = (r, axis, to) => r.on && r.mode === 'field' && (axis === 'x' ? r.at[0] : r.at[1]) === to || (axis === 'x' ? Math.abs(r.at[0] - to) : Math.abs(r.at[1] - to)) <= 1 && !!r.on;
    check('a ship sails off the right edge and in at the left, and back the other way', crossed(round.shipE, 'x', 2) && crossed(round.shipW, 'x', round.W - 3) && round.shipE.at[1] === round.row, round);
    check('an airship flies over the top to the bottom, and back', crossed(round.airN, 'y', round.H - 3) && crossed(round.airS, 'y', 2) && round.airN.at[0] === round.col, round);
    check('a vessel a scene boards is not also left standing where it was boarded', [round.shipE, round.shipW, round.airN, round.airS].every((r) => r.parked === null), round);
    check('the view shows the far side at the edge, not black, and nothing faults', round.black < 0.02 && round.faults === 0, round);
    await page.screenshot({ path: path.join(OUT, 'phase5-seam.png') });

    // ---------------------------------------------------------------- 6e. whoever leaves the party takes what they carry
    await openProject(page, FX.four);
    const cast0 = await page.evaluate(() => {
      Studio.enter('story');
      const b = Kit.bundle.current(), E = STORY.events, ch = STORY.chapters(b).map((c) => c.id), towns = STORY.world.list('map_', b).filter((m) => m.kind === 'town' && m.chapter === ch[0]), t2 = towns[1] || STORY.world.list('map_', b).filter((m) => m.kind !== 'overworld' && m.kind !== 'town' && m.chapter === ch[0])[0], ow = STORY.world.overworld(b);
      const chr = Object.values(b.rules.chr_), who = chr.filter((c) => c.name === 'Guard')[0].id, lead = chr.filter((c) => c.name === 'Courier')[0].id;
      const eq = JSON.parse(JSON.stringify(Object.values(b.rules.eqp_).filter((e) => e.slot === 'weapon')[0])); eq.id = 'eqp_royal_blade_test'; eq.name = 'Royal Blade'; eq.tier = 9; eq.price = 500; b.rules.eqp_[eq.id] = eq; Kit.index.invalidate();
      const mk = (name, map, chapter, act) => { const r = E.add({ name, chapter, map, trigger: 'autorun' }, b); E.updatePage(r.record.id, 0, { cond: null, once: true, cmds: [{ op: 'party', chr: who, act }] }, b); return r.ok; };
      return { ok: mk('Taken', t2.id, ch[0], 'leave') && mk('Found', ow.id, ch[3], 'join'), who, lead, eq: eq.id, t1: towns[0].id, t2: t2.id, ow: ow.id, ch2: ch[1], at: { [t2.id]: t2.exits[0].arrive || t2.exits[0].at, [ow.id]: ow.start }, mats: Object.keys(b.rules.mat_), err: STORY.checks.run(b).errors };
    });
    o = await testOpen(page, { kind: 'map', map: cast0.t1 });
    f = await frameOf(page);
    const cast1 = await f.evaluate((x) => {
      const D = SagaPlayer.debug; D.pause(true); D.encounters(false); const settle = () => { for (let i = 0; i < 120; i++) { if (D.state().text) D.press('a'); D.tick(50, 25); } };
      settle();
      const of = (c) => { const m = D.party().filter((y) => y.chr === c)[0]; return m ? { eq: m.equipment.slice().sort(), mat: m.materia.map((y) => y.mat).sort() } : null; };
      const to = (map) => { D.scene([{ op: 'changeMap', map, at: x.at[map], dir: 'up' }]); settle(); for (const d of ['up', 'left', 'right', 'down']) { D.hold(d); D.tick(230, 23); D.hold(null); settle(); } };
      const out = { order0: D.party().map((m) => m.chr) };
      // the Guard wears the only bought blade, with a Seed set in it that the party has one copy of
      let s = D.snapshot(); const mat = D.party().reduce((l, m) => l.concat(m.materia.map((y) => y.mat)), [])[0];
      s.shell.owned = { [x.eq]: 1 }; s.shell.gear = {}; D.party().forEach((m) => { s.shell.gear[m.chr] = { equipment: {}, materia: [] }; });
      s.shell.gear[x.who] = { equipment: { weapon: x.eq }, materia: [{ eqp: x.eq, slot: 0, mat }] };
      out.restored = D.restore(s); settle(); out.mat = mat; out.before = of(x.who);
      to(x.t2);
      out.goneAt = D.party().map((m) => m.chr); out.away = D.shell().away;
      // someone else tries to use both while the Guard is gone
      s = D.snapshot(); s.shell.gear[x.lead] = { equipment: { weapon: x.eq }, materia: [{ eqp: 'eqp_none', slot: 0, mat }] }; s.shell.gear[x.lead].materia[0].eqp = of(x.lead).eq.filter((e) => /blade/.test(e))[0] || of(x.lead).eq[0];
      out.restored2 = D.restore(s); settle(); out.lead = of(x.lead);
      s = D.snapshot(); s.shell.gear[x.lead] = { equipment: {}, materia: [] }; D.restore(s); settle();
      to(x.ow);
      out.back = of(x.who); out.order1 = D.party().map((m) => m.chr); out.awayAfter = Object.keys(D.shell().away || {}).length; out.owned = D.shell().owned; out.faults = D.faults().length;
      return out;
    }, cast0);
    check('someone who leaves takes their gear and Seeds, and no one else can use them while they are gone, even after a save', cast0.ok && cast0.err === 0 && cast1.before && cast1.before.eq.includes(cast0.eq) && cast1.before.mat.includes(cast1.mat) && !cast1.goneAt.includes(cast0.who) && cast1.away && cast1.away[cast0.who] && cast1.lead && !cast1.lead.eq.includes(cast0.eq) && !cast1.lead.mat.includes(cast1.mat), { cast0, cast1 });
    check('coming back, they have all of it and their old place', J(cast1.back) === J(cast1.before) && J(cast1.order1) === J(cast1.order0) && cast1.awayAfter === 0 && cast1.owned[cast0.eq] === 1 && cast1.faults === 0, cast1);
    o = await testOpen(page, { kind: 'chapter', chapter: cast0.ch2 });
    f = await frameOf(page);
    const cast2 = await f.evaluate(() => ({ party: SagaPlayer.debug.party().map((m) => m.chr), away: Object.keys(SagaPlayer.debug.shell().away || {}) }));
    check('a test that starts after someone left starts without them', o.ok && cast2.party.length === 2 && !cast2.party.includes(cast0.who) && J(cast2.away) === J([cast0.who]), cast2);
    await openProject(page, FX.four);

    // ---------------------------------------------------------------- 6f. two events waiting on the same map run by priority
    const pri0 = await page.evaluate(() => {
      Studio.enter('story');
      const b = Kit.bundle.current(), E = STORY.events, ch = STORY.chapters(b)[0].id, t = STORY.world.list('map_', b).filter((m) => m.kind === 'town' && m.chapter === ch)[0];
      const mk = (name, priority) => { const r = E.add({ name, chapter: ch, map: t.id, trigger: 'autorun' }, b); E.update(r.record.id, { priority }, b); E.updatePage(r.record.id, 0, { cond: null, once: true, cmds: [{ op: 'text', speaker: null, lines: [name] }] }, b); return STORY.records.list('evt_', b).filter((e) => e.id === r.record.id)[0]; };
      const lo = mk('Aaa runs second', 0), hi = mk('Zzz runs first', 30);
      return { map: t.id, lo: [lo.id, lo.priority], hi: [hi.id, hi.priority] };
    });
    o = await testOpen(page, { kind: 'map', map: pri0.map });
    f = await frameOf(page);
    const pri1 = await f.evaluate(() => { const D = SagaPlayer.debug, seen = []; D.pause(true); for (let i = 0; i < 200; i++) { const t = D.state().text; if (t) { const l = (t.lines || []).join(' '); if (/runs (first|second)/.test(l) && seen[seen.length - 1] !== l) seen.push(l); D.press('a'); } D.tick(50, 25); } return seen; });
    check('two events waiting on one map run highest priority first, as in the story engine', pri0.hi[1] === 30 && pri0.lo[0] < pri0.hi[0] && J(pri1) === J(['Zzz runs first', 'Aaa runs second']), { pri0, pri1 });
    await openProject(page, FX.four);

    // ---------------------------------------------------------------- 6g. music after a scene, and settings without a mouse
    const mu0 = await page.evaluate(() => {
      Studio.enter('story');
      const b = Kit.bundle.current(), E = STORY.events, ch = STORY.chapters(b)[0].id, t = STORY.world.list('map_', b).filter((m) => m.kind === 'town' && m.chapter === ch)[0], at = t.exits[0].arrive || t.exits[0].at;
      const r = E.add({ name: 'Quiet scene', chapter: ch, map: t.id, trigger: 'autorun' }, b);
      E.updatePage(r.record.id, 0, { cond: null, once: true, cmds: [{ op: 'changeMap', map: t.id, at, dir: 'up' }, { op: 'music', stop: true }, { op: 'text', speaker: null, lines: ['All is still.'] }, { op: 'changeMap', map: t.id, at, dir: 'up' }] }, b);
      return { map: t.id };
    });
    o = await testOpen(page, { kind: 'map', map: mu0.map });
    f = await frameOf(page);
    const mu1 = await f.evaluate(() => { const D = SagaPlayer.debug, out = {}; D.pause(true); for (let i = 0; i < 200; i++) { const t = D.state().text; if (t && /All is still/.test((t.lines || []).join(' '))) { if (!('during' in out)) out.during = D.music(); } if (t) D.press('a'); D.tick(50, 25); } out.after = D.music(); out.mode = D.state().mode; return out; });
    check('a scene that stops the music gives the town its own music back when it ends', mu1.during === null && mu1.after === 'town' && mu1.mode === 'field', mu1);
    const se = await f.evaluate(() => {
      const D = SagaPlayer.debug, out = {}; D.press('menu'); D.tick(100, 25);
      const row = (re) => [...document.querySelectorAll('.sg-win button')].filter((x) => re.test(x.textContent))[0];
      row(/Settings/).click();
      const act = () => document.activeElement, lab = () => (act().closest('label') || {}).textContent || '';
      const find = (re) => { for (let i = 0; i < 20 && !re.test(lab()); i++) D.press('down'); return re.test(lab()); };
      out.shape = find(/Screen shape/); out.v0 = act().value; D.press('right'); out.v1 = act().value; D.press('a'); out.v2 = act().value; D.press('left'); out.v3 = act().value; D.press('left'); out.v4 = act().value;
      out.vol = find(/Music volume/); const a = +act().value; D.press('left'); out.dv = +act().value - a; D.press('right'); D.press('a'); out.same = +act().value === a; out.open = !!D.state().overlay;
      const h = document.querySelector('.sg').classList; out.idle = h.contains('mouse-idle'); D.press('b'); D.press('b'); localStorage.removeItem('saga150:settings'); return out;
    });
    const wm = await f.evaluate(async () => {
      const D = SagaPlayer.debug, out = {}, row = () => [...document.querySelectorAll('.sg-win button')].filter((x) => /World map/.test(x.textContent))[0], wait = () => document.querySelector('.sg-worldmap').classList.contains('sg-worldmap-wait');
      D.press('menu'); D.tick(100, 25); row().click(); out.early = wait();
      for (let i = 0; i < 1500 && wait(); i++) await new Promise((r) => setTimeout(r, 20));
      out.done = !wait(); const c = document.querySelector('.sg-worldmap'), a = c.toDataURL(); out.filled = a.length > 5000;
      D.press('b'); row().click(); out.again = !wait() && document.querySelector('.sg-worldmap').toDataURL() === a; D.press('b'); D.press('b'); return out;
    });
    check('the World map opens at once, fills in while it is up, and is kept for next time', wm.early && wm.done && wm.filled && wm.again, wm);
    check('settings change with the direction buttons and A, and A never leaves the screen', se.shape && se.v0 === 'classic' && se.v1 === 'wide' && se.v2 === 'classic' && se.v3 === 'wide' && se.v4 === 'classic' && se.vol && se.dv === -5 && se.same && se.open && se.idle, se);
    await openProject(page, FX.four);

    // ---------------------------------------------------------------- 7. battle starts
    const boss = await page.evaluate(() => Studio.testplay.options().troops.filter((t) => t.boss)[2]);
    const want7 = await page.evaluate((id) => { const b = Kit.bundle.current(), r = Studio.testplay.replayTo(b, id, Studio.testplay.golden(b).steps); return ENGINE_STORY.host.hash(r.state); }, boss.chapter);
    o = await testOpen(page, { kind: 'battle', trp: boss.id });
    f = await frameOf(page);
    const b0 = await f.evaluate(() => { const D = SagaPlayer.debug; D.pause(true); return { s: D.state(), party: D.party().map((m) => m.chr) }; });
    check('battle start (' + boss.name + '): the fight begins at once, in the troop\'s chapter', b0.s.mode === 'battle' && b0.s.battle && b0.s.battle.trp === boss.id && b0.s.chapter === boss.chapter, b0.s);
    check('with the chapter\'s party, geared for it', b0.party.length > 0, b0.party);
    await f.evaluate(() => { const D = SagaPlayer.debug; D.autoBattle(true); for (let i = 0; i < 4000 && D.state().mode === 'battle'; i++) D.tick(100, 25); });
    await page.waitForFunction(() => !!Studio.testplay.state().battle, null, { timeout: 30000 }).catch(() => {});
    const b1 = await page.evaluate(() => Studio.testplay.state());
    const after = await f.evaluate(() => SagaPlayer.debug.state());
    check('the outcome is reported to the Studio', !!b1.battle && b1.battle.trp === boss.id && ['win', 'lose', 'escape'].indexOf(b1.battle.outcome) >= 0, b1);
    check('and the story state is untouched by the fight', after.hash === want7 && after.mode === 'field', { after, want7 });

    // ---------------------------------------------------------------- 8. test saves stay apart
    o = await testOpen(page, { kind: 'chapter', chapter: (await page.evaluate(() => Studio.testplay.options().chapters[1].id)) });
    f = await frameOf(page);
    await settle(f);
    const sv = await f.evaluate(() => { const D = SagaPlayer.debug, r = D.saveTo('2'), ks = Object.keys(localStorage); return { err: r && r.error, key: D.saveKey('2'), test: ks.filter((k) => /^saga150test:/.test(k)), real: ks.filter((k) => /^saga150:/.test(k)) }; });
    check('test saves live under saga150test:, never the game\'s own saga150: keys', !sv.err && /^saga150test:/.test(sv.key) && sv.test.indexOf(sv.key) >= 0 && !sv.real.length, sv);

    // ---------------------------------------------------------------- 9. Restart, Change start, Close, Escape, the Game picker
    const before = await page.evaluate(() => Studio.testplay.state().posted);
    await page.click('#tpRestart');
    await page.waitForFunction((n) => Studio.testplay.state().posted === n + 1 && Studio.testplay.state().started, before, { timeout: 60000 });
    check('Restart posts the same start again', true);
    await page.click('#tpChange');
    const dlg = await page.waitForSelector('.tp-dialog', { timeout: 5000 }).then(() => true, () => false);
    check('Change start opens the start picker over the frame', dlg);
    await page.selectOption('#tpdKind', 'map');
    const mapShown = await page.evaluate(() => !document.getElementById('tpdMap').closest('.field').hidden && document.getElementById('tpdChapter').closest('.field').hidden);
    check('the picker shows only the field its kind needs', mapShown);
    await page.selectOption('#tpdKind', 'chapter');
    const ch3 = await page.evaluate(() => Studio.testplay.options().chapters[2].id);
    await page.selectOption('#tpdChapter', ch3);
    await page.click('#tpdGo');
    f = await frameOf(page);
    st = await page.evaluate(() => Studio.testplay.state());
    check('choosing a chapter there restarts the test in it', st.kind === 'chapter' && st.startedState && st.startedState.chapter === ch3, st);
    await page.click('#tpChange');
    await page.waitForSelector('.tp-dialog', { timeout: 5000 });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    const esc1 = await page.evaluate(() => ({ dlg: !!document.querySelector('.tp-dialog'), open: Studio.testplay.state().open }));
    check('Escape in the start picker closes the picker only, and the test keeps playing', !esc1.dlg && esc1.open, esc1);
    await page.click('#tpClose');
    const closed = await page.evaluate(() => ({ open: Studio.testplay.state().open, ov: !!document.querySelector('.tp-ov'), cls: document.body.classList.contains('tp-open') }));
    check('Close removes the frame and gives the page back', !closed.open && !closed.ov && !closed.cls, closed);
    await testOpen(page, { kind: 'new' });
    await frameOf(page);
    await page.focus('#tpClose');
    await page.keyboard.press('Escape');
    check('Escape closes it too', !(await page.evaluate(() => Studio.testplay.state().open)));
    await page.evaluate(() => Studio.show('game'));
    await page.waitForSelector('#tpgGo', { timeout: 5000 });
    await page.selectOption('#tpgKind', 'battle');
    await page.click('#tpgGo');
    f = await frameOf(page);
    st = await page.evaluate(() => Studio.testplay.state());
    check('the Game stage panel has its own picker, and it starts a test', st.kind === 'battle' && st.started, st);
    await page.evaluate(() => Studio.testplay.close());
    check('no page errors in the Studio', !S.errors.length, S.errors);
    await S.ctx.close();

    // ---------------------------------------------------------------- 10. layout
    for (const vp of [{ w: 390, h: 844, touch: true }, { w: 1280, h: 800 }]) {
      const L = await studio(br, url, { viewport: { width: vp.w, height: vp.h }, touch: vp.touch });
      await openProject(L.page, FX.four);
      await L.page.evaluate(() => Studio.show('story'));
      await L.page.click('#btnTestPlay');
      await L.page.waitForSelector('.tp-dialog', { timeout: 5000 });
      await L.page.waitForTimeout(400);
      await L.page.screenshot({ path: path.join(OUT, 'phase5-picker-' + vp.w + '.png') });
      await L.page.selectOption('#tpdKind', 'chapter');
      await L.page.selectOption('#tpdChapter', await L.page.evaluate(() => Studio.testplay.options().chapters[1].id));
      await L.page.click('#tpdGo');
      const lf = await frameOf(L.page);
      await settle(lf);
      await lf.evaluate(() => { const D = SagaPlayer.debug; D.pause(false); });
      await L.page.waitForTimeout(600);
      await L.page.screenshot({ path: path.join(OUT, 'phase5-play-' + vp.w + '.png') });
      const m = await L.page.evaluate(() => {
        const ov = document.querySelector('.tp-ov').getBoundingClientRect(), fr = document.querySelector('.tp-frame').getBoundingClientRect();
        const small = Array.from(document.querySelectorAll('.tp-bar button')).filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.id);
        return { ov: [ov.width, ov.height], fr: [Math.round(fr.width), Math.round(fr.height)], vw: innerWidth, vh: innerHeight, small, sx: document.documentElement.scrollWidth > innerWidth, sy: document.scrollingElement.scrollTop };
      });
      check('layout ' + vp.w + ': the overlay fills the screen and the frame fills all but the bar', m.ov[0] === m.vw && m.ov[1] === m.vh && m.fr[0] === m.vw && m.fr[1] > m.vh * 0.75, m);
      check('layout ' + vp.w + ': the bar\'s buttons are at least 44 px tall', !m.small.length, m.small);
      check('layout ' + vp.w + ': no sideways page scroll', !m.sx, m);
      const pad = await lf.evaluate(() => SagaPlayer.debug.sizes().pad);
      check('layout ' + vp.w + ': the player inside the frame shows the touch controller on the phone only', pad === !!vp.touch, pad);
      check('layout ' + vp.w + ': no page errors', !L.errors.length, L.errors);
      await L.ctx.close();
    }
  } finally {
    await br.close();
    srv.close();
  }
  const passed = results.filter((r) => r.ok).length;
  fs.writeFileSync(path.join(OUT, 'phase5-report.json'), JSON.stringify({ phase: 5, at: new Date().toISOString(), passed, total: results.length, results }, null, 1));
  console.log('\n' + passed + ' of ' + results.length + ' checks passed');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
