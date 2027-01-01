/* Saga Studio player, version 1.1.0 (AppADay 150, Phase 4; Phase 5 adds test play starts).
 * The game shell. Kit free: it loads with nothing but the five engines (ENGINE_RENDER, ENGINE_AUDIO, ENGINE_WORLD,
 * ENGINE_BATTLE, ENGINE_STORY) and a Final bundle, per Day 149's day150 contract. Declares one global, SagaPlayer.
 * No network, no API key, no forge storage. Five modules, each ported from the forge that proved it:
 *   field   Day 147 WS:PLAYTEST's walker, on maps Day 148's ENGINE_WORLD rebuilds from the seed (or reads from the bake),
 *           drawn with ENGINE_RENDER tiles and sprites. Standing, stepping, entering, and talking become the moves
 *           ENGINE_STORY.host.moves offers, played with ENGINE_STORY.host.play.
 *   effects text, choice, fade, face, moveActor, changeMap, vehicle, and wait, drawn with ENGINE_RENDER's windows and font.
 *   battle  ENGINE_BATTLE init and advance behind ENGINE_RENDER's presenter, Day 147 ART:BATTLE's session and command menu,
 *           outcomes mapped through Day 149's OUTCOMES table.
 *   party   Day 146 WSX.buildParty (bestGear, placeMateria, epsFor), plus an Equip and Materia screen that edits it.
 *   save    title, new game, continue, slots (ENGINE_STORY.save.toSave and fromSave in localStorage under the game's slug),
 *           and download and load save files, because browsers scope file:// storage unpredictably.
 * DECISION, how a question waits for a person: ENGINE_STORY's hooks are synchronous, but a choice or a battle needs a
 * person. The engine is pure and deterministic, so the player plays a move with the answers it has; at the first
 * question it has no answer for, the hook returns nothing (the host stops with code undecided), the effects up to that
 * question are shown, the person answers, and the move is played again from the same state with one more answer. The
 * effects already shown are skipped by count. A replay of a pure function cannot drift, so this is exact. */
var SagaPlayer = (function () {
  'use strict';
  var ER = ENGINE_RENDER, EA = ENGINE_AUDIO, EW = ENGINE_WORLD, EB = ENGINE_BATTLE, ES = ENGINE_STORY;
  var EU = ER.ui, ET = ER.tiles, H = ES.host;
  var VERSION = '1.1.0';
  // Day 149's OUTCOMES (STORY.day150c): ENGINE_BATTLE's four outcomes to the story's three. A timeout is a loss.
  var OUTCOMES = { win: 'win', lose: 'lose', flee: 'escape', timeout: 'lose' };
  var PARTY_MAX = 4, STEP_MS = 190, SLOTS = ['1', '2', '3'], PORTFOLIO = 'https://augustineiacopelli.github.io/appaday/';
  var DIRS = { up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] };
  var OPPOSITE = { up: 'down', down: 'up', left: 'right', right: 'left' };
  var TEXT_CPS = { slow: 28, normal: 56, fast: 140, instant: 1e9 };

  // ---------------------------------------------------------------- small helpers
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function keys(o) { return isObj(o) ? Object.keys(o).sort() : []; }
  function vals(o) { return keys(o).map(function (k) { return o[k]; }).filter(isObj); }
  function copy(v) { return v == null ? v : JSON.parse(JSON.stringify(v)); }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function num(v, d) { return typeof v === 'number' && isFinite(v) ? v : (d === undefined ? 0 : d); }
  function canon(v) {
    if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
    if (isObj(v)) return '{' + Object.keys(v).sort().filter(function (k) { return v[k] !== undefined; }).map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
    return JSON.stringify(v === undefined ? null : v);
  }
  function hash32(s) { return ER.util.hash32(String(s)); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }
  function clear(node) { while (node && node.firstChild) node.removeChild(node.firstChild); }
  function detach(node) { if (node && node.parentNode) node.parentNode.removeChild(node); }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }
  // A person in the party is called by the first name alone, after any title: "Agustin Verrin" is Agustin, "Dame Georgina
  // Crabwell" is Georgina. Several of the family share a surname, so in a battle it only crowds the panel.
  function firstName(name) {
    var w = String(name || '').replace(/^\s+|\s+$/g, '').split(/\s+/);
    while (w.length > 1 && /^(Dame|Sir|Lady|Lord|Brother|Sister|Father|Mother|Saint|Captain|Elder)$/.test(w[0])) w.shift();
    return w[0] || '';
  }
  function initBattle(data, seed, opts) { var S = EB.init(data, seed, opts); S.units.forEach(function (u) { if (u.side === 'party') u.name = firstName(u.name); }); return S; }
  function shortName(name) { var p = String(name || '').split(': '); return p[p.length - 1]; }
  function prefixOf(id) { var m = /^([a-z]{3}_)/.exec(String(id || '')); return m ? m[1] : null; }
  function slugify(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'saga'; }
  function fmtTime(ms) { var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h + ':' + (m < 10 ? '0' : '') + m; }
  function cell(xy, w) { return xy[1] * w + xy[0]; }
  function sameXY(a, x, y) { return Array.isArray(a) && a[0] === x && a[1] === y; }
  function now() { return typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now(); }
  function store(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); return true; } catch (e) { return false; } }
  function load(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  // ---------------------------------------------------------------- the game data (read once from the bundle)
  var G = { b: null, game: null, W: 256, H: 224, T: 16, u: 1, ent: [], cache: null, kit: {}, font: null, title: 'Saga', slug: 'saga', chapters: [], chIdx: {}, warnings: [] };
  function rulesRec(id) { var p = prefixOf(id), m = p && G.b.rules && G.b.rules[p]; return isObj(m) && isObj(m[id]) ? m[id] : null; }
  function rulesList(p) { return vals(G.b.rules && G.b.rules[p]); }
  function artRec(id) { var p = prefixOf(id), m = p && G.b.art && G.b.art.records && G.b.art.records[p]; return isObj(m) && isObj(m[id]) ? m[id] : null; }
  function artList(p) { return vals(G.b.art && G.b.art.records && G.b.art.records[p]); }
  function worldRec(id) { var p = prefixOf(id), m = p && G.b.world && G.b.world.records && G.b.world.records[p]; return isObj(m) && isObj(m[id]) ? m[id] : null; }
  function worldList(p) { return vals(G.b.world && G.b.world.records && G.b.world.records[p]); }
  function storyRec(id) { var p = prefixOf(id), m = p && G.b.story && G.b.story.records && G.b.story.records[p]; return isObj(m) && isObj(m[id]) ? m[id] : null; }
  function bySubject(p, kind, ref) { var l = artList(p); for (var i = 0; i < l.length; i++) if (l[i].subject && l[i].subject.kind === kind && l[i].subject.ref === ref) return l[i]; return null; }
  function nameOf(id) {
    if (!id) return '';
    var r = rulesRec(id) || worldRec(id) || storyRec(id) || artRec(id);
    if (r && shopTitle(r)) return shopTitle(r);
    return r ? (prefixOf(id) === 'chr_' ? firstName(r.name || id) : shortName(r.name || id)) : String(id);
  }
  // A shopkeeper is named for what the counter sells: arms and armor, seeds, or provisions.
  function shopTitle(r) { var sl = String(r && r.slot || ''); return /^shop:/.test(sl) ? (sl === 'shop:weapon' ? 'Arms merchant' : sl === 'shop:armor' ? 'Seed merchant' : 'Item merchant') : null; }
  function chapterName(id) { var c = G.chapters.filter(function (x) { return x.id === id; })[0]; return c ? (c.name || id) : ''; }
  function makeCanvas(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

  // Problems a bundle can have that stop the game before it starts. Null when it is playable.
  function unplayable(b) {
    if (!isObj(b)) return 'That is not a Saga bundle.';
    var miss = ['charter', 'rules', 'art', 'world', 'story'].filter(function (k) { return !isObj(b[k]); });
    if (miss.length) return 'This bundle has no ' + miss.join(', ') + ' yet. Finish every forge and mark the Story stage Final.';
    var maps = b.world.records && b.world.records.map_;
    if (!isObj(maps) || !vals(maps).some(function (m) { return m.kind === 'overworld'; })) return 'This bundle has no generated world. Generate it in the World stage.';
    if (!isObj(b.story.records) || !isObj(b.story.records.evt_) || !keys(b.story.records.evt_).length) return 'This bundle has no story events. Build the events in the Story stage.';
    return null;
  }
  function readBundle(b) {
    G.b = b;
    G.game = H.load(b);
    var sp = (b.charter && b.charter.specs) || {}, r = sp.resolution || {};
    G.W = clamp(Math.round(num(Number(r.w), 256)), 160, 640); G.H = clamp(Math.round(num(Number(r.h), 224)), 120, 480);
    G.baseW = G.W; G.baseH = G.H;
    var T = Math.round(Number(sp.tileSize)); G.T = isFinite(T) ? clamp(T, 4, 128) : 16;
    G.u = Math.max(1, Math.round(G.T / 16));
    var master = artList('pal_').filter(function (p) { return p.kind === 'master'; })[0];
    G.ent = master && Array.isArray(master.entries) ? master.entries : [];
    G.cache = ER.createCache(b.art, { size: G.T, entries: G.ent, budget: 48e6, makeCanvas: makeCanvas });
    ['window', 'font', 'cursor', 'touch', 'title'].forEach(function (k) { G.kit[k] = bySubject('uik_', 'role', 'ui:' + k); });
    G.font = EU.font(G.kit.font || null);
    var prem = b.charter.sections && b.charter.sections.premise;
    G.title = (G.kit.title && G.kit.title.text) || (prem && prem.title) || (b.kit && b.kit.title) || 'Untitled Saga';
    G.slug = slugify(G.title) + '-' + String((b.kit && b.kit.bundleId) || hash32(G.title).toString(36)).replace(/[^a-z0-9_]/gi, '').slice(-12);
    G.chapters = (b.charter.sections && Array.isArray(b.charter.sections.chapters) ? b.charter.sections.chapters : []).filter(isObj);
    G.chIdx = {}; G.chapters.forEach(function (c, i) { G.chIdx[c.id] = i; });
    G.roles = (G.game.ext && G.game.ext.roles) || [];
    G.bindings = isObj(b.story.bindings) ? b.story.bindings : {};
    G.startGates = G.game.ext && Array.isArray(G.game.ext.start) ? G.game.ext.start.slice() : [];
  }
  function applyWindowColors() {
    var w = G.kit.window || {}, root = UI.root;
    if (!root) return;
    root.style.setProperty('--win-top', EU.color(w.gradient && w.gradient.top, G.ent, '#2a4aa8'));
    root.style.setProperty('--win-bot', EU.color(w.gradient && w.gradient.bottom, G.ent, '#0c1450'));
    root.style.setProperty('--win-light', EU.color(w.light, G.ent, '#e8e8f0'));
    root.style.setProperty('--win-edge', EU.color(w.border, G.ent, '#000000'));
  }

  // ---------------------------------------------------------------- the world (Day 148, rebuilt from the seed)
  // The overworld is always rebuilt: walking needs its gates, sea, and structural layers, not just its tiles. Interiors
  // come from the bake when it still matches the map record, else from ENGINE_WORLD.interiors.build with the same spec
  // Day 148 used, checked against the record's digest. Exits, features, and people always come from the records.
  var WD = { ow: null, owRec: null, maps: {}, nodes: {}, siteAt: {}, npcsByMap: {}, zonesField: {}, zonesMap: {}, ipal: null, arch: null, siteBuilt: {} };
  function chapterMinutes() { var m = {}; G.chapters.forEach(function (c) { m[c.id] = Number(c.targetMinutes) || 60; }); return m; }
  function settingsForHash(s) { var o = copy(s || {}); delete o.bake; return o; }
  function buildWorld() {
    var b = G.b, t0 = now();
    WD.owRec = worldList('map_').filter(function (m) { return m.kind === 'overworld'; })[0];
    var g = b.world.progression, pal = EW.overworld.palette(b.art, EW.climate.table(b.art, ER)), paint = (b.world.overrides && isObj(b.world.overrides.cells)) ? b.world.overrides.cells : {};
    var parts = [EW.version, b.world.seed, canon(settingsForHash(b.world.settings)), g ? g.digest : '-', pal.digest, canon(chapterMinutes())];
    if (keys(paint).length) parts.push('paint', canon(paint));
    var ph = EW.util.digest(parts);
    if (ph !== WD.owRec.paramHash) G.warnings.push('The overworld was generated from other parameters than this bundle now holds (' + WD.owRec.paramHash + ' vs ' + ph + ').');
    var ow = EW.overworld.build({ seed: b.world.seed, settings: b.world.settings, graph: g, minutes: chapterMinutes(), palette: pal, paint: paint });
    if (ow.digest !== WD.owRec.digest) G.warnings.push('The rebuilt overworld does not match its record; the world may draw differently from the forge.');
    WD.ow = ow;
    WD.maps[WD.owRec.id] = { id: WD.owRec.id, rec: WD.owRec, kind: 'overworld', w: ow.w, h: ow.h, ground: ow.ground, deco: ow.deco, exits: [], features: [], ow: ow };
    (g && Array.isArray(g.nodes) ? g.nodes : []).forEach(function (n) { WD.nodes[n.key] = n; });
    (WD.owRec.sites || []).forEach(function (s) { if (Array.isArray(s.entrance)) WD.siteAt[cell(s.entrance, ow.w)] = s; });
    worldList('npc_').forEach(function (n) { if (n.map && Array.isArray(n.at)) (WD.npcsByMap[n.map] = WD.npcsByMap[n.map] || []).push(n); });
    var z = b.world.zones;
    if (isObj(z)) {
      (z.field || []).forEach(function (f) { if (f && !f.empty) WD.zonesField[f.chapter + '|' + f.biome] = f; });
      (z.interior || []).forEach(function (f) { if (f && !f.empty && f.map) WD.zonesMap[f.map] = f; });
    }
    WD.ipal = EW.interiors.palette(b.art);
    var arch = {};
    artList('spr_').forEach(function (sp) { if (sp.subject && sp.subject.kind === 'role' && /^npc:/.test(sp.subject.ref || '') && !arch[sp.subject.ref.slice(4)]) arch[sp.subject.ref.slice(4)] = sp.id; });
    WD.arch = keys(arch);
    WD.ms = Math.round(now() - t0);
  }
  function siteKeyOf(mapRec) { return String(mapRec.key || '').replace(/^map\|/, '').replace(/\|\d+$/, ''); }
  // The spec Day 148's WORLD.interiors builds a site from (world-generate.js inSpecs), so the floors match byte for byte.
  function siteSpec(key) {
    var b = G.b, ow = WD.ow, s2 = ow.sites.filter(function (s) { return s.key === key; })[0];
    if (!s2) return null;
    var nd = WD.nodes[s2.key] || {}, gr = ow.ground[s2.front], biome = gr && String(gr).indexOf(':') < 0 ? gr : null;
    return { seed: EW.hash.seed(b.world.seed, 'interior|' + s2.key), key: s2.key, kind: s2.interior || (s2.kind === 'twn' ? 'town' : 'dungeon'), role: s2.role,
      settings: b.world.settings, palette: WD.ipal, outdoor: biome, archetypes: WD.arch.length ? WD.arch : EW.interiors.ARCHETYPES.slice(),
      prize: s2.role === 'key' ? (nd.grants || [])[0] || null : null, troop: nd.troop || null, grants: (nd.grants || []).slice(), finale: !!nd.finale };
  }
  function buildSite(key) {
    if (WD.siteBuilt[key]) return WD.siteBuilt[key];
    var sp = siteSpec(key);
    var site = sp ? EW.interiors.build(sp) : null;
    WD.siteBuilt[key] = site || { floors: [] };
    return WD.siteBuilt[key];
  }
  function mapData(id) {
    if (WD.maps[id]) return WD.maps[id];
    var r = worldRec(id);
    if (!r || r.kind === 'overworld') return null;
    var layers = null;
    try { layers = EW.bake.load(G.b, id); } catch (e) { layers = null; }
    if (!layers) {
      var site = buildSite(siteKeyOf(r)), fl = site.floors.filter(function (f) { return f.floor === r.floor; })[0];
      if (!fl) { G.warnings.push('Map ' + id + ' could not be rebuilt.'); return null; }
      if (r.digest && fl.digest !== r.digest) G.warnings.push('Map ' + id + ' rebuilt differently from its record.');
      layers = fl;
    }
    var m = { id: id, rec: r, kind: r.kind, w: layers.w, h: layers.h, ground: layers.ground, deco: layers.deco, exits: Array.isArray(r.exits) ? r.exits : [], features: Array.isArray(r.features) ? r.features : [] };
    WD.maps[id] = m;
    return m;
  }

  // ---------------------------------------------------------------- what the party holds (story flags plus the shell's)
  // Gate keys are world local strings bound to story flags (story.bindings); a key is held when its flag is 1 or more.
  // A dungeon's own small keys (item:key:<site>) are the shell's: they come from chests, not from the story.
  function heldKeys() {
    var h = {}, st = P.st;
    G.startGates.forEach(function (k) { h[k] = true; });
    keys(G.bindings).forEach(function (k) { var bd = G.bindings[k]; if (st && bd && typeof bd.flg === 'string' && ES.state.flag(st, G.game.idx, bd.flg) >= 1) h[k] = true; });
    keys(P.shell.keys).forEach(function (k) { if (P.shell.keys[k]) h[k] = true; });
    return h;
  }
  // A hideaway stays off the world map and the airship's list until the party has walked into it.
  function siteHidden(site) { return /^hideaway/.test(String(site && site.role || '')) && !(P.shell && P.shell.found && P.shell.found[site.key]); }
  function siteOpen(site, held) {
    var n = WD.nodes[site.key];
    return !n || (n.requires || []).every(function (k) { return held[k]; });
  }

  // ---------------------------------------------------------------- the player state
  // P.st is the story state (ENGINE_STORY's, always quiet between moves). P.shell is everything else a save keeps.
  var P = { st: null, shell: null, mode: 'boot', walker: null, actors: {}, faults: [], played: [] };
  function freshShell() {
    var s = WD.owRec && Array.isArray(WD.owRec.start) ? WD.owRec.start : [0, 0];
    return { map: WD.owRec ? WD.owRec.id : null, x: s[0], y: s[1], dir: 'down', opened: {}, keys: {}, purse: { gil: 0, loot: {}, seeds: {} }, found: {}, exp: {}, gear: {}, vitals: {}, steps: 0, playMs: 0, safe: 6, veh: { on: null, ship: null, airship: null } };
  }

  // ---------------------------------------------------------------- the walker (Day 147 WS:PLAYTEST createWalker)
  // One cell per step, eased between cells. canEnter is the map's own rule; the original read tile flags only, this one
  // also reads the overworld's gates and sea, a dungeon's locks, and the people standing in the way.
  function createWalker(start, dir, hooks) {
    var w = { x: start[0], y: start[1], fx: start[0], fy: start[1], dir: dir || 'down', moving: null, steps: 0, blocked: null, walkT: 0 };
    w.step = function (dt, held) {
      if (w.moving) {
        w.moving.t += dt; w.walkT += dt;
        var p = Math.min(1, w.moving.t / STEP_MS);
        w.fx = w.moving.from[0] + (w.x - w.moving.from[0]) * p; w.fy = w.moving.from[1] + (w.y - w.moving.from[1]) * p;
        if (p >= 1) { w.moving = null; w.fx = w.x; w.fy = w.y; w.steps++; if (hooks.arrive) hooks.arrive(w); }
      }
      if (!w.moving && held && P.mode === 'field') {
        w.dir = held;
        var d = DIRS[held], nx = w.x + d[0], ny = w.y + d[1], c = hooks.wrap ? hooks.wrap(nx, ny) : null, ox = 0, oy = 0;
        // Over the edge of the world: the cell is on the far side, and the glide starts one cell beyond it.
        if (c) { ox = c[0] - nx; oy = c[1] - ny; nx = c[0]; ny = c[1]; }
        if (hooks.before && hooks.before(w, nx, ny)) return w;
        if (hooks.canEnter(nx, ny)) { w.moving = { from: [w.x + ox, w.y + oy], t: 0 }; w.x = nx; w.y = ny; w.blocked = null; }
        else { if (!w.blocked || w.blocked[0] !== nx || w.blocked[1] !== ny) { w.blocked = [nx, ny]; if (hooks.bump) hooks.bump(w, nx, ny); } }
      }
      if (!w.moving && !held) { w.walkT = 0; w.blocked = null; }
      return w;
    };
    return w;
  }
  // The overworld is round: a ship or an airship that leaves one edge comes in at the opposite one, and the view scrolls over the
  // seam. A world smaller than the screen does not wrap. On foot the edge stays an edge, so no gate can be walked around.
  function wraps(m) { return !!m && m.kind === 'overworld' && m.w * G.T > G.W && m.h * G.T > G.H; }
  function mod(n, k) { return ((n % k) + k) % k; }
  function wrapCell(x, y) { var m = curMap(); return wraps(m) && mounted() && (x < 0 || y < 0 || x >= m.w || y >= m.h) ? [mod(x, m.w), mod(y, m.h)] : null; }
  // The copy of a place on the round world nearest the middle of the view, in cells.
  function nearView(m, cam, at) {
    if (!wraps(m)) return at;
    var cx = (cam.x + G.W / 2) / G.T, cy = (cam.y + G.H / 2) / G.T;
    return [at[0] + Math.round((cx - at[0]) / m.w) * m.w, at[1] + Math.round((cy - at[1]) / m.h) * m.h];
  }
  function drawGround(ctx, m, cam, t, opts) {
    var d = m.drawAs || m, Wp = m.w * G.T, Hp = m.h * G.T;
    if (!wraps(m)) { ET.drawMap(ctx, G.cache, d, cam, t, opts); return; }
    for (var j = Math.floor(cam.y / Hp); j <= Math.floor((cam.y + G.H - 1) / Hp); j++) for (var i = Math.floor(cam.x / Wp); i <= Math.floor((cam.x + G.W - 1) / Wp); i++) ET.drawMap(ctx, G.cache, d, { x: cam.x - i * Wp, y: cam.y - j * Hp, w: G.W, h: G.H }, t, opts);
  }
  function curMap() { return WD.maps[P.shell.map] || mapData(P.shell.map); }
  // Someone whose only job on the map is to join the party leaves it once they have joined.
  function npcGone(n) {
    if (!WD.recruitOf) {
      WD.recruitOf = {};
      vals(G.b.story && G.b.story.records && G.b.story.records.evt_).forEach(function (e) {
        if (!e || e.trigger !== 'talk' || !e.npc) return;
        (function walk(l) { (l || []).forEach(function (c) { if (c && c.op === 'party' && c.act === 'join' && c.chr) WD.recruitOf[e.npc] = c.chr; if (c && c.op === 'if') { walk(c.then); walk(c['else']); } }); })(
          [].concat.apply([], (e.pages || []).map(function (pg) { return pg.cmds || []; })));
      });
    }
    var chr = WD.recruitOf[n.id];
    return !!chr && !!P.st && Array.isArray(P.st.party) && P.st.party.indexOf(chr) >= 0;
  }
  function npcAt(m, x, y) {
    var list = WD.npcsByMap[m.id] || [];
    for (var i = 0; i < list.length; i++) { if (npcGone(list[i])) continue; var p = actorPos(list[i]); if (p[0] === x && p[1] === y) return list[i]; }
    return null;
  }
  function featureAt(m, x, y, kind) { for (var i = 0; i < m.features.length; i++) { var f = m.features[i]; if (sameXY(f.at, x, y) && (!kind || f.kind === kind)) return f; } return null; }
  function exitAt(m, x, y) { for (var i = 0; i < m.exits.length; i++) if (sameXY(m.exits[i].at, x, y)) return m.exits[i]; return null; }
  function onShip(m, x, y) { return m.kind === 'overworld' && !!m.ow.sea[y * m.w + x]; }
  // ---------------------------------------------------------------- vehicles
  // P.shell.veh = {on: null | 'ship' | 'airship', ship: {x, y} | null, airship: {x, y} | null}. A vehicle the party holds the key
  // to sits parked on the overworld where it was left. Walking into it boards it. The ship sails on water only and the party
  // steps ashore onto the land it faces (A). The airship flies over anything except a gate that is still locked and lands on
  // open ground (A). On foot the party never enters water, even while it holds the ship. Both wrap around the world's edges.
  function vehOf() { var v = P.shell.veh; if (!isObj(v)) v = P.shell.veh = { on: null, ship: null, airship: null }; return v; }
  function mounted() { var m = curMap(); return m && m.kind === 'overworld' ? vehOf().on : null; }
  function parkedAt(x, y, kind) {
    var v = vehOf(), ks = kind ? [kind] : ['ship', 'airship'];
    for (var i = 0; i < ks.length; i++) { var q = v[ks[i]]; if (q && q.x === x && q.y === y) return ks[i]; }
    return null;
  }
  function footOk(ow, i, held) { return !ow.sea[i] && EW.overworld.walkable(ow, i, held, false) && ow.st[i] !== EW.overworld.ST.DOOR; }
  function shipOk(ow, i, held) { return !!ow.sea[i] && EW.overworld.walkable(ow, i, held, true); }
  function airOk(ow, i, held) { return ow.st[i] !== EW.overworld.ST.WALL && (ow.gateAt[i] < 0 || EW.overworld.walkable(ow, i, held, true)); }
  function vehicleSpriteRec(kind) {
    var all = artList('spr_');
    for (var i = 0; i < all.length; i++) { var sp = all[i]; if (sp.subject && sp.subject.kind === 'role' && sp.subject.ref === 'vehicle:' + kind) return sp; }
    return null;
  }
  // The ocean: the largest body of water on the overworld. The ship first appears there, so it can reach every shore.
  function mainSea(m) {
    if (WD.seaMain) return WD.seaMain;
    var W = m.w, H = m.h, sea = m.ow.sea, comp = new Int32Array(W * H), best = -1, bestN = 0, id = 0;
    for (var s0 = 0; s0 < W * H; s0++) {
      if (!sea[s0] || comp[s0]) continue;
      id++; var q = [s0], qi = 0; comp[s0] = id;
      while (qi < q.length) {
        var i = q[qi++], x = i % W, y = (i - x) / W;
        [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { var nx = x + d[0], ny = y + d[1]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) return; var j = ny * W + nx; if (sea[j] && !comp[j]) { comp[j] = id; q.push(j); } });
      }
      if (q.length > bestN) { bestN = q.length; best = id; }
    }
    var out = new Uint8Array(W * H);
    for (var k = 0; k < W * H; k++) if (comp[k] === best) out[k] = 1;
    WD.seaMain = out;
    return out;
  }
  // Where a vehicle the party has just earned first appears: the nearest fitting cell to where the party is.
  function placeVehicle(kind, origin) {
    var m = WD.maps[WD.owRec.id] || mapData(WD.owRec.id), ow = m.ow, held = heldKeys(), W = m.w, H = m.h, v = vehOf();
    if (kind === 'ship') {
      // Prefer a shore the party can walk to: flood the land from the origin and take the first coast cell of the main sea.
      var ls = new Uint8Array(W * H), lq = [origin[1] * W + origin[0]], lqi = 0, D4 = [[1, 0], [-1, 0], [0, 1], [0, -1]], ms = mainSea(m);
      ls[lq[0]] = 1;
      while (lqi < lq.length) {
        var li = lq[lqi++], lx = li % W, ly = (li - lx) / W;
        for (var di = 0; di < 4; di++) {
          var ax = lx + D4[di][0], ay = ly + D4[di][1];
          if (ax < 0 || ay < 0 || ax >= W || ay >= H) continue;
          var aj = ay * W + ax;
          if (ms[aj] && ow.gateAt[aj] < 0 && !(v.airship && v.airship.x === ax && v.airship.y === ay)) return { x: ax, y: ay };
          if (!ls[aj] && footOk(ow, aj, held)) { ls[aj] = 1; lq.push(aj); }
        }
      }
    }
    var seen = new Uint8Array(W * H), q = [origin[1] * W + origin[0]], qi = 0;
    seen[q[0]] = 1;
    while (qi < q.length) {
      var i = q[qi++], x = i % W, y = (i - x) / W;
      var other = kind === 'ship' ? v.airship : v.ship;
      if (!(other && other.x === x && other.y === y)) {
        if (kind === 'ship' && mainSea(m)[i] && ow.gateAt[i] < 0) {
          var land = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(function (d) { var nx = x + d[0], ny = y + d[1]; return nx >= 0 && ny >= 0 && nx < W && ny < H && footOk(ow, ny * W + nx, held) && !WD.siteAt[ny * W + nx]; });
          if (land) return { x: x, y: y };
        }
        if (kind === 'airship' && i !== origin[1] * W + origin[0] && footOk(ow, i, held) && ow.gateAt[i] < 0 && !WD.siteAt[i]) return { x: x, y: y };
      }
      [[1, 0], [-1, 0], [0, 1], [0, -1]].forEach(function (d) { var nx = x + d[0], ny = y + d[1]; if (nx < 0 || ny < 0 || nx >= W || ny >= H) return; var j = ny * W + nx; if (!seen[j]) { seen[j] = 1; q.push(j); } });
    }
    return null;
  }
  function ensureVehicles() {
    if (!P.shell || !WD.owRec) return;
    var held = heldKeys(), v = vehOf(), m = curMap(), origin = null;
    ['ship', 'airship'].forEach(function (k) {
      if (!held['vehicle:' + k] || v[k] || v.on === k) return;
      if (!origin) {
        if (m && m.kind === 'overworld') origin = [P.shell.x, P.shell.y];
        else { var se = siteEnterOf(P.shell.map); origin = se && Array.isArray(se.entrance) ? se.entrance.slice() : (WD.owRec.start || [0, 0]).slice(); }
      }
      var at = placeVehicle(k, origin);
      if (at) v[k] = at;
    });
  }
  function board(kind) {
    var v = vehOf(); v[kind] = null; v.on = kind; P.statusMemo = null;
    sfx('ui', 'confirm'); toast(kind === 'ship' ? 'You board the ship. Press A facing the shore to step off.' : 'You board the airship. Press A over open ground to land.');
  }
  function stepInto(x, y) { var w = P.walker; w.moving = { from: [w.x, w.y], t: 0 }; w.x = x; w.y = y; w.blocked = null; }
  // A on the overworld: step off the ship, land the airship, or board a vehicle standing ahead or underfoot. True when it acted.
  function vehicleInteract() {
    var m = curMap(), w = P.walker, v = vehOf(), held = heldKeys(), ow = m.ow, f = facing(), W = m.w;
    var inb = f[0] >= 0 && f[1] >= 0 && f[0] < m.w && f[1] < m.h, fi = f[1] * W + f[0], here = w.y * W + w.x;
    if (v.on === 'ship') {
      if (inb && footOk(ow, fi, held) && !parkedAt(f[0], f[1])) { v.ship = { x: w.x, y: w.y }; v.on = null; toast('You step ashore.'); sfx('ui', 'confirm'); stepInto(f[0], f[1]); return true; }
      toast('The ship can only land on open shore.'); sfx('ui', 'error'); return true;
    }
    if (v.on === 'airship') {
      if (footOk(ow, here, held) && ow.gateAt[here] < 0 && !WD.siteAt[here]) { v.airship = { x: w.x, y: w.y }; v.on = null; toast('The airship is moored here.'); sfx('ui', 'confirm'); return true; }
      toast('There is no place to land here.'); sfx('ui', 'error'); return true;
    }
    if (parkedAt(w.x, w.y, 'airship')) { board('airship'); return true; }
    var pk = inb ? parkedAt(f[0], f[1]) : null;
    if (pk) { stepInto(f[0], f[1]); return true; }
    return false;
  }
  function passable(m, x, y, held, ctx) {
    if (x < 0 || y < 0 || x >= m.w || y >= m.h) return false;
    if (m.kind === 'overworld') {
      var i = y * m.w + x, vo = ctx ? ctx.mode : vehOf().on;
      if (m.ow.st[i] === EW.overworld.ST.DOOR) return false;
      if (vo === 'airship') return airOk(m.ow, i, held);
      if (vo === 'ship') return shipOk(m.ow, i, held);
      if (ctx ? ctx.shipHere(x, y) : parkedAt(x, y, 'ship')) return true;
      return footOk(m.ow, i, held);
    }
    if (!(ET.flagsAt(G.b.art, m, x, y) & ET.FLAGS.passable)) return false;
    var lock = featureAt(m, x, y, 'lock');
    if (lock && !(lock.requires || []).every(function (k) { return held[k]; })) return false;
    if (npcAt(m, x, y)) return false;
    return true;
  }
  // A move into a site entrance or an exit tile is a transfer, whether or not the tile itself can be stood on.
  function transferFor(m, x, y, held, quiet, mode) {
    if (m.kind === 'overworld') {
      if (x < 0 || y < 0 || x >= m.w || y >= m.h || (mode === undefined ? vehOf().on : mode)) return null;
      var site = WD.siteAt[y * m.w + x];
      if (!site || !site.enter) return null;
      if (!siteOpen(site, held)) return quiet ? null : { refused: 'The way into ' + nameOf(site.site) + ' is barred for now.' };
      return { map: site.enter.map, at: site.enter.at.slice(), dir: 'up' };
    }
    var ex = exitAt(m, x, y);
    if (!ex || !ex.to) return null;
    return { map: ex.to.map, at: ex.to.at.slice(), dir: ex.kind === 'overworld' ? 'down' : P.walker ? P.walker.dir : 'down' };
  }
  function makeWalker() {
    P.walker = createWalker([P.shell.x, P.shell.y], P.shell.dir, {
      canEnter: function (x, y) { return passable(curMap(), x, y, heldKeys()); },
      wrap: wrapCell,
      before: function (w, x, y) {
        var t = transferFor(curMap(), x, y, heldKeys());
        if (!t) return false;
        if (t.refused) { toast(t.refused); w.blocked = [x, y]; return true; }
        transfer(t);
        return true;
      },
      bump: function (w, x, y) { bumpInto(x, y); },
      arrive: function (w) { arrived(w); }
    });
    ensureVehicles();
  }
  function syncShell() { if (P.walker) { P.shell.x = P.walker.x; P.shell.y = P.walker.y; P.shell.dir = P.walker.dir; } }
  function transfer(t, o) {
    o = o || {};
    var m = mapData(t.map);
    if (!m) { toast('That way leads nowhere.'); return false; }
    var from = P.shell.map, v0 = P.shell.veh, cm0 = WD.maps[from];
    if (v0 && v0.on && cm0 && cm0.kind === 'overworld' && m.kind !== 'overworld') { v0[v0.on] = { x: P.shell.x, y: P.shell.y }; v0.on = null; }
    P.shell.map = t.map; P.shell.x = t.at[0]; P.shell.y = t.at[1]; P.shell.dir = t.dir || P.shell.dir;
    makeWalker();
    P.actors = {};
    if (!o.silent && !FX.fadeMs && !FX.wait) { FX.fade = 1; FX.fadeFrom = 1; FX.fadeTo = 0; FX.fadeMs = 240; FX.fadeT = 0; FX.after = null; }
    if (from !== t.map) {
      noteVisit(t.map);
      P.enterPending = t.map;
      P.storyMusic = null;
      banner(placeName(m));
      if (!o.noMusic) playMusic(locationMusic());
      if (!o.noAuto) autosave();
    }
    if (!o.noStory) afterQuiet();
    return true;
  }
  function placeName(m) {
    if (m.kind === 'overworld') { var c = continentAt(P.shell.x, P.shell.y); return c ? c.label || c.continent : G.title; }
    return shortName(String(m.rec.name || '').replace(/, floor \d+$/, '')) + (m.rec.floors > 1 ? ' ' + m.rec.floor + 'F' : '');
  }
  function continentAt(x, y) {
    var ow = WD.ow, k = ow.region[y * ow.w + x], reg = k >= 0 ? ow.regions[k] : null;
    if (!reg) return null;
    var rec = (WD.owRec.continents || []).filter(function (c) { return c.continent === reg.continent; })[0];
    return rec || { continent: reg.continent, label: reg.continent };
  }

  // ---------------------------------------------------------------- the story seam: what the player may do here
  function movesNow() { return P.st && !P.st.run && !P.st.ending ? H.moves(G.game, P.st) : []; }
  function evtAt(id) { var e = storyRec(id); return e && Array.isArray(e.at) ? e.at : null; }
  function stepMoveAt(mapId, x, y) { return movesNow().filter(function (mv) { return mv.by === 'step' && mv.map === mapId && sameXY(evtAt(mv.evt), x, y); })[0] || null; }
  function talkMove(npcId) { return movesNow().filter(function (mv) { return mv.npc === npcId && (mv.by === 'talk' || mv.by === 'dialogue'); })[0] || null; }
  function arrived(w) {
    syncShell();
    P.shell.steps++;
    walkHeal();
    maybeExitHint();
    try { syncPass(); } catch (e) { /* the pass keeps its drawn tiles */ }
    if (P.shell.safe > 0) P.shell.safe--;
    var m = curMap();
    if (m.kind === 'overworld') { var pk = parkedAt(w.x, w.y); if (pk && !vehOf().on) board(pk); }
    if (w.steps % 2 === 0) sfx('sfx', 'step');
    var mv = stepMoveAt(m.id, w.x, w.y);
    if (mv) { play(mv); return; }
    if (rollEncounter(m, w.x, w.y)) return;
    afterQuiet();
  }
  function facing() { var w = P.walker, d = DIRS[w.dir]; return wrapCell(w.x + d[0], w.y + d[1]) || [w.x + d[0], w.y + d[1]]; }
  function bumpInto(x, y) {
    var m = curMap(), mv = stepMoveAt(m.id, x, y);
    if (mv) { play(mv); return; }
    var lock = m.kind !== 'overworld' && featureAt(m, x, y, 'lock');
    if (lock) { toast('The door is locked. A key lies somewhere on this floor.'); sfx('ui', 'error'); return; }
    var ch = m.kind !== 'overworld' && featureAt(m, x, y, 'chest');
    if (ch) openChest(m, ch);
  }
  // A: talk to the person ahead, open the chest ahead, or trigger an event on the cell ahead or underfoot.
  function interact() {
    if (P.mode !== 'field' || !P.walker || P.walker.moving) return;
    var m = curMap(), f = facing(), mv = stepMoveAt(m.id, f[0], f[1]) || stepMoveAt(m.id, P.walker.x, P.walker.y);
    if (mv) { play(mv); return; }
    if (m.kind === 'overworld' && vehicleInteract()) return;
    var npc = npcAt(m, f[0], f[1]);
    if (npc) { talkTo(npc); return; }
    var ch = m.kind !== 'overworld' && featureAt(m, f[0], f[1], 'chest');
    if (ch) { openChest(m, ch); return; }
    // A counter or table between the hero and a person: when the cell ahead is a solid, empty cell indoors, reach one more.
    if (m.kind !== 'overworld' && !passable(m, f[0], f[1], heldKeys())) {
      var d = DIRS[P.walker.dir], far = npcAt(m, f[0] + d[0], f[1] + d[1]);
      if (far) talkTo(far);
    }
  }
  function talkTo(npc) {
    var w = P.walker;
    P.actors[npc.id] = P.actors[npc.id] || {};
    P.actors[npc.id].dir = OPPOSITE[w.dir];
    noteTalk(npc.id);
    var mv = talkMove(npc.id), shop = isShopkeeper(npc) ? shopFor(npc) : null;
    if (shop) {
      var open = function () { shopMenu(shop, npc, 'buy'); }, seeds = tradeOf(npc) === 'seeds';
      // The Story's armor shop talk is about coats of mail; this counter sells seeds, so it speaks for itself.
      // A quest page (by talk) always plays. The role talk (by dialogue) is the Story's: its armor shop lines are about coats
      // of mail, so the seed counter replaces them, and the weapon counter adds a word about the armor it also sells.
      if (mv && mv.by === 'talk') play(mv, open);
      else if (mv && !seeds) play(mv, tradeOf(npc) === 'arms' ? function () { sayLocal(npc.id, ['I fit armor as well, coats and rings for each of you.'], open); } : open);
      else sayLocal(npc.id, seeds ? seedLines(npc) : [tradeGreeting(tradeOf(npc))], open);
      return;
    }
    if (npc.role === 'innkeeper') { if (mv) play(mv, function () { innFlow(npc, true); }); else innFlow(npc); return; }
    if (mv) { play(mv); return; }
    sayLocal(npc.id, [fallbackLine(npc)]);
  }
  function fallbackLine(npc) {
    var r = String(npc.role || npc.archetype || '');
    if (/shop|merchant/.test(r) || /^shop/.test(npc.slot || '')) return tradeGreeting(tradeOf(npc));
    if (/guard/.test(r)) return 'Keep your wits about you beyond the walls.';
    if (/priest|church/.test(r) || npc.slot === 'church') return 'May the light keep you on your road.';
    if (/elder/.test(r)) return 'The old roads remember every traveler.';
    if (/child/.test(r)) return 'Are you really going out there?';
    return 'Safe travels, friend.';
  }
  function openChest(m, ch) {
    var k = m.id + '@' + ch.at[0] + ',' + ch.at[1];
    if (P.shell.opened[k]) { sayLocal(null, ['The chest is empty.']); return; }
    if (ch.prize) { sayLocal(null, ['The chest is sealed. Its prize is not yours to take yet.']); return; }
    P.shell.opened[k] = 1;
    sfx('ui', 'confirm');
    try {
      var found = ES.objectives.chest(P.st, G.game.idx, m.id, ch.at);
      if (found.length) { sayLocal(null, ['Inside the chest: ' + found.map(function (d) { return nameOf(d.itm); }).join(', ') + '.']); return; }
    } catch (e) { /* no objectives */ }
    if (typeof ch.item === 'string' && /^item:key:/.test(ch.item)) {
      P.shell.keys[ch.item] = 1;
      sayLocal(null, ['Inside the chest lies a small key. It must open a door on this floor.']);
      return;
    }
    var ci = G.chIdx[P.st.chapter] || 0, gil = 40 + 30 * ci + (hash32(k) % 25);
    // A blend: about half the chests hold gil, the rest a consumable, the dearer ones turning up as the chapters go on.
    var cons = rulesList('itm_').filter(function (r) { return r.kind === 'consumable' && r.effect && num(r.price, 0) > 0; }).sort(function (a, b) { return num(a.price, 0) - num(b.price, 0); });
    if (cons.length && hash32(k + 't') % 100 >= 45) {
      var top = Math.min(cons.length, 2 + ci), pick = cons[hash32(k + 'i') % top], qty = 1 + (hash32(k + 'q') % 3 === 0 ? 1 : 0);
      P.shell.purse.loot = P.shell.purse.loot || {};
      P.shell.purse.loot[pick.id] = num(P.shell.purse.loot[pick.id], 0) + qty;
      sayLocal(null, ['Inside the chest: ' + (qty > 1 ? qty + ' ' : '') + (pick.name || pick.id) + '.']);
      return;
    }
    P.shell.purse.gil += gil;
    sayLocal(null, ['Inside the chest: ' + gil + ' gil.']);
  }

  // ---------------------------------------------------------------- playing a move (the answers loop)
  var IX = null;
  function play(mv, after) { begin({ kind: 'move', move: mv, st0: copy(P.st), after: after || null }); }
  function begin(o) {
    stopWalking();
    IX = { kind: o.kind, move: o.move || null, st0: o.st0, answers: [], shown: 0, effects: [], q: null, res: null, local: o.local || null, done: o.done || null, after: o.after || null };
    P.mode = 'event';
    rerun();
  }
  function rerun() {
    if (IX.local) { IX.effects = IX.local.map(function (e) { return { e: e, ctx: {} }; }); IX.q = null; IX.res = null; nextEffect(); return; }
    var effs = [], k = 0, q = null;
    var hooks = {
      effect: function (e, ctx) { effs.push({ e: e, ctx: ctx }); },
      decide: function (question, ctx) { if (k < IX.answers.length) return IX.answers[k++]; if (!q) q = { question: question, ctx: ctx }; return undefined; }
    };
    var sp = IX.kind === 'new' ? startParty() : null, r = IX.kind === 'new' ? H.newGame(G.game, sp ? { party: sp } : {}, hooks) : H.play(G.game, IX.st0, IX.move, hooks);
    IX.effects = effs; IX.q = q; IX.res = r;
    nextEffect();
  }
  function answer(v) { TXT.cur = null; IX.answers.push(v); IX.q = null; rerun(); }
  function nextEffect() {
    if (!IX) return;
    if (IX.shown < IX.effects.length) { var it = IX.effects[IX.shown++]; present(it.e, it.ctx); return; }
    if (IX.q) { ask(IX.q); return; }
    finish();
  }
  function finish() {
    var ix = IX, r = ix.res;
    IX = null;
    TXT.cur = null;
    if (ix.local) { if (ix.kind === 'scene') { STAGE = {}; CAMFX = null; P.actors = {}; if (FX.fade > 0 && !FX.fadeMs) { FX.fadeFrom = FX.fade; FX.fadeTo = 0; FX.fadeMs = 400; FX.fadeT = 0; FX.after = null; } } P.mode = 'field'; if (ix.done) ix.done(); afterQuiet(true); return; }
    STAGE = {}; CAMFX = null;
    if (r && Array.isArray(r.steps) && !(r.error && r.error.code === 'undecided')) r.steps.forEach(function (s) { P.played.push(s); });
    if (r && r.error && r.error.code !== 'undecided') { P.faults.push(r.error); if (window.console) console.warn('[saga] ' + r.error.code + ': ' + r.error.message); }
    (r && r.faults || []).forEach(function (f) { P.faults.push(f); });
    if (r && r.state && !(r.error && r.error.code === 'undecided')) P.st = r.state;
    // Someone who comes back takes the place they had.
    (ix.back || []).forEach(function (x) { placeBack(P.st.party, x); });
    if (r && r.gameover) { gameOver(); return; }
    if (P.st && P.st.ending) { ending(); return; }
    P.mode = 'field';
    // Music (or silence) a cutscene called for ends with it: the place it leaves the player in plays its own again.
    if (ix.music && ix.staged && P.storyMusic) { P.storyMusic = null; playMusic(locationMusic()); }
    if (ix.kind === 'new') { P.enterPending = P.shell.map; if (!P.storyMusic) playMusic(locationMusic()); }
    autosave();
    if (ix.after) { ix.after(); return; }
    afterQuiet();
  }
  // Called whenever the player stands still with nothing running: entering a map (mapEnter, once per arrival), then any
  // autorun that passes on this map. ENGINE_STORY's chain already runs autoruns on the map a move named; this catches the
  // ones a walk, a transfer, or a loaded save brings the player to.
  function afterQuiet(noAuto) {
    if (P.mode !== 'field' || !P.st || P.st.ending) return;
    if (curMap() && curMap().kind === 'overworld') ensureVehicles();
    var m = curMap(), list = movesNow(), mv = null;
    if (P.enterPending === m.id) { P.enterPending = null; mv = list.filter(function (x) { return x.by === 'mapEnter' && x.map === m.id; })[0] || null; }
    if (!mv && !noAuto) {
      var h = H.hash(P.st, G.game);
      // Highest priority first, then ID: the same order the story engine uses after a move.
      var pr = function (x) { return num((storyRec(x.evt) || {}).priority, 0); };
      mv = list.filter(function (x) { return x.by === 'autorun' && x.map === m.id && P.lastAuto !== x.evt + '@' + h; }).sort(function (p, q) { return pr(q) - pr(p) || (p.evt < q.evt ? -1 : p.evt > q.evt ? 1 : 0); })[0] || null;
      if (mv) P.lastAuto = mv.evt + '@' + h;
    }
    if (mv) play(mv);
  }
  function sayLocal(speaker, lines, done) { begin({ kind: 'local', local: [{ kind: 'text', speaker: speaker, por: null, lines: lines }], done: done }); }

  // ---------------------------------------------------------------- effects
  var STAGE = {}, CAMFX = null;
  var TXT = { cur: null }, FX = { fade: 0, fadeTo: 0, fadeMs: 0, fadeT: 0, wait: 0, flash: null, banner: null, shake: 0 };
  function present(e, ctx) {
    if (!isObj(e)) { nextEffect(); return; }
    switch (e.kind) {
      case 'text': showText(e); return;
      case 'fade': {
        var frames = clamp(num(e.frames, 30), 1, 600);
        FX.fadeFrom = FX.fade; FX.fadeTo = e.to === 'out' ? 1 : 0; FX.fadeMs = frames * 1000 / 60; FX.fadeT = 0; FX.after = nextEffect;
        return;
      }
      case 'wait': FX.wait = clamp(num(e.frames, 30), 1, 600) * 1000 / 60; FX.after = nextEffect; return;
      case 'card': {
        var hold = e.hold === undefined ? 180 : clamp(num(e.hold, 180), 0, 600);
        FX.card = { e: e, t: 0, inMs: 600, hold: hold > 0 ? hold * 1000 / 60 : 0, outMs: 500, out: false, outT: 0 };
        return;
      }
      case 'flash': FX.flash = { t: 0, ms: clamp(num(e.frames, 20), 1, 120) * 1000 / 60, color: e.color || 'white' }; FX.wait = FX.flash.ms * 0.6; FX.after = nextEffect; return;
      case 'shake': FX.shake = { t: 0, ms: clamp(num(e.frames, 40), 1, 300) * 1000 / 60, power: clamp(num(e.power, 2), 1, 3) }; nextEffect(); return;
      case 'music':
        if (IX) IX.music = true;
        if (e.stop === true) { stopMusic(400); P.storyMusic = 'stop'; }
        else if (e.mus) { P.storyMusic = e.mus; playTrack(e.mus); }
        else if (e.role) { P.storyMusic = e.role; playMusic(e.role); }
        nextEffect(); return;
      case 'sfx': if (e.sfx) playSfxId(e.sfx); nextEffect(); return;
      case 'face': {
        var fw = sceneWho(e.who);
        if (fw === 'player') { if (P.walker && DIRS[e.dir]) P.walker.dir = e.dir; }
        else if (STAGE[fw]) STAGE[fw].dir = e.dir;
        else { P.actors[e.who] = P.actors[e.who] || {}; P.actors[e.who].dir = e.dir; }
        nextEffect(); return;
      }
      case 'spawn': if (Array.isArray(e.at)) STAGE[e.chr] = { chr: e.chr, look: e.look || null, ghost: e.ghost === true, map: P.shell.map, at: [e.at[0], e.at[1]], dir: DIRS[e.dir] ? e.dir : 'down' }; nextEffect(); return;
      case 'despawn': delete STAGE[e.chr]; nextEffect(); return;
      case 'pan': {
        var pw = P.walker, from = CAMFX && CAMFX.cur ? CAMFX.cur.slice() : [pw ? pw.fx : e.at[0], pw ? pw.fy : e.at[1]];
        CAMFX = { from: from, to: [e.at[0], e.at[1]], t: 0, ms: clamp(num(e.frames, 60), 1, 600) * 1000 / 60, cur: from.slice() };
        FX.wait = CAMFX.ms; FX.after = nextEffect; return;
      }
      case 'panBack': {
        if (!CAMFX) { nextEffect(); return; }
        CAMFX = { from: CAMFX.cur.slice(), to: [0, 0], t: 0, ms: clamp(num(e.frames, 60), 1, 600) * 1000 / 60, cur: CAMFX.cur.slice(), follow: true };
        FX.wait = CAMFX.ms; FX.after = nextEffect; return;
      }
      case 'moveActor': startMoveActor(e); return;
      case 'changeMap': {
        STAGE = {}; CAMFX = null;  // a new map is a new stage
        if (IX) IX.staged = true;
        var at = Array.isArray(e.at) ? e.at : (worldRec(e.map) && worldRec(e.map).kind === 'overworld' ? WD.owRec.start : null);
        var dest = mapData(e.map);
        if (dest && !at) { var ex = dest.exits[0]; at = ex ? ex.arrive : [Math.floor(dest.w / 2), Math.floor(dest.h / 2)]; }
        if (dest) transfer({ map: e.map, at: at, dir: DIRS[e.dir] ? e.dir : P.shell.dir }, { noStory: true, noAuto: true, silent: true });
        nextEffect(); return;
      }
      case 'vehicle': {
        var vm = curMap(), vw = P.walker;
        var vk = e.vehicle || e.kind;
        if (vm && vm.kind === 'overworld' && vw && (vk === 'ship' || vk === 'airship')) {
          var vv = vehOf();
          // A vessel a scene borrows goes back where it was, so a cutscene never moves the party's own ship or hands them one.
          if (e.act === 'leave') { if (vv.on === vk) { vv.on = null; vv[vk] = FX.lent ? FX.lent[vk] || null : { x: vw.x, y: vw.y }; } FX.lent = null; }
          else { FX.lent = { ship: copy(vv.ship), airship: copy(vv.airship) }; vv.on = vk; vv[vk] = null; }
          syncShell();
        } else toast(e.act === 'leave' ? 'You leave the vessel.' : 'A vessel is yours to command.');
        nextEffect(); return;
      }
      case 'questStage':
        if (e.changed) toast(e.fail ? 'Quest failed.' : e.done ? 'Quest complete: ' + (e.label || nameOf(e.qst)) : 'Quest: ' + (e.label || nameOf(e.qst)));
        nextEffect(); return;
      case 'giveItem': toast('Received ' + nameOf(e.itm) + (/^mat_/.test(e.itm) ? ' (Seed)' : '') + (e.qty > 1 ? ' x' + e.qty : '') + '.'); sfx('ui', 'confirm'); nextEffect(); return;
      case 'takeItem': toast('Handed over ' + nameOf(e.itm) + '.'); nextEffect(); return;
      case 'gil': if (e.by) toast((e.by > 0 ? 'Received ' : 'Paid ') + Math.abs(e.by) + ' gil.'); nextEffect(); return;
      case 'party': {
        // A scene played by itself only shows this; in the story the party really changes, and what they carry goes with them.
        var had = null;
        if (!IX.local) {
          var was = IX.party || (IX.st0 && IX.st0.party && IX.st0.party.length ? IX.st0.party.slice() : rosterAll());
          if (e.act === 'leave' && was.indexOf(e.chr) >= 0) had = carryOff(e.chr, was);
          if (e.act !== 'leave' && was.indexOf(e.chr) < 0 && awayOf(e.chr)) { had = carryHome(e.chr, was); IX.back = (IX.back || []).concat([{ chr: e.chr, pos: had.pos }]); }
          IX.party = Array.isArray(e.party) ? e.party.slice() : was;
          // The party is this from here on, so a battle later in the same event is fought without them, or with them again.
          if (P.st) { P.st.party = IX.party.slice(); (IX.back || []).forEach(function (x) { placeBack(P.st.party, x); }); }
        }
        var gearToo = !!had && (had.equipment.length > 0 || had.materia.length > 0);
        toast(nameOf(e.chr) + (e.act === 'leave' ? ' leaves the party' + (gearToo ? ', and everything they carry goes with them.' : '.') : had ? ' is back in the party' + (gearToo ? ', with everything they had.' : '.') : ' joins the party.'));
        P.statusMemo = null; nextEffect(); return;
      }
      case 'choice': TXT.choice = e; nextEffect(); return;
      case 'startBattle': TXT.battle = e; FX.flash = { t: 0, ms: 420 }; sfx('ui', 'ready'); FX.wait = 380; FX.after = nextEffect; return;
      case 'error': P.faults.push(e); if (window.console) console.warn('[saga] story: ' + e.message); nextEffect(); return;
      default: nextEffect();
    }
  }
  // Who a scene step means: the player, someone on the stage, or a person on the map. The party's leader is the player's own
  // sprite, so a scene that calls them by name moves the player, unless it placed them as a stage actor of their own.
  function sceneWho(id) { return !id || id === 'player' || (!STAGE[id] && id === roster()[0]) ? 'player' : id; }
  // One walker of a move: where it stands, how to turn it, and where to draw it between two cells.
  function sceneMover(id) {
    id = sceneWho(id);
    if (id === 'player') { var w = P.walker; return w ? { id: id, at: function () { return [w.x, w.y]; }, go: function (d, x, y) { w.dir = d; w.x = x; w.y = y; }, draw: function (x, y, dt) { w.fx = x; w.fy = y; w.walkT += dt; }, end: syncShell } : null; }
    var a = STAGE[id];
    if (!a) {
      var npc = worldRec(id);
      if (!npc || npc.map !== P.shell.map) return null;
      a = P.actors[id] = P.actors[id] || {}; if (!a.at) a.at = npc.at.slice();
    }
    return { id: id, at: function () { return a.at; }, go: function (d, x, y) { a.dir = d; a.at = [x, y]; }, draw: function (x, y) { a.fx = x; a.fy = y; }, end: function () { delete a.fx; delete a.fy; } };
  }
  // Everyone named walks the same path at once, ignoring collision as a cutscene does, gliding from cell to cell.
  var PACE = { slow: 1.8, fast: 0.6 };
  function startMoveActor(e) {
    var path = Array.isArray(e.path) ? e.path.filter(function (d) { return !!DIRS[d]; }) : [], who = [e.who].concat(Array.isArray(e.with) ? e.with : []).map(sceneMover).filter(Boolean);
    if (!path.length || !who.length) { nextEffect(); return; }
    FX.move = { who: who, path: path.slice(), t: 0, ms: STEP_MS * (PACE[e.pace] || 1), from: null };
  }
  function sceneWalking(id) { return !!FX.move && FX.move.who.some(function (w) { return w.id === id; }); }
  // The scene camera glides from where it is to the target, easing at both ends, and either stays there (pan) or hands the
  // view back to the player (panBack).
  function stepCam(dt) {
    var c = CAMFX; c.t = Math.min(c.ms, c.t + dt);
    var k = c.ms ? c.t / c.ms : 1, e = k * k * (3 - 2 * k), tx = c.follow && P.walker ? P.walker.fx : c.to[0], ty = c.follow && P.walker ? P.walker.fy : c.to[1];
    c.cur = [c.from[0] + (tx - c.from[0]) * e, c.from[1] + (ty - c.from[1]) * e];
    if (c.follow && c.t >= c.ms) CAMFX = null;
  }
  function stepMoveActor(dt) {
    var mv = FX.move;
    while (mv && dt >= 0) {
      if (!mv.from) {
        var d = mv.path.shift();
        mv.from = mv.who.map(function (w) { var a = w.at(); w.go(d, a[0] + DIRS[d][0], a[1] + DIRS[d][1]); return a; }); mv.t = 0;
      }
      var use = Math.min(dt, mv.ms - mv.t); mv.t += use; dt -= use;
      var k = mv.t / mv.ms;
      mv.who.forEach(function (w, i) { var a = mv.from[i], b = w.at(); w.draw(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, use); });
      if (k < 1) return;
      mv.from = null;
      if (!mv.path.length) { mv.who.forEach(function (w) { w.end(); }); FX.move = null; nextEffect(); return; }
      if (dt <= 0) return;
    }
  }
  function actorPos(npc) { var a = P.actors && P.actors[npc.id]; return a && a.at ? a.at : npc.at; }
  function drawPos(a, at) { return a && a.fx !== undefined ? [a.fx, a.fy] : at; }

  // ---- text
  function speakerOf(e) {
    var id = e.speaker;
    if (!id) return { name: null, por: e.por || null };
    var r = worldRec(id) || rulesRec(id);
    var por = e.por || (r && r.portrait) || null;
    if (!por && /^chr_/.test(id)) { var p = bySubject('por_', 'chr', id); por = p ? p.id : null; }
    return { name: r ? (/^chr_/.test(id) ? firstName(r.name || id) : (shopTitle(r) || shortName(r.name || id))) : String(id), por: por };
  }
  function showText(e) {
    var sp = speakerOf(e), hasPor = !!(sp.por && artRec(sp.por));
    var u = G.u, padX = 8 * u, porW = hasPor ? Math.round(G.T * 2.5) + 6 * u : 0, maxW = G.W - 8 * u - 2 * padX - porW;
    var lines = [];
    (Array.isArray(e.lines) ? e.lines : [String(e.lines || '')]).forEach(function (ln) { var w = EU.wrap(G.font, ln, maxW, 1); if (!w.length) w = ['']; lines = lines.concat(w); });
    var per = sp.name ? 3 : 3, pages = [];
    for (var i = 0; i < lines.length; i += per) pages.push(lines.slice(i, i + per));
    if (!pages.length) pages.push(['']);
    TXT.cur = { name: sp.name, por: hasPor ? sp.por : null, pages: pages, page: 0, shown: 0, t: 0, open: 0 };
    live((sp.name ? sp.name + ': ' : '') + (Array.isArray(e.lines) ? e.lines.join(' ') : ''));
  }
  function pageChars(t) { return t.pages[t.page].join('\n').length; }
  function advanceText() {
    var t = TXT.cur;
    if (!t) return;
    var n = pageChars(t);
    if (t.shown < n) { t.shown = n; return; }
    sfx('ui', 'move');
    if (t.page + 1 < t.pages.length) { t.page++; t.shown = 0; t.t = 0; return; }
    if (BT && BT.hold) { TXT.cur = null; BT.hold = false; return; }
    // A question asked right after a line keeps the line on screen beside its options.
    var nx = IX && IX.effects[IX.shown];
    if (!(nx && nx.e && nx.e.kind === 'choice')) TXT.cur = null;
    nextEffect();
  }

  // ---- questions
  function ask(q) {
    var question = q.question;
    if (question.kind === 'choice') { showChoice(question, TXT.choice); return; }
    if (question.kind === 'battle') {
      var trp = question.trp, eff = TXT.battle || {};
      startBattle({ trp: trp, canEscape: !!question.canEscape, canLose: !!question.canLose, moments: question.moments || [], source: 'story', done: function (outcome) { answer(OUTCOMES[outcome] || 'lose'); } });
      return;
    }
    answer(0);
  }
  function showChoice(q, eff) {
    var opts = q.options || [], cancel = eff && eff.cancel != null ? eff.cancel : null;
    var win = el('div', 'sg-win sg-win-right'), list = el('div', 'sg-list sg-scroll');
    if (eff && eff.prompt) win.appendChild(el('p', '', esc(eff.prompt)));
    opts.forEach(function (o, k) {
      var bt = item(o.text, '', function () { closeOverlay(); sfx('ui', 'confirm'); answer(k); });
      list.appendChild(bt);
    });
    win.appendChild(list);
    var cancelPos = -1;
    if (cancel != null) opts.forEach(function (o, k) { if (o.index === cancel) cancelPos = k; });
    openOverlay(win, { kind: 'choice', back: cancelPos >= 0 ? function () { closeOverlay(); sfx('ui', 'cancel'); answer(cancelPos); } : null, keepText: true, px: true });
    live('Choose: ' + opts.map(function (o) { return o.text; }).join(', '));
  }

  // ---------------------------------------------------------------- party (Day 146 WSX.buildParty)
  function epsFor(chId) { var l = rulesList('eps_'); for (var i = 0; i < l.length; i++) if (l[i].chapter === chId) return l[i]; return null; }
  function bestGear(slot, weaponClass, tier) {
    var best = null;
    rulesList('eqp_').forEach(function (e) {
      if (e.slot !== slot) return;
      if (slot === 'weapon' && e.weaponClass && weaponClass && String(e.weaponClass).toLowerCase() !== String(weaponClass).toLowerCase()) return;
      var t = num(e.tier, 1);
      if (t > tier) return;
      if (!best || t > num(best.tier, 1) || (t === num(best.tier, 1) && num(e.price) > num(best.price))) best = e;
    });
    return best;
  }
  function slotsOf(members) {
    var slots = [];
    members.forEach(function (m, mi) {
      (m.equipment || []).forEach(function (eid) {
        var e = rulesRec(eid), lay = e && isObj(e.slotLayout) ? e.slotLayout : null, n = lay ? Math.max(0, Math.min(8, num(lay.count))) : 0;
        for (var i = 0; i < n; i++) slots.push({ mi: mi, eqp: eid, slot: i, links: (lay.links || []).filter(function (l) { return Array.isArray(l) && (l[0] === i || l[1] === i); }), used: false });
      });
    });
    return slots;
  }
  function placeMateria(members, matIds) {
    var slots = slotsOf(members);
    var mats = (matIds || []).map(rulesRec).filter(Boolean);
    var supports = mats.filter(function (m) { return m.kind === 'support'; }), others = mats.filter(function (m) { return m.kind !== 'support'; });
    function free(eqp, mi, s) { for (var i = 0; i < slots.length; i++) if (slots[i].mi === mi && slots[i].eqp === eqp && slots[i].slot === s && !slots[i].used) return slots[i]; return null; }
    function put(sl, m) { sl.used = true; members[sl.mi].materia.push({ eqp: sl.eqp, slot: sl.slot, mat: m.id, ap: 0 }); }
    supports.forEach(function (sm) {
      var partner = others[0], done = false;
      slots.forEach(function (sl) {
        if (done || sl.used) return;
        sl.links.forEach(function (l) {
          if (done) return;
          var o = l[0] === sl.slot ? l[1] : l[0], os = free(sl.eqp, sl.mi, o);
          if (!os) return;
          put(sl, sm); done = true;
          if (partner) { put(os, partner); others.shift(); }
        });
      });
      if (!done) others.push(sm);
    });
    var mi = 0;
    others.forEach(function (m) {
      var tries = 0, sl = null;
      while (!sl && tries < members.length) {
        for (var i = 0; i < slots.length; i++) if (!slots[i].used && slots[i].mi === (mi + tries) % members.length) { sl = slots[i]; break; }
        tries++;
      }
      if (!sl) for (var j = 0; j < slots.length; j++) if (!slots[j].used) { sl = slots[j]; break; }
      if (sl) { put(sl, m); mi = (sl.mi + 1) % Math.max(1, members.length); }
    });
    return members;
  }
  // ---------------------------------------------------------------- leveling
  // Charter battle option "leveling": exp (the default) means every character earns experience from battles and levels on
  // the exp curve; chapter means levels follow the chapter's target as before. In exp mode a floor keeps a character within
  // "levelFloor" levels of the chapter's target (default 5, 0 for none), so a player who skips grinding is never stranded.
  function levelingMode() { var b = ((G.b.charter.ruleset || {}).battle) || {}; return b.leveling === 'chapter' ? 'chapter' : 'exp'; }
  function levelSlack() { var b = ((G.b.charter.ruleset || {}).battle) || {}; return b.levelFloor == null ? 5 : Math.max(0, Math.floor(num(b.levelFloor, 5))); }
  function expAt(L) { return L <= 1 ? 0 : Math.floor(40 * Math.pow(L - 1, 2.1)); }
  function levelForExp(x) { var L = 1; while (L < 99 && expAt(L + 1) <= x) L++; return L; }
  function targetLevelOf(chId) { var eps = epsFor(chId); return eps ? Math.max(1, Math.min(99, Math.round(num(eps.targetLevel, 1)))) : 10; }
  function floorLevel(chId) { return Math.max(1, targetLevelOf(chId) - levelSlack()); }
  // Someone with no experience on the books yet (a new companion) joins level with the party's average, a little behind.
  function expOf(chr, chId) {
    var book = P.shell.exp = P.shell.exp || {};
    if (book[chr] == null) {
      var known = keys(book).map(function (k) { return num(book[k], 0); }), avg = known.length ? known.reduce(function (a, b) { return a + b; }, 0) / known.length : 0;
      book[chr] = Math.max(expAt(floorLevel(chId)), Math.round(avg * 0.9));
    }
    return num(book[chr], 0);
  }
  function levelOf(chr, chId) {
    if (levelingMode() === 'chapter') return targetLevelOf(chId);
    return Math.max(floorLevel(chId), levelForExp(expOf(chr, chId)));
  }
  // A save or Test Play start that carries no experience begins everyone at the chapter's target level.
  function seedExp(chId) { var at = expAt(targetLevelOf(chId)); P.shell.exp = {}; roster().concat(rosterAll()).forEach(function (id) { P.shell.exp[id] = at; }); }
  // The Status screen's experience bar: total experience over the amount that reaches the next level. The bar fills with
  // the progress between this level's threshold and the next one. Empty in chapter mode, where there is nothing to earn.
  function expBarHtml(chr, level) {
    if (levelingMode() === 'chapter') return '';
    var x = expOf(chr, P.st.chapter), L = clamp(level, 1, 99);
    if (L >= 99) return '<div>EXP ' + x + ' / max</div>' + bar(1, 1, 'exp');
    var lo = expAt(L), hi = expAt(L + 1);
    return '<div>EXP ' + x + ' / ' + hi + '</div>' + bar(Math.max(0, x - lo), hi - lo, 'exp');
  }
  // Stats of one member at a given level, read back from ENGINE_BATTLE the way the Status screen does.
  function statsAtLevel(chr, level) {
    try {
      var ms = partyBase(), m = ms.filter(function (x) { return x.chr === chr; })[0]; if (!m) return null;
      m.level = level;
      var trp = rulesList('trp_')[0], S = initBattle({ ruleset: G.b.charter.ruleset, records: G.b.rules, party: ms, troopId: trp ? trp.id : null, weatherId: null }, 1, { waitMode: true });
      var u = S.units.filter(function (x) { return x.side === 'party' && x.ref === chr; })[0];
      return u ? u.stats : null;
    } catch (e) { return null; }
  }
  // Awards a won battle's experience: each fighter still standing earns the whole amount. Reserves and the fallen earn
  // nothing. Returns the level ups, each with the stat gains.
  function awardExp(res) {
    var total = Math.max(0, Math.round(num(res && res.rewards && res.rewards.exp, 0)));
    if (!total || levelingMode() === 'chapter') return { total: total, ups: [] };
    var ch = P.st.chapter, fighters = {}, all = rosterAll(), ups = [], before = {};
    (res.partyEnd || []).forEach(function (u) { fighters[u.chr] = !u.ko; });
    all.forEach(function (id) { before[id] = { lv: levelOf(id, ch), st: null }; });
    all.forEach(function (id) {
      if (fighters[id] === true) P.shell.exp[id] = expOf(id, ch) + total;
    });
    all.forEach(function (id) {
      var now = levelOf(id, ch), was = before[id].lv;
      if (now <= was) return;
      var a = statsAtLevel(id, was), b = statsAtLevel(id, now), gains = [];
      ((G.b.charter.ruleset || {}).stats || []).forEach(function (sd) { var d = a && b ? num(b[sd.key], 0) - num(a[sd.key], 0) : 0; if (d > 0) gains.push({ label: sd.label || sd.key, d: d }); });
      ups.push({ chr: id, from: was, to: now, gains: gains });
    });
    P.statusMemo = null;
    return { total: total, ups: ups };
  }
  function levelUpScreen(ups, next) {
    var pn = panel('Level Up!', null);
    ups.forEach(function (u) {
      var box = el('div', 'sg-member');
      box.innerHTML = '<div class="sg-member-top"><strong>' + esc(nameOf(u.chr)) + '</strong><span class="sg-chip">Lv ' + u.from + ' to ' + u.to + '</span></div>' +
        '<div class="sg-kv">' + u.gains.map(function (g) { return '<span><b>' + esc(String(g.label)) + '</b>+' + g.d + '</span>'; }).join('') + '</div>';
      pn.body.appendChild(box);
    });
    pn.body.appendChild(item('Continue', '', function () { closeOverlay(); next(); }));
    openOverlay(pn.win, { kind: 'menu', back: null });
    sfx('ui', 'confirm');
    live('Level up. ' + ups.map(function (u) { return nameOf(u.chr) + ' reached level ' + u.to; }).join(', '));
  }
  function buildParty(chId, chars) {
    var prog = (G.b.charter.ruleset || {}).progression, eps = epsFor(chId);
    var level = eps ? num(eps.targetLevel, 1) : 10, tier = eps ? num(eps.gearTier, 1) : 1;
    var members = chars.map(rulesRec).filter(Boolean).slice(0, PARTY_MAX).map(function (c, i) {
      var eq = ['weapon', 'armor', 'accessory'].map(function (s) { return bestGear(s, c.weaponClass, tier); }).filter(Boolean).map(function (e) { return e.id; });
      var m = { chr: c.id, level: Math.max(1, Math.min(99, Math.round(levelOf(c.id, chId)))), equipment: eq, materia: [], abilities: eps && Array.isArray(eps.abilities) ? eps.abilities.slice() : [], row: 'front' };
      if (prog === 'jobs') { var js = eps && Array.isArray(eps.jobSet) && eps.jobSet.length ? eps.jobSet : null; m.job = js ? js[i % js.length] : null; m.jobLevel = m.level; }
      if (prog === 'classes') { var cs = eps && Array.isArray(eps.classSet) && eps.classSet.length ? eps.classSet : null; m.cls = cs ? cs[i % cs.length] : null; }
      return m;
    });
    if (prog === 'materia') placeMateria(members, ownedMateria(chId));
    return members;
  }
  // ---------------------------------------------------------------- gone from the party
  // P.shell.away = {chr: {pos, equipment [eqp], bought {eqp: 1}, materia [{eqp, slot, mat}]}}. Whoever leaves the party takes what they
  // wear and the Seeds set in it. Until they return those copies belong to no one else: not to wear, set, or sell. When they
  // come back they have all of it, and their place in the line. Someone who never returns, a death in the story, keeps it.
  function awayAll() { return P.shell && isObj(P.shell.away) ? P.shell.away : {}; }
  function awayOf(chr) { var a = awayAll()[chr]; return isObj(a) ? a : null; }
  function awayGear() { var c = {}, a = awayAll(); keys(a).forEach(function (k) { keys(a[k].bought).forEach(function (id) { c[id] = (c[id] || 0) + 1; }); }); return c; }
  function awaySeeds(mat) { var n = 0, a = awayAll(); keys(a).forEach(function (k) { (a[k].materia || []).forEach(function (x) { if (x.mat === mat) n++; }); }); return n; }
  function placeBack(l, x) { var i = l ? l.indexOf(x.chr) : -1; if (i >= 0) { l.splice(i, 1); l.splice(Math.min(num(x.pos, l.length), l.length), 0, x.chr); } }
  function withParty(list, fn) { var keep = P.st.party; P.st.party = list; try { return fn(); } finally { P.st.party = keep; } }
  function carryOff(chr, was) {
    var pos = was.indexOf(chr), m = null, bought = {};
    if (pos < PARTY_MAX) m = withParty(was, function () { return partyBase().filter(function (x) { return x.chr === chr; })[0]; });
    else {
      // From the reserve they take their own things, less whatever the four who fight are using.
      var others = withParty(was, function () { return { claim: gearClaims(null), used: partyBase().reduce(function (l, x) { return l.concat(x.materia.map(function (y) { return y.mat; })); }, []) }; });
      m = withParty([chr], function () { return partyBase()[0]; });
      if (m) {
        m.equipment = m.equipment.map(function (id) { var e = rulesRec(id), iss = issuedId(chr, e.slot); return id === iss || num(ownedGear()[id], 0) - num(others.claim[id], 0) > 0 ? id : iss; }).filter(Boolean);
        var g = P.shell.gear[chr], own = g && Array.isArray(g.materia) ? g.materia.map(function (x) { return x.mat; }) : [];
        m.materia = m.materia.filter(function (x) { return own.indexOf(x.mat) >= 0 && m.equipment.indexOf(x.eqp) >= 0 && seedCopies(x.mat) > others.used.filter(function (y) { return y === x.mat; }).length; });
      }
    }
    if (!m) return null;
    m.equipment.forEach(function (id) { var e = rulesRec(id); if (e && id !== issuedId(chr, e.slot)) bought[id] = 1; });
    if (!isObj(P.shell.away)) P.shell.away = {};
    P.shell.away[chr] = { pos: pos, equipment: m.equipment.slice(), bought: bought, materia: m.materia.map(function (x) { return { eqp: x.eqp, slot: x.slot, mat: x.mat }; }) };
    delete P.shell.gear[chr];
    return P.shell.away[chr];
  }
  function carryHome(chr, was) {
    var a = awayOf(chr), eq = { weapon: null, armor: null, accessory: null };
    // Everyone else keeps the Seeds they have set, so the ones coming back go nowhere but where they were.
    withParty(was, function () { return partyBase(); }).forEach(function (m) { var o = P.shell.gear[m.chr]; if (!isObj(o)) o = P.shell.gear[m.chr] = {}; if (!Array.isArray(o.materia)) o.materia = m.materia.map(function (x) { return { eqp: x.eqp, slot: x.slot, mat: x.mat }; }); });
    delete P.shell.away[chr];
    (a.equipment || []).forEach(function (id) {
      var e = rulesRec(id); if (!e) return;
      eq[e.slot] = id;
      // Gear that was issued to them then may not be what this chapter issues now: it is theirs all the same.
      if (id !== issuedId(chr, e.slot) && !(a.bought && a.bought[id])) { var own = ownedGear(); own[id] = num(own[id], 0) + 1; }
    });
    P.shell.gear[chr] = { equipment: eq, materia: (a.materia || []).slice() };
    if (isObj(P.shell.vitals)) delete P.shell.vitals[chr];
    return a;
  }
  // Who a test that starts in a chapter has along: the starting party, everyone earlier chapters let join, and no one the
  // story has since taken. Those who are gone went with what the chapter would have issued them.
  function castAt(chId) {
    var at = G.chIdx[chId] != null ? G.chIdx[chId] : 0, list = (startParty() || []).slice(), gone = [];
    G.chapters.forEach(function (c, i) {
      if (i >= at) return;
      vals(G.b.story && G.b.story.records && G.b.story.records.evt_).filter(function (e) { return e && e.chapter === c.id; }).forEach(function (e) {
        (function walk(l) { (l || []).forEach(function (x) {
          if (!isObj(x)) return;
          if (x.op === 'party' && rulesRec(x.chr)) {
            var k = list.indexOf(x.chr), g = gone.indexOf(x.chr);
            if (x.act === 'leave') { if (k >= 0) { list.splice(k, 1); gone.push(x.chr); } }
            else { if (k < 0) list.push(x.chr); if (g >= 0) gone.splice(g, 1); }
          }
          ['then', 'else', 'win', 'lose', 'escape'].forEach(function (b) { if (Array.isArray(x[b])) walk(x[b]); });
        }); })([].concat.apply([], (e.pages || []).map(function (p) { return p.cmds || []; })));
      });
    });
    return { party: list, gone: gone };
  }
  // The full party list in order: the story's party (state.party) when it names anyone, else the first four characters in
  // ID order, the same default Day 146's expected party uses. The first PARTY_MAX fight; any beyond them wait in reserve.
  function rosterAll() {
    var ids = P.st && P.st.party && P.st.party.length ? P.st.party.slice() : rulesList('chr_').map(function (c) { return c.id; });
    return ids.filter(function (id) { return !!rulesRec(id); });
  }
  function roster() { return rosterAll().slice(0, PARTY_MAX); }
  // Who starts a new game: the Charter's protagonist first, then the Charter's starting party members, each matched to a
  // Rules character by name, leaving out anyone whose Rules record sets Joins in chapter. Anyone else joins through story events. Null (the old default) when nothing matches.
  function startParty() {
    var sec = (G.b.charter && G.b.charter.sections) || {}, chars = rulesList('chr_'), out = [];
    function norm(t) { return String(t || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim(); }
    function find(name) { var n = norm(name); if (!n) return null; for (var i = 0; i < chars.length; i++) if (norm(chars[i].name) === n) return chars[i]; return null; }
    function add(c) { if (c && !c.joinsChapter && out.indexOf(c.id) < 0) out.push(c.id); } // a character with "Joins in chapter" is recruited in play, never at the start
    var pr = norm(sec.protagonist && sec.protagonist.protagonist);
    if (pr) chars.some(function (c) { var n = norm(c.name); if (n && (pr === n || pr.indexOf(n + ' ') === 0)) { add(c); return true; } return false; });
    var ms = sec.party && Array.isArray(sec.party.members) ? sec.party.members : [];
    ms.forEach(function (m) { add(find(m && m.name)); });
    return out.length ? out : null;
  }
  // A state whose party is empty (an older save or autosave, or a Test Play start the Studio replayed) gets the starting party,
  // so the roster never falls back to every character in the Rules list.
  function seedParty(st) { if (st && (!Array.isArray(st.party) || !st.party.length)) { var sp = startParty(); if (sp) st.party = sp; } return st; }
  function freshStory() { var sp = startParty(); return ES.state.create(G.game.idx, sp ? { party: sp } : {}); }
  function chapterTier() { var e = epsFor(P.st.chapter); return e ? num(e.gearTier, 1) : 1; }
  function ownedMateria(chId) {
    var at = G.chIdx[chId] != null ? G.chIdx[chId] : 0, seen = {}, out = [];
    G.chapters.forEach(function (c, i) { if (i > at) return; var e = epsFor(c.id); (e && e.materiaSet || []).forEach(function (m) { if (!seen[m] && rulesRec(m)) { seen[m] = 1; out.push(m); } }); });
    keys(P && P.shell && P.shell.purse && P.shell.purse.seeds || {}).forEach(function (m) { if (!seen[m] && rulesRec(m)) { seen[m] = 1; out.push(m); } });
    keys(P && P.shell && P.shell.purse && P.shell.purse.loot || {}).forEach(function (m) { if (/^mat_/.test(m) && num(P.shell.purse.loot[m], 0) > 0 && !seen[m] && rulesRec(m)) { seen[m] = 1; out.push(m); } });
    // A Seed a quest hands over (a giveItem of a mat_) lives in the story state's items.
    keys(P && P.st && P.st.items || {}).forEach(function (m) { if (/^mat_/.test(m) && num(P.st.items[m], 0) > 0 && !seen[m] && rulesRec(m)) { seen[m] = 1; out.push(m); } });
    return out.filter(function (m) { return !awaySeeds(m) || seedCopies(m) > 0; });
  }
  // Seeds are owned per copy too: the chapter's own stone, plus every one found, bought or handed over. Each copy sits in one slot.
  function seedCopies(id) {
    var at = G.chIdx[P.st.chapter] != null ? G.chIdx[P.st.chapter] : 0, n = 0, pu = P.shell.purse || {};
    G.chapters.forEach(function (c, i) { if (i > at || n) return; var e = epsFor(c.id); if (e && (e.materiaSet || []).indexOf(id) >= 0) n = 1; });
    return Math.max(0, n + num(pu.seeds && pu.seeds[id], 0) + num(pu.loot && pu.loot[id], 0) + num(P.st && P.st.items && P.st.items[id], 0) - awaySeeds(id));
  }
  // Gear is owned per copy. Every member is issued the best gear of the chapter's tier for free (their own copy, which no one
  // else can borrow). Anything else, a second set or gear above the tier, has to be bought once for each person who wears it.
  function issuedId(chr, slot) { var c = rulesRec(chr), e = bestGear(slot, c && c.weaponClass, chapterTier()); return e ? e.id : null; }
  function ownedGear() {
    if (!isObj(P.shell.owned)) { P.shell.owned = {}; keys(P.shell.bought).forEach(function (id) { if (P.shell.bought[id]) P.shell.owned[id] = 1; }); }
    return P.shell.owned;
  }
  // What a member may wear in a slot, given the bought copies the others already use (claim: id to count).
  function gearChoicesFor(slot, chr, claim) {
    var c = rulesRec(chr), iss = issuedId(chr, slot), own = ownedGear();
    return rulesList('eqp_').filter(function (e) {
      if (e.slot !== slot) return false;
      if (slot === 'weapon' && e.weaponClass && c && c.weaponClass && String(e.weaponClass).toLowerCase() !== String(c.weaponClass).toLowerCase()) return false;
      return e.id === iss || num(own[e.id], 0) - num(claim && claim[e.id], 0) > 0;
    });
  }
  // Bought copies in use right now, by everyone except skip (a character id, or null for all).
  function gearClaims(skip) {
    var claim = awayGear();
    partyBase().forEach(function (m) {
      if (m.chr === skip) return;
      m.equipment.forEach(function (id) { var e = rulesRec(id); if (e && id !== issuedId(m.chr, e.slot)) claim[id] = (claim[id] || 0) + 1; });
    });
    return claim;
  }
  function gearChoices(slot, chr) { return gearChoicesFor(slot, chr, gearClaims(chr)); }
  // The party ENGINE_BATTLE fights with: buildParty for the chapter, then the person's own edits where they are still
  // valid (gear within the chapter's tier and the character's weapon class, materia the party owns, each stone once).
  // Charter battle options: recovery is battle (full refill after each battle, the default), items (only magic and items heal)
  // or walk (slow recovery on foot as well).
  function recoveryMode() { var b = ((G.b.charter.ruleset || {}).battle) || {}; return b.recovery === 'items' || b.recovery === 'walk' ? b.recovery : 'battle'; }
  function walkSteps() { var b = ((G.b.charter.ruleset || {}).battle) || {}; return Math.max(1, Math.floor(num(b.walkSteps, 10))); }
  function partyMembers() {
    var ms = partyBase();
    if (recoveryMode() !== 'battle' && isObj(P.shell.vitals)) ms.forEach(function (m) { var v = P.shell.vitals[m.chr]; if (isObj(v)) { m.hp = num(v.hp, 1); m.mp = num(v.mp, 0); } });
    // Limit gauges, levels and kills carry from battle to battle, whatever the recovery mode.
    if (isObj(P.shell.limits)) ms.forEach(function (m) { var l = P.shell.limits[m.chr]; if (isObj(l)) { m.limitGauge = num(l.g, 0); m.limitLevel = num(l.l, 1); m.limitUses = num(l.u, 0); m.kills = num(l.k, 0); } });
    return ms;
  }
  // The pack: what the story handed over plus what battles dropped. Only consumables with an effect matter to a battle.
  function packCounts() {
    var out = {};
    keys(P.st.items || {}).forEach(function (id) { var q = num(P.st.items[id], 0); if (q > 0 && !/^mat_/.test(id)) out[id] = (out[id] || 0) + q; });
    keys(P.shell.purse.loot || {}).forEach(function (id) { var q = num(P.shell.purse.loot[id], 0); if (q > 0) out[id] = (out[id] || 0) + q; });
    return out;
  }
  function packTake(id, n) {
    var l = P.shell.purse.loot, take = Math.min(n, num(l[id], 0));
    if (take > 0) { l[id] -= take; if (l[id] <= 0) delete l[id]; n -= take; }
    if (n > 0 && P.st.items && num(P.st.items[id], 0) > 0) P.st.items[id] = Math.max(0, num(P.st.items[id], 0) - n);
  }
  function battleKit() {
    var inv = {}, pk = packCounts();
    keys(pk).forEach(function (id) { var r = rulesRec(id); if (r && r.kind === 'consumable' && r.effect) inv[id] = pk[id]; });
    return inv;
  }
  function takeVitals(res) {
    if (!res) return;
    if (!isObj(P.shell.limits)) P.shell.limits = {};
    (res.partyEnd || []).forEach(function (u) { P.shell.limits[u.chr] = { g: num(u.limitGauge, 0), l: num(u.limitLevel, 1), u: num(u.limitUses, 0), k: num(u.kills, 0) }; });
    if (recoveryMode() === 'battle') { P.shell.vitals = {}; return; }
    (res.partyEnd || []).forEach(function (u) { P.shell.vitals[u.chr] = { hp: Math.max(0, u.hp), mp: u.mp, mh: u.maxHp, mm: u.maxMp }; });
    P.statusMemo = null;
  }
  function spendPack(res, before) {
    if (!res || !isObj(res.inventory)) return;
    keys(before).forEach(function (id) { var used = before[id] - num(res.inventory[id], 0); if (used > 0) packTake(id, used); });
  }
  // Quest objectives (ENGINE_STORY.objectives): wins and talks are counted toward open quests, and a troop that is a quest's
  // item source may drop the item while that quest is open. The counts live in story flags, so saves keep them.
  function noteTalk(npc) {
    try {
      var hit = ES.objectives.record(P.st, G.game.idx, { type: 'talk', npc: npc }), gave = ES.objectives.record(P.st, G.game.idx, { type: 'deliver', npc: npc });
      if (gave.length) toast('Delivered. Quest progress: ' + nameOf(gave[0]) + '.'); else if (hit.length) toast('Quest progress: ' + nameOf(hit[0]) + '.');
    } catch (e) { /* no objectives */ }
  }
  function noteVisit(map) {
    try { var se0 = siteEnterOf(map); if (se0 && /^hideaway/.test(String(se0.role || ''))) { P.shell.found = isObj(P.shell.found) ? P.shell.found : {}; P.shell.found[se0.key] = 1; } } catch (e) { /* no site */ }
    try { var hit = ES.objectives.record(P.st, G.game.idx, { type: 'visit', map: map }); if (hit.length) toast('Quest progress: ' + nameOf(hit[0]) + '.'); } catch (e) { /* no objectives */ }
  }
  function noteWin(trp) {
    var out = { items: [], quests: [] };
    try {
      out.quests = ES.objectives.record(P.st, G.game.idx, { type: 'defeat', trp: trp });
      ES.objectives.drops(P.st, G.game.idx, trp, function () { return (hash32(G.slug + '|qdrop|' + (P.battles || 0) + '|' + trp + '|' + P.shell.steps + '|' + (P.qroll = (P.qroll || 0) + 1)) % 100000) / 100000; })
        .forEach(function (d) { out.items.push(nameOf(d.itm)); if (out.quests.indexOf(d.qst) < 0) out.quests.push(d.qst); });
    } catch (e) { /* no objectives */ }
    return out;
  }
  function objectiveText(p) {
    var label = p.type === 'defeat' ? 'Defeat ' + nameOf(p.ref) : p.type === 'collect' ? (p.how === 'chest' ? 'Find ' : p.how === 'buy' ? 'Buy ' : 'Bring ') + nameOf(p.ref) : p.type === 'visit' ? 'Go to ' + nameOf(p.ref) : p.type === 'deliver' ? 'Take ' + nameOf(p.item) + ' to ' + nameOf(p.ref) : 'Speak with ' + nameOf(p.ref);
    return label + (p.need > 1 ? ' (' + p.have + ' / ' + p.need + ')' : p.done ? ' (done)' : '');
  }
  function rollDrops(trp) {
    var t = rulesRec(trp), got = [], n = P.battles || 0;
    (t && t.members || []).forEach(function (m, mi) {
      var e = rulesRec(m.enm);
      (e && e.drops || []).forEach(function (d, di) {
        if (!d || !/^(itm|mat)_/.test(d.item || '') || !rulesRec(d.item)) return;
        if (hash32(G.slug + '|drop|' + n + '|' + P.shell.steps + '|' + mi + '|' + di) % 10000 < Math.round(num(d.chance, 0) * 10000)) {
          if (/^mat_/.test(d.item)) {
            P.shell.purse.seeds = P.shell.purse.seeds || {};
            P.shell.purse.seeds[d.item] = num(P.shell.purse.seeds[d.item], 0) + 1; got.push(nameOf(d.item) + ' (Seed)'); return;
          }
          P.shell.purse.loot[d.item] = num(P.shell.purse.loot[d.item], 0) + 1; got.push(nameOf(d.item));
        }
      });
    });
    return got;
  }
  function tally(list) { var c = {}, o = []; list.forEach(function (n) { c[n] = (c[n] || 0) + 1; }); keys(c).forEach(function (n) { o.push(c[n] > 1 ? n + ' x' + c[n] : n); }); return o.join(', '); }
  function walkHeal() {
    if (recoveryMode() !== 'walk' || P.shell.steps % (walkSteps() * 2) !== 0) return;
    var changed = false;
    keys(P.shell.vitals).forEach(function (c) {
      var v = P.shell.vitals[c];
      if (!isObj(v) || v.hp <= 0) return;
      var nh = Math.min(num(v.mh, v.hp), v.hp + Math.max(1, Math.round(num(v.mh, 0) / 100))), nm = Math.min(num(v.mm, v.mp), v.mp + Math.max(v.mm ? 1 : 0, Math.round(num(v.mm, 0) / 100)));
      if (nh !== v.hp || nm !== v.mp) { v.hp = nh; v.mp = nm; changed = true; }
    });
    if (changed) P.statusMemo = null;
  }
  function partyBase() {
    var chId = P.st.chapter, ms = buildParty(chId, roster()), owned = ownedMateria(chId), used = {};
    var anyEdit = ms.some(function (m) { return isObj(P.shell.gear[m.chr]); });
    if (!anyEdit) return ms;
    var claim = awayGear();
    ms.forEach(function (m) {
      var o = P.shell.gear[m.chr];
      if (!isObj(o)) return;
      if (isObj(o.equipment)) {
        ['weapon', 'armor', 'accessory'].forEach(function (slot) {
          if (!(slot in o.equipment)) return;
          var want = o.equipment[slot], ok = want === null || gearChoicesFor(slot, m.chr, claim).some(function (e) { return e.id === want; });
          if (!ok) return;
          if (want && want !== issuedId(m.chr, slot)) claim[want] = (claim[want] || 0) + 1;
          m.equipment = m.equipment.filter(function (id) { var e = rulesRec(id); return e && e.slot !== slot; });
          if (want) m.equipment.push(want);
        });
      }
    });
    // Materia: the person's placements first, then any owned stone left over goes where buildParty would put it.
    var edited = ms.some(function (m) { return isObj(P.shell.gear[m.chr]) && Array.isArray(P.shell.gear[m.chr].materia); });
    if (edited) {
      ms.forEach(function (m) { m.materia = []; });
      var slots = slotsOf(ms);
      ms.forEach(function (m, mi) {
        var o = P.shell.gear[m.chr];
        (o && Array.isArray(o.materia) ? o.materia : []).forEach(function (pl) {
          if (!pl || owned.indexOf(pl.mat) < 0 || num(used[pl.mat], 0) >= seedCopies(pl.mat) || m.materia.some(function (x) { return x.mat === pl.mat; })) return;
          var sl = slots.filter(function (s) { return s.mi === mi && s.eqp === pl.eqp && s.slot === pl.slot && !s.used; })[0];
          if (!sl) return;
          sl.used = true; used[pl.mat] = num(used[pl.mat], 0) + 1;
          m.materia.push({ eqp: pl.eqp, slot: pl.slot, mat: pl.mat, ap: 0 });
        });
      });
    } else {
      ms.forEach(function (m) { m.materia = []; });
      placeMateria(ms, owned);
    }
    return ms;
  }
  // Stats for the menus come from ENGINE_BATTLE itself: a battle is set up (never run) and the party's units read back.
  function partyStats() {
    var ms = partyMembers(), key = canon(ms) + '|' + P.st.chapter;
    if (P.statusMemo && P.statusMemo.key === key) return P.statusMemo.units;
    var trp = rulesList('trp_').filter(function (t) { return t.chapter === P.st.chapter; })[0] || rulesList('trp_')[0], units = [];
    try {
      var S = initBattle({ ruleset: G.b.charter.ruleset, records: G.b.rules, party: ms, troopId: trp ? trp.id : null, weatherId: null }, 1, { waitMode: true });
      units = S.units.filter(function (u) { return u.side === 'party'; });
    } catch (e) { units = []; }
    P.statusMemo = { key: key, units: units };
    return units;
  }

  // ---------------------------------------------------------------- battles (Day 147 ART:BATTLE session, Day 146 engine)
  var BT = null;
  function troopIsBoss(trp) { var t = rulesRec(trp); return !!(t && Array.isArray(t.members) && t.members.some(function (m) { var e = m && rulesRec(m.enm); return e && e.isBoss; })); }
  function battleBackground(o) {
    if (o.zone && o.zone.background && artRec(o.zone.background)) return artRec(o.zone.background);
    var m = curMap(), bz = G.b.world.zones && Array.isArray(G.b.world.zones.bosses) ? G.b.world.zones.bosses.filter(function (z) { return z.troop === o.trp; })[0] : null;
    if (bz && bz.background && artRec(bz.background)) return artRec(bz.background);
    if (m && m.kind !== 'overworld') return bySubject('bgd_', 'role', 'interior:' + (m.kind === 'town' ? 'town' : 'dungeon')) || bySubject('bgd_', 'role', 'interior:dungeon');
    if (m) { var i = P.shell.y * m.w + P.shell.x, til = WD.ow.ground[i], tr = til && artRec(String(til).split(':')[0]); if (tr && tr.key) { var bg = bySubject('bgd_', 'role', 'biome:' + tr.key); if (bg) return bg; } }
    return bySubject('bgd_', 'role', 'biome:grassland') || artList('bgd_')[0] || null;
  }
  function statusIcons() { var out = {}; artList('ico_').forEach(function (i) { if (i.subject && i.subject.kind === 'sta') out[i.subject.ref] = i.id; }); return out; }
  // A plain sentence on what an ability or item does, from its Rules record.
  function ablTip(x) {
    var rid = x.item ? (rulesRec(x.item) || {}).effect : x.id, a = rulesRec(rid), r = x.item ? rulesRec(x.item) : null;
    if (!a) return r && r.name ? r.name : '';
    var side = a.targeting && a.targeting.side, all = a.targeting && a.targeting.scope === 'all';
    var who = side === 'self' ? 'the user' : side === 'ally' ? (all ? 'all allies' : 'one ally') : side === 'any' ? (all ? 'everyone' : 'any one') : (all ? 'all foes' : 'one foe');
    var what = a.revive ? 'Revives ' + who + '.' : a.kind === 'heal' ? (a.restoreFull ? 'Fully restores ' : 'Restores ') + (a.restores === 'mp' ? 'MP' : a.restores === 'both' ? 'HP and MP' : 'HP') + ' to ' + who + '.' : a.kind === 'status' ? 'Affects ' + who + '.' : (a.kind === 'magic' || a.kind === 'summon' ? 'Magic damage to ' : 'Damage to ') + who + '.';
    var bits = [what];
    if (a.element) bits.push(nameOf(a.element) + '.');
    if (a.power) bits.push('Power ' + a.power + '.');
    var st = (a.statusEffects || []).map(function (e) { return nameOf(e.sta) + (e.chance != null && e.chance < 1 ? ' ' + Math.round(e.chance * 100) + '%' : ''); });
    if (st.length) bits.push('Can cause ' + st.join(', ') + '.');
    if (a.chargeTicks) bits.push('Takes time to cast.');
    var d = a.description || (r && r.description);
    return (d ? d + ' ' : '') + bits.join(' ');
  }
  function startBattle(o) {
    stopWalking();
    closeOverlay();
    var prev = P.mode;
    P.mode = 'battle';
    var party = partyMembers(), weatherId = o.zone && o.zone.weather ? o.zone.weather : null;
    var seed = (hash32(G.slug + '|' + P.shell.steps + '|' + o.trp + '|' + (P.battles = (P.battles || 0) + 1)) % 2147483646) + 1;
    var kit = battleKit(), data = { ruleset: G.b.charter.ruleset, records: G.b.rules, party: party, troopId: o.trp, weatherId: weatherId, inventory: kit };
    var S;
    try { S = initBattle(data, seed, { waitMode: true }); } catch (e) {
      P.faults.push({ code: 'battle', message: e.message });
      P.mode = prev === 'battle' ? 'field' : prev;
      o.done('win');
      return;
    }
    var wov = weatherId ? bySubject('wov_', 'wth', weatherId) : null;
    var pres = ER.createPresenter({ art: G.b.art, cache: G.cache, ctx: UI.ctx, w: G.W, h: G.H, snapshot: S, pacing: 'wait', speed: SET.speed, cue: battleCue,
      layout: { partySide: 'right' }, entries: G.ent, bgd: battleBackground(o), wov: wov, ui: { window: G.kit.window, font: G.kit.font, cursor: G.kit.cursor }, seed: seed, icons: statusIcons() });
    var tickRate = num(((G.b.charter.ruleset || {}).battle || {}).tickRate, 30);
    BT = { fired: {}, hold: false, o: o, S: S, P: pres, acc: 0, ended: false, auto: SET.autoBattle || !!P.botAuto, menuKey: '', level: 'root', cmd: null, abl: null, tickRate: tickRate, endT: 0, canEscape: o.canEscape !== false, kit: kit };
    playMusic(troopIsBoss(o.trp) ? 'boss' : 'battle', true);
    live('Battle! ' + S.units.filter(function (u) { return u.side === 'foe'; }).map(function (u) { return u.name; }).join(', '));
  }
  function battleGive(input) {
    if (!BT || BT.S.result) return false;
    var r = EB.advance(BT.S, input);
    var rej = (r.events || []).filter(function (e) { return e.type === 'miss' && e.value === 'rejected'; })[0];
    if (rej) { toast(rej.name || 'That command was rejected.'); sfx('ui', 'error'); return false; }
    BT.S = r.state; BT.P.feed(r.events || [], r.state);
    return true;
  }
  function awaiting() { return BT && !BT.S.result ? BT.S.awaiting : null; }
  function battleStep(dt) {
    var s = BT;
    dt = Math.max(0, Math.min(100, dt));
    s.P.update(dt);
    var S0 = s.S;
    if (S0.result) {
      if (!s.ended && s.P.isIdle()) { s.ended = true; s.endT = 0; closeOverlay(); }
      if (s.ended) { s.endT += dt; if (s.endT > 700) endBattle(S0.result.outcome); }
      return;
    }
    if (!s.P.isIdle()) return;
    if (s.hold) return;
    if (battleMoment(s, S0)) return;
    if (S0.awaiting) {
      if (s.auto) { var sug = EB.suggest(S0, null); if (sug && sug.type === 'flee' && !s.canEscape) sug = null; if (sug && battleGive(sug)) return; if (sug) { s.auto = false; toast('Auto battle off.'); } }
      if (S0.waitMode || S0.sched !== 'atb') { battleMenu(); return; }
    }
    if (S0.sched === 'atb') {
      s.acc += dt * SET.speed * s.tickRate / 1000;
      var n = Math.floor(s.acc);
      if (n < 1) return;
      s.acc -= n;
      var r = EB.advance(S0, { type: 'step', ticks: n });
      s.S = r.state; s.P.feed(r.events || [], r.state);
    } else {
      s.acc += dt * SET.speed;
      if (s.acc < 380) return;
      s.acc = 0;
      var r2 = EB.advance(S0, { type: 'step', ticks: 1 });
      s.S = r2.state; s.P.feed(r2.events || [], r2.state);
    }
  }
  // A line the foe says the first time its health falls below a percent the story set. The fight waits while it shows.
  function battleMoment(s, S0) {
    var list = s.o.moments;
    if (!list || !list.length) return false;
    var foes = S0.units.filter(function (u) { return u.side === 'foe' && u.hp > 0 && u.maxHp > 0; }), pick = foes.filter(function (u) { return u.isBoss; });
    if (pick.length) foes = pick;
    var hit = null;
    list.forEach(function (m, i) {
      if (hit || s.fired[i]) return;
      if (foes.some(function (u) { return u.hp / u.maxHp * 100 < m.below; })) hit = { m: m, i: i };
    });
    if (!hit) return false;
    s.fired[hit.i] = 1; s.hold = true; closeOverlay(); s.menuKey = '';
    showText({ speaker: hit.m.speaker || (foes[0] && foes[0].name) || null, lines: hit.m.lines });
    return true;
  }
  function endBattle(outcome) {
    var s = BT;
    BT = null;
    closeOverlay();
    var o = s.o, res = s.S.result;
    spendPack(res, s.kit || {});
    if (outcome === 'win' || outcome === 'flee') takeVitals(res);
    var aw = outcome === 'win' ? awardExp(res) : { total: 0, ups: [] };
    if (o.source === 'encounter' || o.source === 'story') {
      if (outcome === 'win') {
        var gil = 0, t = rulesRec(o.trp);
        (t && t.members || []).forEach(function (m) { var e = rulesRec(m.enm); gil += e ? num(e.gil, 0) : 0; });
        var found = rollDrops(o.trp), qn = noteWin(o.trp);
        qn.items.forEach(function (n) { found.push(n); });
        if (gil) P.shell.purse.gil += gil;
        if (gil || aw.total || found.length) toast('Victory!' + (gil ? ' ' + gil + ' gil.' : '') + (aw.total && levelingMode() === 'exp' ? ' ' + aw.total + ' EXP.' : '') + (found.length ? ' Found ' + tally(found) + '.' : ''));
        if (o.source === 'encounter') P.shell.safe = 8;
      }
    }
    P.mode = 'event';
    var lose = outcome === 'lose' || outcome === 'timeout';
    var cont = function () {
      playMusic(P.storyMusic && P.storyMusic !== 'stop' ? P.storyMusic : locationMusic());
      if (o.source === 'encounter') { P.mode = 'field'; o.done(outcome); afterQuiet(); return; }
      o.done(outcome);
    };
    if (o.source === 'encounter' && lose) { gameOver(); return; }
    if (aw.ups.length) { levelUpScreen(aw.ups, cont); return; }
    cont();
  }
  // The command menu, a port of Day 147 WS:BATTLE menuFor: root commands, then abilities, then targets. Escape is offered
  // only when the story's question allows it (canEscape), as Day 149's contract requires.
  function battleMenu() {
    var aw = awaiting();
    if (!aw || BT.auto) return;
    var key = aw.actor + '|' + aw.commands.map(function (c) { return c.key + ':' + c.abls.map(function (x) { return x.id + (x.ok ? 1 : 0); }).join(','); }).join(';') + '|' + aw.targets.foe.join(',') + '|' + aw.targets.party.join(',');
    if (UI.overlay && UI.overlay.kind === 'battle' && BT.menuKey === key) return;
    if (BT.menuKey.split('|')[0] !== key.split('|')[0]) { BT.level = 'root'; BT.cmd = null; BT.abl = null; }
    BT.menuKey = key;
    paintBattleMenu();
  }
  function paintBattleMenu() {
    var aw = awaiting();
    if (!aw) { closeOverlay(); return; }
    var disp = BT.P.display() || {}, who = disp[aw.actor] || {}, win = el('div', 'sg-win sg-win-battle'), head = el('div', 'sg-head'), grid = el('div', 'sg-grid sg-scroll');
    var cmd = BT.cmd ? aw.commands.filter(function (c) { return c.key === BT.cmd; })[0] : null;
    if (BT.level !== 'root' && !cmd) BT.level = 'root';
    head.appendChild(el('h3', '', esc(who.name || aw.actor) + (cmd && BT.level !== 'root' ? ': ' + esc(cmd.label) : '')));
    var right = el('div', 'sg-btns');
    right.style.marginTop = '0';
    var autoB = el('button', 'sg-back', 'Auto'); autoB.type = 'button'; autoB.setAttribute('aria-label', 'Auto battle'); autoB.addEventListener('click', function () { BT.auto = true; closeOverlay(); toast('Auto battle on. Open the menu to stop it.'); });
    right.appendChild(autoB);
    head.appendChild(right);
    win.appendChild(head);
    win.appendChild(grid);
    function fire(x, uid) {
      var tgt = uid || (x.side === 'ally' ? aw.targets.party[0] : aw.targets.foe[0]);
      closeOverlay();
      if (battleGive({ type: 'command', actor: aw.actor, abl: x.id, item: x.item, target: tgt })) sfx('ui', 'confirm');
      BT.level = 'root'; BT.cmd = null; BT.P.setCursor(null); BT.menuKey = '';
    }
    var back = null;
    if (BT.level === 'root') {
      BT.P.setCursor(aw.actor);
      aw.commands.forEach(function (c) {
        if (c.key === 'flee') {
          if (!BT.canEscape) return;
          grid.appendChild(item('Flee', '', function () { closeOverlay(); BT.menuKey = ''; battleGive({ type: 'flee', actor: aw.actor }); }));
          return;
        }
        grid.appendChild(item(c.label, c.abls.length > 1 ? c.abls.length + ' abilities' : (c.abls[0] && c.abls[0].mp ? c.abls[0].mp + ' MP' : ''), function () {
          BT.cmd = c.key;
          if (c.abls.length === 1 && (c.key === 'attack' || c.key === 'limit')) { BT.abl = c.abls[0].id; BT.level = 'targets'; if (c.abls[0].side === 'self') { fire(c.abls[0], null); return; } } else BT.level = 'abls';
          sfx('ui', 'move');
          paintBattleMenu();
        }, { disabled: !c.abls.some(function (x) { return x.ok; }) }));
      });
    } else if (BT.level === 'abls') {
      back = function () { BT.level = 'root'; BT.abl = null; paintBattleMenu(); };
      var tip = el('p', 'sg-dim sg-desc', '');
      cmd.abls.forEach(function (x, xi) {
        var b = item(x.name, x.item ? 'x' + x.qty : (x.mp ? x.mp + ' MP' : 'Free') + (x.scope === 'all' ? ' | all' : ''), function () { BT.abl = x.id; if (x.side === 'self') { fire(x, null); return; } BT.level = 'targets'; paintBattleMenu(); }, { disabled: !x.ok });
        ['focus', 'pointerenter'].forEach(function (n) { b.addEventListener(n, function () { tip.textContent = ablTip(x); }); });
        grid.appendChild(b);
        if (!xi) tip.textContent = ablTip(x);
      });
      win.appendChild(tip);
    } else {
      var ab = cmd.abls.filter(function (x) { return x.id === BT.abl; })[0];
      if (!ab) { BT.level = 'root'; paintBattleMenu(); return; }
      back = function () { BT.level = cmd.abls.length > 1 ? 'abls' : 'root'; BT.abl = null; paintBattleMenu(); };
      var order = ab.revive ? ['fallen'] : ab.side === 'ally' ? ['party', 'foe'] : ['foe', 'party'];
      if (ab.scope === 'all') {
        order.forEach(function (side) { if (aw.targets[side] && aw.targets[side].length) grid.appendChild(item(side === 'foe' ? 'All foes' : 'All allies', plural(aw.targets[side].length, 'target'), function () { fire(ab, aw.targets[side][0]); })); });
      } else {
        order.forEach(function (side) {
          (aw.targets[side] || []).forEach(function (uid) {
            var d = disp[uid] || {}, b = item(d.name || uid, (d.hpTarget != null ? d.hpTarget : '') + (d.maxHp ? ' / ' + d.maxHp : ''), function () { fire(ab, uid); });
            ['focus', 'pointerenter'].forEach(function (n) { b.addEventListener(n, function () { BT.P.setCursor(uid); }); });
            grid.appendChild(b);
          });
        });
      }
    }
    openOverlay(win, { kind: 'battle', back: back });
  }
  // Presenter cues to sounds: Day 147 ART:AUDIO resolve, kept to what the shell plays.
  var cueMemo = {};
  function battleCue(kind, id, opts) {
    opts = opts || {};
    if (kind === 'music') { if (id === 'stop') stopMusic(400); else playMusic(String(id), true); return; }
    if (kind === 'ui') { sfx('ui', id); return; }
    if (kind !== 'sfx') return;
    var abl = cueMemo.abl ? rulesRec(cueMemo.abl) : null;
    if (id === 'action') { cueMemo.abl = opts.abl || null; cueMemo.element = opts.element || null; cueMemo.item = false; return; }
    if (id === 'item') { cueMemo.abl = opts.abl || null; cueMemo.element = null; cueMemo.item = true; sfx('sfx', 'item'); return; }
    var magic = abl && /magic|heal|limit|enemy/.test(String(abl.kind || ''));
    if (id === 'cast') { if (!cueMemo.item) sfx('sfx', magic || cueMemo.element ? 'cast' : 'swing'); return; }
    if (id === 'release') {
      if (cueMemo.item || !(magic || cueMemo.element)) return;
      var own = abl ? bySubject('sfx_', 'abl', abl.id) : null, elx = cueMemo.element ? bySubject('sfx_', 'element', cueMemo.element) : null;
      if (own || elx) playSfxId((own || elx).id); else sfx('sfx', 'release');
      return;
    }
    sfx('sfx', id);
  }

  // ---------------------------------------------------------------- random encounters (Day 148 zones)
  function zoneHere(m, x, y) {
    if (m.kind === 'overworld') {
      var ow = m.ow, i = y * m.w + x, k = ow.region[i], reg = k >= 0 ? ow.regions[k] : null;
      if (!reg) return null;
      var til = String(ow.ground[i] || '').split(':')[0];
      return WD.zonesField[reg.chapter + '|' + til] || null;
    }
    return WD.zonesMap[m.id] || null;
  }
  function encounterCell(m, x, y) {
    if (m.kind === 'overworld') { var i = y * m.w + x, r = m.ow.deco[i] || m.ow.ground[i]; return !!((m.ow.flags[r] | 0) & 2) && !onShip(m, x, y); }
    return !!(ET.flagsAt(G.b.art, m, x, y) & ET.FLAGS.encounter);
  }
  function rollEncounter(m, x, y) {
    if (!SET.encounters || P.shell.safe > 0 || P.botNoEncounters || mounted() === 'airship') return false;
    if (m.kind === 'town' || !encounterCell(m, x, y)) return false;
    var z = zoneHere(m, x, y);
    if (!z || !z.rate || !z.troops || !z.troops.length) return false;
    var roll = hash32(G.slug + '|enc|' + P.shell.steps + '|' + x + ',' + y) % 256;
    if (roll >= z.rate) return false;
    var total = 0, pick = null;
    z.troops.forEach(function (t) { total += Math.max(0, num(t.weight, 1)); });
    var r2 = total > 0 ? hash32(G.slug + '|trp|' + P.shell.steps) % total : 0;
    z.troops.forEach(function (t) { if (pick) return; r2 -= Math.max(0, num(t.weight, 1)); if (r2 < 0) pick = t.troop; });
    pick = pick || z.troops[0].troop;
    if (!rulesRec(pick)) return false;
    var t = rulesRec(pick);
    FX.flash = { t: 0, ms: 420 };
    sfx('ui', 'ready');
    startBattle({ trp: pick, canEscape: !(t.flags && t.flags.noEscape), canLose: false, source: 'encounter', zone: z, done: function () {} });
    return true;
  }

  // ---------------------------------------------------------------- audio (ENGINE_AUDIO, started by the first gesture)
  var AU = { a: null, ctx: null, want: null, err: null };
  function audioUnlock() {
    if (AU.a) { try { AU.a.unlock(); } catch (e) { /* ok */ } return; }
    var C = window.AudioContext || window.webkitAudioContext;
    if (!C || !G.b) return;
    try {
      AU.ctx = new C();
      var coarse = false;
      try { coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) { coarse = false; }
      AU.a = EA.create(AU.ctx, { coarse: coarse, navigator: window.navigator, createAudioElement: function () { return document.createElement('audio'); }, lookaheadMs: G.b.art.settings && G.b.art.settings.lookaheadMs });
      AU.a.attachLifecycle(document);
      AU.a.load(G.b.art);
      AU.a.setVolume({ music: SET.music, sfx: SET.sfxVol, muted: SET.muted });
      AU.a.unlock();
      if (AU.want) { var w = AU.want; AU.want = null; if (w.track) playTrack(w.track); else if (w.role) playMusic(w.role, true); }
    } catch (e) { AU.err = e.message; AU.a = null; }
  }
  function playMusic(role, force) {
    if (!role) return;
    AU.role = role;
    if (!AU.a) { AU.want = { role: role }; return; }
    try { AU.a.playRole(role, { restart: !!force }); } catch (e) { /* a missing role is silence */ }
  }
  function playTrack(id) { if (!AU.a) { AU.want = { track: id }; return; } AU.role = id; try { AU.a.playTrack(id, {}); } catch (e) { /* silence */ } }
  function stopMusic(ms) { AU.role = null; AU.want = null; if (AU.a) try { AU.a.stop(ms || 0); } catch (e) { /* ok */ } }
  function playSfxId(id) { if (AU.a && artRec(id)) try { AU.a.playSfx(id); } catch (e) { /* ok */ } }
  function sfx(kind, id) {
    if (!AU.a) return;
    var key = kind === 'ui' ? 'ui.' + id : id, link = G.kit.touch && isObj(G.kit.touch.sfx) ? G.kit.touch.sfx : {};
    var r = kind === 'ui' && link[id] && artRec(link[id]) ? artRec(link[id]) : bySubject('sfx_', 'role', 'sfx:' + key);
    if (r) try { AU.a.playSfx(r.id); } catch (e) { /* ok */ }
  }
  function locationMusic() {
    var m = curMap();
    if (!m) return null;
    if (m.kind === 'town') return 'town';
    if (m.kind !== 'overworld') return 'dungeon';
    var c = continentAt(P.shell.x, P.shell.y), want = c ? 'field:' + c.continent : null;
    if (want && G.roles.indexOf(want) >= 0) return want;
    var ch = G.chapters[G.chIdx[P.st.chapter] || 0], reg = (WD.owRec.regions || []).filter(function (r) { return r.chapter === (ch && ch.id); })[0];
    if (reg && G.roles.indexOf('field:' + reg.continent) >= 0) return 'field:' + reg.continent;
    return G.roles.filter(function (r) { return r.indexOf('field:') === 0; })[0] || 'town';
  }

  // ---------------------------------------------------------------- saves
  // A test play from Saga Studio keeps its saves apart (saga150test:), so testing never overwrites a real save of the game.
  function saveKey(slot) { return (G.test ? 'saga150test:' : 'saga150:') + G.slug + ':' + slot; }
  function snapshot() {
    syncShell();
    var story = ES.save.toSave(P.st, G.game.idx);
    if (story.error) return { error: story.error };
    return { format: 'saga-save', v: 1, game: G.slug, title: G.title, bundleId: (G.b.kit && G.b.kit.bundleId) || null, at: new Date().toISOString(),
      chapter: chapterName(P.st.chapter), place: placeName(curMap()), story: story, shell: copy(P.shell) };
  }
  function saveTo(slot) {
    if (P.mode !== 'field' && P.mode !== 'menu') return { error: 'Save between events.' };
    var s = snapshot();
    if (s.error) return s;
    if (!store(saveKey(slot), JSON.stringify(s))) return { error: 'This browser would not keep the save. Download it instead.' };
    return s;
  }
  function autosave() { if (P.st && !P.st.run && !P.st.ending && (P.mode === 'field' || P.mode === 'event')) { var s = snapshot(); if (!s.error) store(saveKey('auto'), JSON.stringify(s)); } }
  function readSlot(slot) { var raw = load(saveKey(slot)); if (!raw) return null; try { var s = JSON.parse(raw); return isObj(s) && s.format === 'saga-save' ? s : null; } catch (e) { return null; } }
  function allSlots() { return ['auto'].concat(SLOTS).map(function (k) { return { slot: k, save: readSlot(k) }; }); }
  function newest() { var best = null; allSlots().forEach(function (x) { if (x.save && (!best || x.save.at > best.save.at)) best = x; }); return best; }
  function restore(save) {
    if (!isObj(save) || save.format !== 'saga-save' || !isObj(save.story)) return 'That is not a save for this game.';
    if (save.game && save.game !== G.slug) return 'That save belongs to ' + (save.title || 'another game') + '.';
    var st;
    try { st = ES.save.fromSave(save.story, G.game.idx); } catch (e) { return 'The save could not be read: ' + e.message; }
    seedParty(st);
    var sh = isObj(save.shell) ? save.shell : {}, base = freshShell();
    keys(base).forEach(function (k) { if (sh[k] === undefined) sh[k] = base[k]; });
    if (!worldRec(sh.map) || !mapData(sh.map)) { sh.map = base.map; sh.x = base.x; sh.y = base.y; }
    P.st = st; P.shell = sh; P.actors = {}; P.statusMemo = null; P.storyMusic = null; P.enterPending = null; P.played = []; BT = null; IX = null;
    if (!isObj(save.shell) || !isObj(save.shell.exp) || !keys(save.shell.exp).length) seedExp(P.st.chapter);
    makeWalker();
    closeOverlay();
    TXT.cur = null; FX.fade = 0;
    P.mode = 'field';
    playMusic(locationMusic(), true);
    banner(placeName(curMap()));
    return null;
  }
  function downloadSave() {
    var s = snapshot();
    if (s.error) { toast(s.error); return; }
    var blob = new Blob([JSON.stringify(s, null, 1)], { type: 'application/json' }), a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = G.slug.replace(/-[a-z0-9_]+$/, '') + '-save-' + s.at.slice(0, 10) + '.json';
    document.body.appendChild(a); a.click(); detach(a);
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
    toast('Save downloaded.');
  }
  function pickSaveFile(then) {
    var inp = UI.file;
    inp.value = '';
    inp.onchange = function () {
      var f = inp.files && inp.files[0];
      if (!f) return;
      var rd = new FileReader();
      rd.onload = function () { var s = null; try { s = JSON.parse(String(rd.result)); } catch (e) { s = null; } then(s); };
      rd.readAsText(f);
    };
    inp.click();
  }

  // ---------------------------------------------------------------- screens: title, new game, game over, ending
  function title() {
    stopWalking();
    closeOverlay();
    P.mode = 'title';
    P.titleT = 0;
    playMusic('title', true);
    var win = el('div', 'sg-win sg-win-title'), list = el('div', 'sg-list sg-scroll'), nw = newest();
    if (nw) list.appendChild(item('Continue', nw.save.chapter || '', function () { var e = restore(nw.save); if (e) toast(e); }));
    list.appendChild(item('New Game', '', function () { newGame(); }));
    if (allSlots().some(function (x) { return x.save; })) list.appendChild(item('Load Game', '', function () { slotsMenu('load', title); }));
    if (!onPi()) list.appendChild(item('Load a save file', '', function () { pickSaveFile(function (s) { var e = restore(s); if (e) toast(e); }); }));
    list.appendChild(item('Settings', '', function () { settingsMenu(title); }));
    win.appendChild(list);
    openOverlay(win, { kind: 'title', back: null });
    var cr = el('div', 'sg-credit', 'Made with <a href="' + PORTFOLIO + '" target="_blank" rel="noopener">Saga Studio</a> (AppADay 150)');
    UI.overlay.extra = cr;
    UI.layer.appendChild(cr);
  }
  function newGame() {
    closeOverlay();
    P.st = freshStory();
    P.shell = freshShell();
    // The story opens inside the first chapter's own town, when it has one, not on the road outside it.
    var home = chapterSite(P.st.chapter || (G.chapters[0] || {}).id), hm = home && home.role === 'start' && home.enter ? mapData(home.enter.map) : null;
    if (hm && hm.kind === 'town' && siteOpen(home, heldKeys())) { P.shell.map = home.enter.map; P.shell.x = home.enter.at[0]; P.shell.y = home.enter.at[1]; P.shell.dir = 'up'; }
    P.actors = {}; P.statusMemo = null; P.storyMusic = null; P.faults = []; P.played = []; P.lastAuto = null;
    makeWalker();
    FX.fade = 1; FX.fadeFrom = 1; FX.fadeTo = 0; FX.fadeMs = 700; FX.fadeT = 0; FX.after = null;
    banner(placeName(curMap()));
    begin({ kind: 'new', st0: null });
  }
  function gameOver() {
    stopWalking();
    P.mode = 'gameover';
    P.endT = 0;
    playMusic('defeat', true);
    var win = el('div', 'sg-win sg-win-title'), list = el('div', 'sg-list sg-scroll'), nw = newest();
    win.appendChild(el('h2', '', 'The journey ends here'));
    if (nw) list.appendChild(item('Continue from ' + (nw.slot === 'auto' ? 'the last autosave' : 'slot ' + nw.slot), nw.save.place || '', function () { var e = restore(nw.save); if (e) toast(e); }));
    list.appendChild(item('Return to title', '', function () { title(); }));
    win.appendChild(list);
    openOverlay(win, { kind: 'gameover', back: null });
    live('Game over.');
  }
  function ending() {
    stopWalking();
    P.mode = 'ending';
    P.endT = 0;
    // The ending's own scene may have left the screen dark; the end screen fades itself in.
    FX.fade = 0; FX.fadeMs = 0; FX.after = null;
    var end = storyRec(P.st.ending) || {};
    P.endInfo = { name: end.name || 'The End', lines: Array.isArray(end.epilogue) ? end.epilogue : [], time: fmtTime(P.shell.playMs) };
    var win = el('div', 'sg-win sg-win-title'), list = el('div', 'sg-list sg-scroll');
    list.appendChild(item('Return to title', '', function () { title(); }));
    win.appendChild(list);
    openOverlay(win, { kind: 'ending', back: null });
    live('The end: ' + P.endInfo.name + '. ' + P.endInfo.lines.join(' '));
  }
  function innPrice() {
    var b = ((G.b.charter.ruleset || {}).battle) || {}, ci = G.chIdx[P.st.chapter] || 0;
    var base = b.innCost == null ? 10 : Math.max(0, Math.floor(num(b.innCost, 10))), ramp = b.innRamp == null ? 8 : Math.max(0, Math.floor(num(b.innRamp, 8)));
    return base + ramp * ci;
  }
  function innRest(thenSave) {
    var cost = innPrice();
    if (totalGil() < cost) { closeOverlay(); toast('Not enough gil. A night costs ' + cost + '.'); return; }
    spendGil(cost);
    closeOverlay(); P.shell.vitals = {}; P.statusMemo = null;
    FX.fadeFrom = 0; FX.fadeTo = 1; FX.fadeMs = 400; FX.fadeT = 0;
    FX.after = function () { FX.fadeFrom = 1; FX.fadeTo = 0; FX.fadeMs = 500; FX.fadeT = 0; FX.after = null; if (thenSave) slotsMenu('save', null); else { toast('The party wakes rested. HP and MP are full.'); autosave(); } };
  }
  function innFlow(npc, skipGreeting) {
    var name = shortName(npc.name || 'Innkeeper');
    begin({ kind: 'local', local: [{ kind: 'text', speaker: npc.id, lines: skipGreeting ? ['Will you stay the night?'] : ['Welcome, travelers. A bed for the night, and your journey written in the ledger?'] }], done: function () {
      var win = el('div', 'sg-win sg-win-right'), list = el('div', 'sg-list');
      list.appendChild(item('Rest', 'Restore HP and MP, ' + (innPrice() ? innPrice() + ' gil' : 'free'), function () { innRest(false); }));
      list.appendChild(item('Rest and save', 'Restore HP and MP, then save, ' + (innPrice() ? innPrice() + ' gil' : 'free'), function () { innRest(true); }));
      list.appendChild(item('Not now', '', function () { closeOverlay(); }));
      win.appendChild(list);
      openOverlay(win, { kind: 'inn', back: function () { closeOverlay(); } });
      live(name + ' asks if you will rest.');
    } });
  }

  // ---------------------------------------------------------------- the main menu (Status, Equip and Materia, Items, ...)
  function item(label, sub, fn, o) {
    o = o || {};
    var b = el('button', 'sg-item', '<span>' + esc(label) + '</span>' + (sub ? '<small>' + esc(sub) + '</small>' : ''));
    b.type = 'button';
    if (o.disabled) b.disabled = true;
    b.addEventListener('click', function () { if (!b.disabled) { audioUnlock(); fn(); } });
    return b;
  }
  function backBtn(fn) { var b = el('button', 'sg-back', 'Back'); b.type = 'button'; b.setAttribute('aria-label', 'Back'); b.addEventListener('click', fn); return b; }
  function panel(titleText, back) {
    var win = el('div', 'sg-win sg-win-full'), head = el('div', 'sg-head');
    head.appendChild(el('h2', '', esc(titleText)));
    if (back) head.appendChild(backBtn(back));
    win.appendChild(head);
    var body = el('div', 'sg-scroll');
    win.appendChild(body);
    return { win: win, body: body };
  }
  function openMenu() {
    if (P.mode !== 'field' || (P.walker && P.walker.moving)) return;
    stopWalking();
    P.mode = 'menu';
    sfx('ui', 'confirm');
    mainMenu();
  }
  function closeMenu() { closeOverlay(); if (P.mode === 'menu') P.mode = 'field'; }
  // ---------------------------------------------------------------- shops: buy and sell
  // A Rules shop (shp_) lists what it stocks. The town a shopkeeper stands in picks the shop: the one whose chapter is the
  // town's or the nearest one before it. The keeper's own trade (item, weapon, armor) picks which of its wares are on the
  // counter. Items go into the pack, bought gear is kept per copy in shell.owned, one copy for each person who wears it.
  function isShopkeeper(npc) { return /^shop/.test(String(npc.slot || npc.role || '')); }
  function totalGil() { return num(P.st.gil, 0) + num(P.shell.purse.gil, 0); }
  function spendGil(n) {
    var p = Math.min(n, num(P.shell.purse.gil, 0)); P.shell.purse.gil -= p; n -= p;
    if (n > 0) P.st.gil = Math.max(0, num(P.st.gil, 0) - n);
  }
  function shopFor(npc) {
    var shops = rulesList('shp_'); if (!shops.length) return null;
    var at = G.chIdx[npc.chapter]; if (at == null) at = G.chIdx[P.st.chapter]; if (at == null) at = 0;
    var best = null, bi = -1;
    shops.forEach(function (sh) { var i = G.chIdx[sh.chapterAvailable]; i = i == null ? 0 : i; if (i <= at && i >= bi) { best = sh; bi = i; } });
    return best || shops[0];
  }
  // Every shop sells one kind of thing. The town's three counters are: items (shop:item), arms and armor (shop:weapon), and
  // seeds (shop:armor, whose counter the world draws but which sells seeds). Nothing with a price of 0 is ever on a counter.
  function tradeOf(npc) {
    var t = String(npc.slot || npc.role || '').replace(/^shop:?/, '');
    return t === 'weapon' ? 'arms' : t === 'armor' ? 'seeds' : 'items';
  }
  function tradeLabel(trade) { return trade === 'arms' ? 'Arms and Armor' : trade === 'seeds' ? 'Seeds' : 'Provisions'; }
  function tradeGreeting(trade) {
    return trade === 'arms' ? 'Welcome! Blades, staves, coats and rings, fitted for the road. Bring coin and I will fit each of you.'
      : trade === 'seeds' ? 'Welcome! Seeds for the lantern road. Each one wakes a gift in whoever carries it.'
      : 'Welcome! Bread, ale and tonics to keep you on your feet. Have a look.';
  }
  function seedLines(npc) {
    var town = ''; try { town = placeName(curMap()); } catch (e) { town = ''; }
    var v = [
      ['Seeds are the quiet gift of the lantern road' + (town ? ', and ' + town + ' has its share' : '') + '.', 'Carry one and its craft wakes in you, battle by battle.'],
      ['Every seed holds a craft, waiting for the right hands.', 'Choose well, and set them in your gear.'],
      ['Fresh seeds, gathered along the road' + (town ? ' to ' + town : '') + '.', 'Link one to another and see what grows.']
    ];
    return v[hash32(String(npc.id)) % v.length];
  }
  function inTrade(r, trade) {
    if (num(r.price, 0) <= 0) return false;
    if (/^eqp_/.test(r.id)) return trade === 'arms';
    if (/^mat_/.test(r.id)) return trade === 'seeds';
    return trade === 'items' && r.kind !== 'key';
  }
  function shopWares(shop, npc) {
    var trade = tradeOf(npc), out = [];
    (shop.inventory || []).forEach(function (l) { var r = l && rulesRec(l.item); if (r && inTrade(r, trade) && out.indexOf(r) < 0) out.push(r); });
    if (trade === 'arms') {
      var up = rulesList('eqp_').filter(function (r) { return num(r.price, 0) > 0 && num(r.tier, 1) > chapterTier(); });
      var nt = 99; up.forEach(function (r) { nt = Math.min(nt, num(r.tier, 1)); });
      up.forEach(function (r) { if (num(r.tier, 1) === nt && out.indexOf(r) < 0) out.push(r); });
    }
    return out;
  }
  function gearCopies(r) { return num(ownedGear()[r.id], 0); }
  function statText(r) { return r.stats ? keys(r.stats).map(function (k) { return k + ' +' + r.stats[k]; }).join(', ') : ''; }
  function shopMenu(shop, npc, tab) {
    var pn = panel((shop.name || 'Shop') + ', ' + tradeLabel(tradeOf(npc)), function () { closeOverlay(); }), wares = shopWares(shop, npc);
    ownedGear();
    pn.body.appendChild(el('p', 'sg-dim', esc(totalGil() + ' gil')));
    var tabs = el('div', 'sg-btns');
    ['buy', 'sell'].forEach(function (t) {
      var b = el('button', 'sg-back' + (t === tab ? ' sg-sel' : ''), t === 'buy' ? 'Buy' : 'Sell'); b.type = 'button'; b.setAttribute('aria-pressed', t === tab ? 'true' : 'false');
      b.addEventListener('click', function () { audioUnlock(); shopMenu(shop, npc, t); });
      tabs.appendChild(b);
    });
    pn.body.appendChild(tabs);
    var pack = packCounts(), n = 0;
    if (tab === 'buy') {
      wares.forEach(function (r) {
        var eq = /^eqp_/.test(r.id), price = Math.max(0, num(r.price, 0)), have = eq ? gearCopies(r) : /^mat_/.test(r.id) ? seedCopies(r.id) : num(pack[r.id], 0);
        var sub = price + ' gil' + (eq ? (statText(r) ? ', ' + statText(r) : '') + ', have ' + have : ', have ' + have);
        pn.body.appendChild(item(r.name || r.id, sub, function () {
          if (totalGil() < price) { toast('Not enough gil.'); return; }
          spendGil(price);
          if (eq) P.shell.owned[r.id] = num(P.shell.owned[r.id], 0) + 1; else if (/^mat_/.test(r.id)) { P.shell.purse.seeds = P.shell.purse.seeds || {}; P.shell.purse.seeds[r.id] = num(P.shell.purse.seeds[r.id], 0) + 1; } else P.shell.purse.loot[r.id] = num(P.shell.purse.loot[r.id], 0) + 1;
          P.statusMemo = null; sfx('ui', 'confirm'); toast('Bought ' + (r.name || r.id) + '.'); autosave(); shopMenu(shop, npc, 'buy');
        }, { disabled: totalGil() < price }));
        n++;
      });
      var asks = []; try { asks = ES.objectives.shop(P.st, G.game.idx, npc.id); } catch (e) { asks = []; }
      asks.forEach(function (a) {
        var price = Math.max(0, a.price);
        pn.body.appendChild(item(nameOf(a.itm), price + ' gil, for ' + nameOf(a.qst), function () {
          if (totalGil() < price) { toast('Not enough gil.'); return; }
          spendGil(price); P.st.items = P.st.items || {}; P.st.items[a.itm] = num(P.st.items[a.itm], 0) + 1;
          sfx('ui', 'confirm'); toast('Bought ' + nameOf(a.itm) + '.'); autosave(); shopMenu(shop, npc, 'buy');
        }, { disabled: totalGil() < price }));
        n++;
      });
      if (!n) pn.body.appendChild(el('p', 'sg-dim', 'Nothing here is worth buying yet. Come back as the road goes on.'));
    } else {
      keys(pack).forEach(function (id) {
        var r = rulesRec(id); if (!r || r.kind === 'key' || num(r.price, 0) < 2) return;
        var val = Math.floor(num(r.price, 0) / 2);
        pn.body.appendChild(item(r.name || id, val + ' gil each, have ' + pack[id], function () {
          packTake(id, 1); P.shell.purse.gil += val; sfx('ui', 'confirm'); toast('Sold ' + (r.name || id) + '.'); autosave(); shopMenu(shop, npc, 'sell');
        })); n++;
      });
      var inUse = gearClaims(null);
      keys(ownedGear()).forEach(function (id) {
        var r = rulesRec(id), have = num(P.shell.owned[id], 0); if (!r || have < 1 || num(r.price, 0) < 2) return;
        var spare = have - num(inUse[id], 0), val = Math.floor(num(r.price, 0) / 2);
        pn.body.appendChild(item(r.name || id, val + ' gil each, have ' + have + (spare < 1 ? ', all worn' : ''), function () {
          P.shell.owned[id] = have - 1; if (P.shell.owned[id] < 1) delete P.shell.owned[id];
          P.shell.purse.gil += val; P.statusMemo = null; sfx('ui', 'confirm'); toast('Sold ' + (r.name || id) + '.'); autosave(); shopMenu(shop, npc, 'sell');
        }, { disabled: spare < 1 })); n++;
      });
    }
    if (!n) pn.body.appendChild(el('p', 'sg-note', tab === 'buy' ? 'Nothing is for sale here yet.' : 'You have nothing this shop will buy.'));
    openOverlay(pn.win, { kind: 'menu', back: function () { closeOverlay(); } });
    live((shop.name || 'Shop') + ', ' + tab + '.');
  }
  // Party: who fights (the first four) and who waits in reserve. Tap one member, then another, to swap their places.
  function partyMenu(pick) {
    var pn = panel('Party', mainMenu), all = rosterAll(), hint = pick != null && all[pick] ? 'Swap ' + nameOf(all[pick]) + ' with:' : 'Tap a member, then another to swap places.';
    pn.body.appendChild(el('p', 'sg-dim', esc(hint)));
    all.forEach(function (id, i) {
      var fights = i < PARTY_MAX, sel = pick === i, chip = fights ? 'Fights' : 'Reserve';
      var b = item((sel ? '> ' : '') + nameOf(id), chip, function () {
        if (pick == null) { partyMenu(i); return; }
        if (pick !== i) {
          var list = all.slice(), t = list[pick]; list[pick] = list[i]; list[i] = t;
          P.st.party = list; P.statusMemo = null;
          if (P.shell && P.shell.vitals && recoveryMode() === 'battle') P.shell.vitals = {};
          toast('Party changed.'); autosave();
        }
        partyMenu(null);
      });
      pn.body.appendChild(b);
    });
    if (all.length <= PARTY_MAX) pn.body.appendChild(el('p', 'sg-note', 'Everyone is fighting. Others who join the party will wait in reserve here.'));
    openOverlay(pn.win, { kind: 'menu', back: mainMenu });
  }
  function mainMenu() {
    var held = heldKeys(), win = el('div', 'sg-win sg-win-center'), list = el('div', 'sg-list sg-scroll');
    var gil = num(P.st.gil, 0) + num(P.shell.purse.gil, 0);
    win.appendChild(el('p', 'sg-dim', esc(chapterName(P.st.chapter)) + ', ' + esc(placeName(curMap())) + '<br>' + gil + ' gil, ' + fmtTime(P.shell.playMs)));
    list.appendChild(item('Status', '', function () { statusMenu(); }));
    list.appendChild(item('Party', rosterAll().length > PARTY_MAX ? 'Swap reserve' : '', function () { partyMenu(null); }));
    list.appendChild(item('Equip and Materia', '', function () { equipMenu(0); }));
    list.appendChild(item('Items', '', function () { itemsMenu(); }));
    if (recoveryMode() !== 'battle') list.appendChild(item('Magic', '', function () { magicMenu(); }));
    list.appendChild(item('Journal', '', function () { journalMenu(); }));
    if (WD.owRec) list.appendChild(item('World map', '', function () { worldMapMenu(); }));
    if (held['vehicle:airship'] && curMap().kind === 'overworld') list.appendChild(item('Airship', '', function () { airshipMenu(); }));
    list.appendChild(item('Save', '', function () { slotsMenu('save', mainMenu); }));
    list.appendChild(item('Settings', '', function () { settingsMenu(mainMenu); }));
    list.appendChild(item('Return to title', '', function () { autosave(); title(); }));
    win.appendChild(list);
    openOverlay(win, { kind: 'menu', back: closeMenu });
    warmWorldMap();
  }
  function bar(cur, max, cls) { var p = max > 0 ? Math.round(100 * cur / max) : 0; return '<div class="sg-bar ' + (cls || '') + '"><i style="width:' + p + '%"></i></div>'; }
  function statusMenu() {
    var pn = panel('Status', mainMenu), units = partyStats(), eps = epsFor(P.st.chapter);
    if (!units.length) pn.body.appendChild(el('p', 'sg-dim', 'No one is in the party yet.'));
    units.forEach(function (u) {
      var c = rulesRec(u.ref) || {}, box = el('div', 'sg-member'), st = u.stats || {};
      box.innerHTML = '<div class="sg-member-top"><strong>' + esc(u.name) + '</strong><span class="sg-chip">Lv ' + u.level + '</span>' + (c.weaponClass ? '<span class="sg-chip">' + esc(c.weaponClass) + '</span>' : '') + '</div>' +
        '<div>HP ' + u.hp + ' / ' + u.maxHp + bar(u.hp, u.maxHp) + 'MP ' + u.mp + ' / ' + u.maxMp + bar(u.mp, u.maxMp, 'mp') + expBarHtml(u.ref, u.level) + '</div>' +
        '<div class="sg-kv">' + ['str', 'mag', 'def', 'mdef', 'spd', 'luck'].filter(function (k) { return st[k] != null; }).map(function (k) { return '<span><b>' + k.toUpperCase() + '</b>' + st[k] + '</span>'; }).join('') + '</div>' +
        ((u.limits || []).length ? '<div class="sg-dim">Limit: ' + esc(u.limits.map(function (l) { return nameOf(l.abl || l.id); }).join(', ')) + '</div>' : '');
      pn.body.appendChild(box);
    });
    pn.body.appendChild(el('p', 'sg-note', esc(levelingMode() === 'chapter' ? 'Levels follow the chapter: ' + chapterName(P.st.chapter) + ' expects level ' + (eps ? eps.targetLevel : '?') + '.' : 'Fight to earn experience. ' + chapterName(P.st.chapter) + ' expects about level ' + (eps ? eps.targetLevel : '?') + '.')));
    openOverlay(pn.win, { kind: 'menu', back: mainMenu });
  }
  function equipMenu(mi) {
    var ids = roster();
    if (!ids.length) { toast('No one is in the party yet.'); return; }
    mi = clamp(mi || 0, 0, ids.length - 1);
    var chr = ids[mi], members = partyMembers(), m = members[mi], pn = panel('Equip and Materia', mainMenu);
    var tabs = el('div', 'sg-btns');
    ids.forEach(function (id, k) { var b = el('button', 'sg-back' + (k === mi ? ' sg-sel' : ''), esc(nameOf(id))); b.type = 'button'; b.setAttribute('aria-pressed', k === mi ? 'true' : 'false'); b.addEventListener('click', function () { equipMenu(k); }); tabs.appendChild(b); });
    pn.body.appendChild(tabs);
    function edit() { var o = P.shell.gear[chr]; if (!isObj(o)) o = P.shell.gear[chr] = {}; if (!isObj(o.equipment)) o.equipment = {}; return o; }
    ['weapon', 'armor', 'accessory'].forEach(function (slot) {
      var lab = el('label', 'sg-field'), sel = el('select', 'sg-select'), have = m.equipment.filter(function (id) { var e = rulesRec(id); return e && e.slot === slot; })[0] || '';
      lab.appendChild(el('span', '', slot.charAt(0).toUpperCase() + slot.slice(1)));
      sel.appendChild(new Option('(none)', ''));
      gearChoices(slot, chr).forEach(function (e) { var s = e.stats ? keys(e.stats).map(function (k) { return k + ' +' + e.stats[k]; }).join(', ') : ''; var lay = e.slotLayout ? ', ' + plural(num(e.slotLayout.count), 'slot') : ''; sel.appendChild(new Option(e.name + (s || lay ? ' (' + s + lay + ')' : ''), e.id)); });
      sel.value = have;
      sel.addEventListener('change', function () { edit().equipment[slot] = sel.value || null; P.statusMemo = null; equipMenu(mi); });
      lab.appendChild(sel);
      pn.body.appendChild(lab);
    });
    var prog = (G.b.charter.ruleset || {}).progression;
    if (prog === 'materia') {
      pn.body.appendChild(el('h3', '', 'Materia'));
      var slots = slotsOf([m]), owned = ownedMateria(P.st.chapter), placed = {};
      members.forEach(function (mm) { mm.materia.forEach(function (x) { (placed[x.mat] = placed[x.mat] || []).push(mm.chr); }); });
      if (!slots.length) pn.body.appendChild(el('p', 'sg-dim', 'This gear has no materia slots.'));
      slots.forEach(function (sl) {
        var lab = el('label', 'sg-field'), sel = el('select', 'sg-select'), cur = m.materia.filter(function (x) { return x.eqp === sl.eqp && x.slot === sl.slot; })[0];
        lab.appendChild(el('span', '', esc(nameOf(sl.eqp) + ', slot ' + (sl.slot + 1) + (sl.links.length ? ' (linked)' : ''))));
        sel.appendChild(new Option('(empty)', ''));
        owned.forEach(function (id) { if (m.materia.some(function (x) { return x.mat === id && !(x.eqp === sl.eqp && x.slot === sl.slot); })) return; var r = rulesRec(id), others = (placed[id] || []).filter(function (c) { return c !== chr; }), n = seedCopies(id), where = others.length && others.length >= n ? ' (on ' + others.map(nameOf).join(', ') + ')' : n > 1 ? ' (' + (n - others.length - (cur && cur.mat === id ? 1 : 0)) + ' of ' + n + ' free)' : ''; sel.appendChild(new Option(r.name + ' [' + (r.kind || 'materia') + ']' + where, id)); });
        sel.value = cur ? cur.mat : '';
        sel.addEventListener('change', function () {
          // Editing materia freezes every member's current layout, so moving one stone never shuffles the others.
          members.forEach(function (mm) { var o = P.shell.gear[mm.chr]; if (!isObj(o)) o = P.shell.gear[mm.chr] = {}; if (!Array.isArray(o.materia)) o.materia = mm.materia.map(function (x) { return { eqp: x.eqp, slot: x.slot, mat: x.mat }; }); });
          var v = sel.value;
          members.forEach(function (mm) { var o = P.shell.gear[mm.chr]; o.materia = o.materia.filter(function (x) { return !(mm.chr === chr && x.eqp === sl.eqp && x.slot === sl.slot); }); });
          if (v) {
            var held = [];
            members.forEach(function (mm) { P.shell.gear[mm.chr].materia.forEach(function (x) { if (x.mat === v) held.push({ mm: mm, x: x }); }); });
            if (held.length >= seedCopies(v)) { var vic = held[0]; P.shell.gear[vic.mm.chr].materia = P.shell.gear[vic.mm.chr].materia.filter(function (x) { return x !== vic.x; }); }
          }
          if (v) P.shell.gear[chr].materia.push({ eqp: sl.eqp, slot: sl.slot, mat: v });
          P.statusMemo = null;
          equipMenu(mi);
        });
        lab.appendChild(sel);
        pn.body.appendChild(lab);
      });
    }
    var row = el('div', 'sg-btns'), reset = el('button', 'sg-back', 'Optimize'); reset.type = 'button';
    reset.addEventListener('click', function () {
      // The guild layout, then the best gear each member is allowed, so anything you bought beyond this chapter's tier is worn.
      P.shell.gear = {};
      roster().forEach(function (c) {
        var o = P.shell.gear[c] = { equipment: {} };
        ['weapon', 'armor', 'accessory'].forEach(function (slot) {
          var best = null;
          gearChoices(slot, c).forEach(function (e) { if (!best || num(e.tier, 1) > num(best.tier, 1) || (num(e.tier, 1) === num(best.tier, 1) && num(e.price) > num(best.price))) best = e; });
          if (best) o.equipment[slot] = best.id;
        });
      });
      P.statusMemo = null; toast('Best gear worn, materia set to the recommended layout.'); equipMenu(mi);
    });
    row.appendChild(reset);
    pn.body.appendChild(row);
    pn.body.appendChild(el('p', 'sg-note', 'Each member is issued tier ' + chapterTier() + ' gear. Anything else must be bought once for each person who wears it. Optimize wears the best gear you own and lays the materia out as the guild recommends.'));
    openOverlay(pn.win, { kind: 'menu', back: mainMenu });
  }
  // Healing away from a battle: a member list, then a call into ENGINE_BATTLE's own heal math.
  function firstStanding() { var at = 0; partyStats().some(function (u, i) { if (u.hp > 0) { at = i; return true; } return false; }); return at; }
  function pickTarget(title, back, pick) {
    var pn = panel(title, back), list = el('div', 'sg-list');
    partyStats().forEach(function (u, i) { list.appendChild(item(u.name, u.hp + ' / ' + u.maxHp + ' HP, ' + u.mp + ' / ' + u.maxMp + ' MP', function () { pick(i); })); });
    pn.body.appendChild(list);
    openOverlay(pn.win, { kind: 'menu', back: back });
  }
  function useOutside(req, again) {
    var maxes = {};
    partyStats().forEach(function (u) { maxes[u.ref] = { mh: u.maxHp, mm: u.maxMp }; });
    var r;
    try { r = EB.useOutside({ ruleset: G.b.charter.ruleset, records: G.b.rules, party: partyMembers(), troopId: null, weatherId: null, inventory: battleKit() }, (hash32(G.slug + '|use|' + P.shell.steps + '|' + (P.uses = (P.uses || 0) + 1)) % 2147483646) + 1, req); } catch (e) { r = { error: e.message }; }
    if (!r || r.error) { toast(r && r.error ? r.error : 'That did nothing.'); sfx('ui', 'error'); again(); return; }
    r.party.forEach(function (u) { var m = maxes[u.chr] || {}; P.shell.vitals[u.chr] = { hp: u.hp, mp: u.mp, mh: m.mh || u.hp, mm: m.mm || u.mp }; });
    if (req.item) packTake(req.item, 1);
    P.statusMemo = null;
    sfx('ui', 'confirm');
    var gm = r.gainedMp || 0;
    toast(r.gained > 0 && gm > 0 ? 'Restored ' + r.gained + ' HP and ' + gm + ' MP.' : r.gained > 0 ? 'Restored ' + r.gained + ' HP.' : gm > 0 ? 'Restored ' + gm + ' MP.' : 'Nothing happened.');
    again();
  }
  function magicMenu() {
    var pn = panel('Magic', mainMenu), list = el('div', 'sg-list'), tip = el('p', 'sg-dim sg-desc', ''), any = false, rows;
    try { rows = EB.outsideAbilities({ ruleset: G.b.charter.ruleset, records: G.b.rules, party: partyMembers(), troopId: null, weatherId: null, inventory: {} }); } catch (e) { rows = []; }
    rows.forEach(function (m, mi) {
      if (!m.abls || !m.abls.length) return;
      m.abls.forEach(function (x) {
        any = true;
        var b = item(firstName(m.name) + ': ' + x.name, x.mp + ' MP', function () { pickTarget(x.name, magicMenu, function (idx) { useOutside({ actor: mi, abl: x.id, target: idx }, magicMenu); }); });
        ['focus', 'pointerenter'].forEach(function (n) { b.addEventListener(n, function () { tip.textContent = ablTip({ id: x.id }); }); });
        list.appendChild(b);
      });
    });
    if (!any) pn.body.appendChild(el('p', 'sg-dim', 'No one knows healing magic yet.'));
    else { pn.body.appendChild(list); pn.body.appendChild(tip); }
    openOverlay(pn.win, { kind: 'menu', back: mainMenu });
  }
  // The small picture of the whole overworld behind the World map. Drawing every tile takes seconds on a slow computer, so it is
  // made a square of land at a time, nearest the party first, while a menu is open, and kept: opening it again costs nothing.
  // It is drawn anew only when the land itself changes (a pass opens).
  var WMAP_CHUNK = 16, WMAP_SLICE = 8;
  function worldPicture(om, at) {
    var land = om.drawAs || om, T = G.T, j = WD.picture;
    if (j && j.land === land) return j;
    var k = Math.min(1, 640 / Math.max(om.w * T, om.h * T)), C = WMAP_CHUNK, todo = [], x, y;
    for (y = 0; y < om.h; y += C) for (x = 0; x < om.w; x += C) todo.push([x, y]);
    if (at) todo.sort(function (a, b) { return Math.max(Math.abs(b[0] + C / 2 - at[0]), Math.abs(b[1] + C / 2 - at[1])) - Math.max(Math.abs(a[0] + C / 2 - at[0]), Math.abs(a[1] + C / 2 - at[1])); });
    j = WD.picture = { land: land, k: k, cv: makeCanvas(Math.round(om.w * T * k), Math.round(om.h * T * k)), todo: todo, timer: null, seen: null };
    var big = makeCanvas(C * T, C * T), bx = big.getContext('2d'), out = j.cv.getContext('2d');
    bx.imageSmoothingEnabled = false;
    out.fillStyle = '#16305e'; out.fillRect(0, 0, j.cv.width, j.cv.height);
    out.imageSmoothingEnabled = true; out.imageSmoothingQuality = 'high';
    // Halved until it is within a factor of two, so fine detail blends instead of dropping out.
    var halves = [], w = C * T;
    while (k * C * T < 0.5 * w) { w = Math.ceil(w / 2); halves.push(makeCanvas(w, w)); }
    halves.forEach(function (h) { var hx = h.getContext('2d'); hx.imageSmoothingEnabled = true; hx.imageSmoothingQuality = 'high'; });
    function piece(c) {
      bx.setTransform(1, 0, 0, 1, 0, 0); bx.globalAlpha = 1; bx.globalCompositeOperation = 'source-over';
      bx.clearRect(0, 0, big.width, big.height);
      try { ET.drawMap(bx, G.cache, land, { x: c[0] * T, y: c[1] * T, w: C * T, h: C * T }, 0); } catch (e) { bx.fillStyle = '#123'; bx.fillRect(0, 0, big.width, big.height); }
      var from = big;
      halves.forEach(function (h) { var hx = h.getContext('2d'); hx.clearRect(0, 0, h.width, h.height); hx.drawImage(from, 0, 0, h.width, h.height); from = h; });
      var x0 = Math.round(c[0] * T * k), y0 = Math.round(c[1] * T * k), x1 = Math.round((c[0] + C) * T * k), y1 = Math.round((c[1] + C) * T * k);
      out.drawImage(from, x0, y0, x1 - x0, y1 - y0);
    }
    function step() {
      j.timer = null;
      if (WD.picture !== j) return;
      if (!UI.overlay || UI.overlay.kind !== 'menu') return;   // back in the field: the rest waits for the next menu
      var t0 = now();
      do { piece(j.todo.pop()); } while (j.todo.length && now() - t0 < WMAP_SLICE);
      if (j.seen) j.seen();
      if (j.todo.length) j.timer = setTimeout(step, 4);
    }
    j.go = function () { if (j.todo.length && !j.timer) j.timer = setTimeout(step, 4); };
    return j;
  }
  function overworldSpot(om) {
    var here = curMap(), se;
    if (here && om && here.id === om.id) return [Math.round(P.walker ? P.walker.fx : P.shell.x), Math.round(P.walker ? P.walker.fy : P.shell.y)];
    se = siteEnterOf(here && here.id);
    return se && Array.isArray(se.entrance) ? se.entrance : null;
  }
  // Started as the main menu opens, so the picture is often ready by the time someone asks for it.
  function warmWorldMap() { try { var om = WD.owRec ? mapData(WD.owRec.id) : null; if (om) worldPicture(om, overworldSpot(om)).go(); } catch (e) { /* the World map draws it when it opens */ } }
  // The whole overworld fitted to the window. A gold marker is the party, or the site it is in.
  function worldMapMenu() {
    var pn = panel('World map', mainMenu), om = WD.owRec ? mapData(WD.owRec.id) : null, T = G.T;
    if (!om) { pn.body.appendChild(el('p', 'sg-dim', 'There is no world map in this game.')); openOverlay(pn.win, { kind: 'menu', back: mainMenu }); return; }
    var at = overworldSpot(om), pic = worldPicture(om, at), K = pic.k, held = heldKeys(), cv = makeCanvas(pic.cv.width, pic.cv.height), cx = cv.getContext('2d');
    function dot(tx, ty, col, r) { var x = (tx * T + T / 2) * K, y = (ty * T + T / 2) * K; r *= K; cx.fillStyle = '#000'; cx.beginPath(); cx.arc(x, y, r + 2, 0, 6.2832); cx.fill(); cx.fillStyle = col; cx.beginPath(); cx.arc(x, y, r, 0, 6.2832); cx.fill(); }
    var names = [], dots = [];
    (WD.owRec.sites || []).forEach(function (st) {
      if (!Array.isArray(st.entrance) || !siteOpen(st, held) || siteHidden(st)) return;
      dots.push([st.entrance[0], st.entrance[1], st.role === 'boss' ? '#d05050' : '#f2f2f2', Math.max(6, om.w * T / 90)]);
      names.push(nameOf(st.site));
    });
    if (at) dots.push([at[0], at[1], '#f2c94c', Math.max(8, om.w * T / 55)]);
    function paint() {
      cx.drawImage(pic.cv, 0, 0);
      dots.forEach(function (d) { dot(d[0], d[1], d[2], d[3]); });
      cv.classList.toggle('sg-worldmap-wait', pic.todo.length > 0);
    }
    cv.className = 'sg-worldmap';
    pic.seen = function () { if (document.contains(cv)) paint(); else pic.seen = null; };
    paint();
    pn.body.appendChild(cv);
    pn.body.appendChild(el('p', 'sg-dim sg-mapnote', (at ? 'Gold is the party. ' : '') + 'White is a place you can reach, red is trouble.' + (names.length ? ' Places: ' + esc(names.join(', ')) + '.' : '')));
    openOverlay(pn.win, { kind: 'menu', back: mainMenu, keepText: false });
    pic.go();
  }
  function itemsMenu() {
    var pn = panel('Items', mainMenu), held = heldKeys(), any = false;
    var gil = num(P.st.gil, 0) + num(P.shell.purse.gil, 0);
    pn.body.appendChild(el('div', 'sg-row', '<span>Gil</span><strong>' + gil + '</strong>'));
    var pk = packCounts(), usable = recoveryMode() !== 'battle', tipP = el('p', 'sg-dim sg-desc', ''), listB = el('div', 'sg-list');
    keys(pk).forEach(function (id) {
      var q = pk[id], r = rulesRec(id), fx = r && r.kind === 'consumable' ? rulesRec(r.effect) : null;
      any = true;
      if (usable && fx && fx.kind === 'heal' && !(fx.targeting && fx.targeting.side === 'foe')) {
        var b = item(nameOf(id), 'x' + q, function () { if (fx.targeting && fx.targeting.scope === 'all' && !fx.revive) { useOutside({ actor: 0, abl: 'item:' + id, item: id, target: firstStanding() }, itemsMenu); return; } pickTarget('Use ' + nameOf(id), itemsMenu, function (idx) { useOutside({ actor: 0, abl: 'item:' + id, item: id, target: idx }, itemsMenu); }); });
        ['focus', 'pointerenter'].forEach(function (n) { b.addEventListener(n, function () { tipP.textContent = ablTip({ item: id }); }); });
        listB.appendChild(b);
      } else pn.body.appendChild(el('div', 'sg-row', '<span>' + esc(nameOf(id)) + '</span><span>x' + q + '</span>'));
    });
    if (listB.children.length) { pn.body.appendChild(listB); pn.body.appendChild(tipP); }
    var keyItems = keys(held).filter(function (k) { return /^item:seal:|^vehicle:/.test(k); });
    if (keyItems.length) {
      pn.body.appendChild(el('h3', '', 'Key items'));
      keyItems.forEach(function (k) { var m = /^item:seal:(.*)$/.exec(k); pn.body.appendChild(el('div', 'sg-row', '<span>' + esc(m ? 'Seal of ' + chapterName(m[1]) : k === 'vehicle:ship' ? 'Ship' : 'Airship') + '</span><span class="sg-chip ok">held</span>')); });
    }
    var small = keys(P.shell.keys).filter(function (k) { return P.shell.keys[k]; });
    if (small.length) pn.body.appendChild(el('p', 'sg-dim', plural(small.length, 'small dungeon key') + ' in hand.'));
    if (!any && !keyItems.length) pn.body.appendChild(el('p', 'sg-dim', 'The pack is light for now.'));
    openOverlay(pn.win, { kind: 'menu', back: mainMenu });
  }
  // Where the road out of the chapter lies. The main quest's last step before "done" is a gate on the overworld; the Journal and
  // a one-time notice say which way it is, measured from the player on the overworld or from the boss dungeon's door.
  function compassWord(dx, dy) {
    var ax = Math.abs(dx), ay = Math.abs(dy), ns = dy < 0 ? 'north' : 'south', ew = dx < 0 ? 'west' : 'east';
    if (ax <= ay / 2) return ns; if (ay <= ax / 2) return ew; return ns + ew;
  }
  function exitHint() {
    var qs = G.game.idx.quests, found = null;
    keys(P.st.quests).forEach(function (id) {
      var q = P.st.quests[id], def = qs[id];
      if (found || !q || q.stage == null || !def || !def.stageAt) return;
      var st = def.stages[def.stageAt[q.stage]];
      if (st && st.key === 'exit' && storyRec(id) && storyRec(id).kind === 'main') found = { chp: storyRec(id).chapter || P.st.chapter };
    });
    if (!found || !WD.owRec) return null;
    var chp = found.chp, reg = (WD.owRec.regions || []).filter(function (r) { return r.chapter === chp; })[0];
    var gate = reg && (WD.owRec.gates || []).filter(function (g) { return g.from === reg.region && Array.isArray(g.cells) && g.cells.length; })[0];
    if (!gate) return null;
    var cell = gate.cells[0], m = curMap(), from = null, onMap = m && m.kind === 'overworld';
    if (onMap) from = [P.shell.x, P.shell.y];
    else { var bs = (WD.owRec.sites || []).filter(function (x) { return x.chapter === chp && x.role === 'boss'; })[0]; from = bs && bs.entrance; }
    if (!from) return null;
    var dx = cell[0] - from[0], dy = cell[1] - from[1];
    if (Math.abs(dx) + Math.abs(dy) < 3) return { id: chp, cells: gate.cells, text: 'The road onward is right here.' };
    var w = compassWord(dx, dy);
    return { id: chp, cells: gate.cells, text: onMap ? 'The road onward lies to the ' + w + '.' : 'Leave the dungeon. The road onward lies ' + w + ' of its door.' };
  }
  // The pass between regions is walkable once its gate opens, but the generator leaves mountains drawn on it.
  // While it is open the cells are painted over with the ground of the nearest open land beside them.
  function syncPass() {
    var m = WD.maps && WD.owRec && WD.maps[WD.owRec.id], ow = m && m.ow;
    if (!ow || !Array.isArray(ow.gates)) return;
    var W = m.w, held = heldKeys();
    if (!WD.passOrig) WD.passOrig = {};
    if (!WD.passCells) { WD.passCells = []; for (var q = 0; q < ow.gateAt.length; q++) if (ow.gateAt[q] >= 0 && ow.gates[ow.gateAt[q]] && (ow.gates[ow.gateAt[q]].kind === 'pass' || ow.gates[ow.gateAt[q]].kind === 'landing' || ow.gates[ow.gateAt[q]].kind === 'seawall')) WD.passCells.push(q); }
    var changed = false;
    WD.passCells.forEach(function (i) {
      var cx = i % W, cy = (i - cx) / W, open = EW.overworld.walkable(ow, i, held, false);
      if (!open) { if (WD.passOrig[i]) { m.ground[i] = WD.passOrig[i][0]; m.deco[i] = WD.passOrig[i][1]; delete WD.passOrig[i]; changed = true; } return; }
      if (WD.passOrig[i]) return;
      var src = null;
      [[0, -1], [0, 1], [-1, 0], [1, 0]].forEach(function (d) {
        var j = (cy + d[1]) * W + cx + d[0];
        if (src != null || j < 0 || j >= m.ground.length || ow.gateAt[j] >= 0 || !footOk(ow, j, held)) return;
        var til = artRec(String(m.ground[j] || '').split(':')[0]);
        if (til && til.key !== 'mountain' && !m.deco[j]) src = j;
      });
      if (src == null) return;
      WD.passOrig[i] = [m.ground[i], m.deco[i]];
      m.ground[i] = m.ground[src]; m.deco[i] = m.deco[src]; changed = true;
    });
    if (changed) m.drawAs = Object.assign({}, m, { drawAs: null }); // a new object makes the renderer rebuild its tile cache
  }
  function maybeExitHint() {
    if (!P.shell || P.mode !== 'field') return;
    var h = null; try { h = exitHint(); } catch (e) { h = null; }
    if (!h) return;
    P.shell.hinted = P.shell.hinted || {};
    if (P.shell.hinted[h.id]) return;
    P.shell.hinted[h.id] = 1; toast(h.text);
  }
  function journalMenu() {
    var pn = panel('Journal', mainMenu), qs = G.game.idx.quests, any = false;
    keys(P.st.quests).forEach(function (id) {
      var q = P.st.quests[id], def = qs[id];
      if (!q || q.stage == null || !def) return;
      any = true;
      var at = def.stageAt ? def.stageAt[q.stage] : -1, st = def.stages[at] || {}, done = at === def.stages.length - 1;
      var prog = [];
      if (!done && !q.failed) { try { prog = ES.objectives.progress(P.st, G.game.idx, id); } catch (e) { prog = []; } }
      pn.body.appendChild(el('div', 'sg-row', '<span>' + esc(nameOf(id)) + (String(st.label || q.stage) === String(nameOf(id)) ? '' : '<span class="sg-dim sg-obj">' + esc(st.label || q.stage) + '</span>') + '</span>' + (q.failed ? '<span class="sg-chip warn">failed</span>' : done ? '<span class="sg-chip ok">done</span>' : '<span class="sg-chip">active</span>')));
      if (!done && !q.failed && st.key === 'exit') { var eh = null; try { eh = exitHint(); } catch (e) { eh = null; } if (eh) pn.body.appendChild(el('div', 'sg-dim sg-obj', 'To do: ' + esc(eh.text))); }
      prog.forEach(function (p2) { pn.body.appendChild(el('div', 'sg-dim sg-obj', (p2.done ? 'Done: ' : p2.waiting ? 'Later: ' : 'To do: ') + esc(objectiveText(p2)))); });
    });
    if (!any) pn.body.appendChild(el('p', 'sg-dim', 'No quests yet.'));
    openOverlay(pn.win, { kind: 'menu', back: mainMenu });
  }
  // The airship lands in front of any site whose chapter key the party holds (Day 148's rule: it reaches any land, and
  // every site entrance already needs its chapter key).
  function airshipMenu() {
    var pn = panel('Airship', mainMenu), held = heldKeys(), list = el('div', 'sg-list');
    (WD.owRec.sites || []).filter(function (s) { return s.role !== 'boss' && siteOpen(s, held) && !siteHidden(s) && Array.isArray(s.front); }).forEach(function (s) {
      list.appendChild(item(nameOf(s.site), chapterName(s.chapter), function () {
        closeOverlay(); P.mode = 'field';
        var v = vehOf(), cm = curMap();
        if (v.on === 'ship' && cm.kind === 'overworld') v.ship = { x: P.shell.x, y: P.shell.y };
        v.on = 'airship'; v.airship = null;
        transfer({ map: WD.owRec.id, at: s.front.slice(), dir: 'down' }, { noStory: false });
        P.enterPending = null;
      }));
    });
    pn.body.appendChild(list);
    openOverlay(pn.win, { kind: 'menu', back: mainMenu });
  }
  function slotsMenu(mode, back) {
    var pn = panel(mode === 'save' ? 'Save' : 'Load', back || function () { closeOverlay(); if (P.mode === 'menu') P.mode = 'field'; });
    var list = el('div', 'sg-list');
    allSlots().forEach(function (x) {
      if (mode === 'save' && x.slot === 'auto') return;
      var s = x.save, label = x.slot === 'auto' ? 'Autosave' : 'Slot ' + x.slot, sub = s ? (s.chapter || '') + ', ' + fmtTime(s.shell && s.shell.playMs || 0) : 'Empty';
      var b = item(label, '', function () {
        if (mode === 'save') { var r = saveTo(x.slot); toast(r.error ? r.error : 'Saved to ' + label + '.'); if (!r.error) sfx('ui', 'confirm'); slotsMenu(mode, back); return; }
        if (!s) return;
        var e = restore(s); if (e) toast(e);
      }, { disabled: mode === 'load' && !s });
      b.querySelector('small') || b.appendChild(el('small', '', sub));
      list.appendChild(b);
    });
    pn.body.appendChild(list);
    var row = el('div', 'sg-btns');
    if (mode === 'save') { var d = el('button', 'sg-back', 'Download save file'); d.type = 'button'; d.addEventListener('click', downloadSave); row.appendChild(d); }
    else { var l = el('button', 'sg-back', 'Load a save file'); l.type = 'button'; l.addEventListener('click', function () { pickSaveFile(function (s) { var e = restore(s); if (e) toast(e); }); }); row.appendChild(l); }
    if (!onPi()) {
      pn.body.appendChild(row);
      pn.body.appendChild(el('p', 'sg-note', 'Saves live in this browser. A downloaded save file plays in any copy of this game.'));
    }
    if (mode === 'save' && P.mode !== 'menu') P.mode = 'menu';
    openOverlay(pn.win, { kind: 'menu', back: back || function () { closeOverlay(); if (P.mode === 'menu') P.mode = 'field'; } });
  }

  // ---------------------------------------------------------------- settings
  var SET = { music: 0.7, sfxVol: 0.8, muted: false, text: 'normal', pad: 'auto', encounters: true, speed: 1, autoBattle: false, screen: 'classic' };
  var SET_KEY = 'saga150:settings';
  function loadSettings() { try { var s = JSON.parse(load(SET_KEY) || 'null'); if (isObj(s)) keys(SET).forEach(function (k) { if (s[k] !== undefined && typeof s[k] === typeof SET[k]) SET[k] = s[k]; }); } catch (e) { /* defaults */ } }
  function saveSettings() { store(SET_KEY, JSON.stringify(SET)); if (AU.a) AU.a.setVolume({ music: SET.music, sfx: SET.sfxVol, muted: SET.muted }); layout(); }
  function settingsMenu(back) {
    var pn = panel('Settings', back);
    function range(label, k) {
      var lab = el('label', 'sg-field'), r = el('input', 'sg-range');
      r.type = 'range'; r.min = '0'; r.max = '100'; r.value = String(Math.round(SET[k] * 100));
      lab.appendChild(el('span', '', label));
      r.addEventListener('input', function () { SET[k] = Number(r.value) / 100; saveSettings(); });
      lab.appendChild(r); return lab;
    }
    function pick(label, k, opts) {
      var lab = el('label', 'sg-field'), s = el('select', 'sg-select');
      lab.appendChild(el('span', '', label));
      opts.forEach(function (o) { s.appendChild(new Option(o[1], String(o[0]))); });
      s.value = String(SET[k]);
      s.addEventListener('change', function () { var v = s.value; SET[k] = typeof SET[k] === 'boolean' ? v === 'true' : typeof SET[k] === 'number' ? Number(v) : v; saveSettings(); if (k === 'screen') setupCanvas(); });
      lab.appendChild(s); return lab;
    }
    pn.body.appendChild(range('Music volume', 'music'));
    pn.body.appendChild(range('Sound effects', 'sfxVol'));
    pn.body.appendChild(pick('Sound', 'muted', [[false, 'On'], [true, 'Muted']]));
    pn.body.appendChild(pick('Text speed', 'text', [['slow', 'Slow'], ['normal', 'Normal'], ['fast', 'Fast'], ['instant', 'Instant']]));
    pn.body.appendChild(pick('Battle speed', 'speed', [[0.75, 'Calm'], [1, 'Normal'], [1.5, 'Quick'], [2, 'Fastest']]));
    pn.body.appendChild(pick('Random battles', 'encounters', [[true, 'On'], [false, 'Off (story only)']]));
    pn.body.appendChild(pick('Screen shape', 'screen', [['classic', 'Classic'], ['wide', 'Widescreen (16:9)']]));
    if (!onPi()) pn.body.appendChild(pick('Touch controls', 'pad', [['auto', 'Automatic'], ['on', 'Always show'], ['off', 'Hide']]));
    pn.body.appendChild(el('p', 'sg-note', onPi() ? 'Up and down choose a setting, left and right change it, B goes back. Hold Select and Start to quit the game.' : 'Keyboard: arrows or WASD to move, Enter, Space, or Z to confirm, Escape or X to cancel, M for the menu. In this list, left and right change a setting.'));
    openOverlay(pn.win, { kind: 'menu', back: back });
  }

  // ---------------------------------------------------------------- the page: canvas, overlays, toasts, layout
  var UI = { root: null, stage: null, cv: null, ctx: null, layer: null, pad: null, padCv: null, padCtx: null, toast: null, live: null, file: null, overlay: null, keys: null };
  function onPi() {
    if (/retropie/.test(String(window.location && window.location.hash || ''))) return true;
    try { return Array.prototype.some.call(navigator.getGamepads(), function (p) { return !!p && p.id === 'RetroPie joystick'; }); } catch (e) { return false; }
  }
  function buildDom(host) {
    var root = el('div', 'sg');
    root.setAttribute('role', 'application');
    root.setAttribute('aria-label', 'Saga game');
    var main = el('div', 'sg-main'), stage = el('div', 'sg-stage'), cv = el('canvas', 'sg-cv');
    stage.tabIndex = 0;
    cv.setAttribute('aria-hidden', 'true');
    stage.appendChild(cv);
    var layer = el('div', 'sg-layer'), toastEl = el('div', 'sg-toast');
    toastEl.setAttribute('role', 'status');
    stage.appendChild(layer); stage.appendChild(toastEl);
    main.appendChild(stage);
    root.appendChild(main);
    var pad = el('div', 'sg-pad'), padCv = el('canvas', 'sg-pad-cv');
    padCv.setAttribute('aria-label', 'Touch controls: direction pad, A, B, and menu');
    pad.appendChild(padCv);
    root.appendChild(pad);
    var keysEl = el('div', 'sg-keys', '<kbd>&larr;</kbd><kbd>&uarr;</kbd><kbd>&darr;</kbd><kbd>&rarr;</kbd> move &middot; <kbd>Enter</kbd> confirm &middot; <kbd>Esc</kbd> back &middot; <kbd>M</kbd> menu &middot; <a href="' + PORTFOLIO + '" target="_blank" rel="noopener">AppADay</a>');
    root.appendChild(keysEl);
    var liveEl = el('div', 'sg-sr'); liveEl.setAttribute('aria-live', 'polite');
    root.appendChild(liveEl);
    var file = el('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true;
    root.appendChild(file);
    host.appendChild(root);
    // On a RetroPie the launcher opens the page with #retropie: no key hints, no mouse, no file pickers a controller cannot close.
    var pi = onPi();
    root.classList.toggle('is-pi', pi);
    root.classList.toggle('mouse-idle', pi);
    root.addEventListener('mousemove', function (e) { if (e.movementX || e.movementY) mouseIdle(false); });
    UI.root = root; UI.stage = stage; UI.cv = cv; UI.layer = layer; UI.toast = toastEl; UI.live = liveEl; UI.file = file; UI.pad = pad; UI.padCv = padCv; UI.keys = keysEl; UI.main = main;
  }
  // The player's own screen shape. Classic is the size the Charter set; Widescreen keeps its height and widens the view to
  // 16:9 (the map shows more to the sides, menus and battles stretch to fit). A Charter already that wide is left alone.
  function applyScreen() {
    var bw = G.baseW || G.W, bh = G.baseH || G.H;
    G.baseW = bw; G.baseH = bh;
    G.H = bh;
    G.W = SET.screen === 'wide' && bw / bh < 1.7 ? clamp(Math.round(bh * 16 / 9 / 2) * 2, 160, 640) : bw;
  }
  function setupCanvas() {
    applyScreen();
    UI.cv.width = G.W; UI.cv.height = G.H;
    UI.ctx = UI.cv.getContext('2d');
    if (UI.ctx) UI.ctx.imageSmoothingEnabled = false;
    layout();
  }
  function padWanted() {
    if (SET.pad === 'on') return true;
    if (SET.pad === 'off') return false;
    var coarse = false;
    try { coarse = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches); } catch (e) { coarse = false; }
    return coarse || window.innerWidth < 700;
  }
  function layout() {
    if (!UI.root) return;
    var vw = window.innerWidth || 1024, vh = window.innerHeight || 768, pad = padWanted();
    UI.root.classList.toggle('has-pad', pad);
    // With the controller the stage sits at the top and the controller takes the rest of the screen, at least 150 px tall.
    var minPad = pad ? 150 : 0, keysH = pad ? 0 : 34, availW = vw, availH = Math.max(120, vh - minPad - keysH - (pad ? 10 : 0));
    var k = Math.min(availW / G.W, availH / G.H);
    if (k >= 2) k = Math.floor(k);
    var w = Math.floor(G.W * k), h = Math.floor(G.H * k);
    UI.stage.style.width = w + 'px'; UI.stage.style.height = h + 'px';
    if (pad) {
      var pw = Math.min(vw, 560), ph = Math.max(minPad, Math.min(300, vh - h - 14)), lk = pw / G.W;
      UI.padCv.width = G.W; UI.padCv.height = Math.max(60, Math.round(ph / lk));
      UI.padCv.style.width = pw + 'px'; UI.padCv.style.height = ph + 'px';
      PAD.layout = EU.touch.layout(padScheme(), UI.padCv.width, UI.padCv.height, padSkin());
    }
    UI.root.style.setProperty('--u', (w / G.W).toFixed(3) + 'px');
    UI.scale = w / G.W;
    drawPad();
  }
  // Menu words are drawn with the game's own pixel font, so the menus match the status panel. The real text stays in the page
  // (visually hidden) for screen readers and for anything that reads the menu; the canvas is only the picture of it.
  function pixelText(root) {
    var font = G.font, walker, nodes = [], n;
    if (!font || !EU || !EU.text) return;
    walker = document.createTreeWalker(root, 4, null, false);
    while ((n = walker.nextNode())) {
      var par = n.parentNode, t = n.nodeValue;
      if (!par || !/\S/.test(t) || t.length > 44 || /^(SELECT|OPTION|TEXTAREA|INPUT|SCRIPT|STYLE|CANVAS)$/.test(par.tagName) || par.classList.contains('sg-px-t')) continue;
      nodes.push(n);
    }
    nodes.forEach(function (tn) {
      var par = tn.parentNode, str = tn.nodeValue.replace(/\s+/g, ' ').replace(/^ | $/g, '');
      var w = Math.max(1, EU.measure(font, str, 1) + 1), h = font.line + 1;
      var cv = makeCanvas(w, h), ctx = cv.getContext('2d');
      if (!ctx) return;
      var color = 'inherit';
      try { color = getComputedStyle(par).color || '#e8e8f0'; } catch (e) { color = '#e8e8f0'; }
      EU.text(ctx, font, str, 0, 0, { color: color, shadow: '#000000', scale: 1 });
      cv.className = 'sg-px'; cv.setAttribute('aria-hidden', 'true');
      cv.style.width = 'calc(' + w + ' * var(--u) * ' + G.u + ')';
      var hid = document.createElement('span'); hid.className = 'sg-px-t'; hid.textContent = tn.nodeValue;
      par.replaceChild(hid, tn);
      par.insertBefore(cv, hid);
    });
  }
  function openOverlay(node, o) {
    closeOverlay();
    o = o || {};
    UI.overlay = { node: node, kind: o.kind || 'menu', back: o.back || null, keepText: !!o.keepText, extra: null };
    UI.layer.appendChild(node);
    if (!o.keepText || o.px) pixelText(node);
    UI.root.classList.toggle('has-overlay', UI.overlay.kind !== 'battle');
    var all = focusables(), f = all.filter(function (x) { return !x.classList.contains('sg-back'); })[0] || all[0];
    if (f) { try { f.focus({ preventScroll: true }); } catch (e) { f.focus(); } }
  }
  function closeOverlay() {
    if (!UI.overlay) return;
    detach(UI.overlay.node);
    if (UI.overlay.extra) detach(UI.overlay.extra);
    UI.overlay = null;
    UI.root.classList.remove('has-overlay');
    if (UI.stage) try { UI.stage.focus({ preventScroll: true }); } catch (e) { /* ok */ }
  }
  function focusables() { return UI.overlay ? Array.prototype.slice.call(UI.overlay.node.querySelectorAll('button:not([disabled]), select, input')) : []; }
  function moveFocus(d) {
    var list = focusables();
    if (!list.length) return;
    var i = list.indexOf(document.activeElement);
    i = i < 0 ? 0 : (i + d + list.length) % list.length;
    try { list[i].focus({ preventScroll: false }); } catch (e) { list[i].focus(); }
    sfx('ui', 'move');
  }
  function isSetting(n) { return !!n && (n.tagName === 'SELECT' || (n.tagName === 'INPUT' && n.type === 'range')); }
  function changeSetting(n, btn) {
    var was = n.value;
    if (n.tagName === 'SELECT') { var c = n.options.length; if (c) n.selectedIndex = (n.selectedIndex + (btn === 'left' ? c - 1 : 1)) % c; }
    else if (btn !== 'a') n.value = String(Number(n.value) + (btn === 'left' ? -5 : 5));
    if (n.value === was) return;
    var ev = document.createEvent('Event');
    ev.initEvent(n.tagName === 'SELECT' ? 'change' : 'input', true, false);
    n.dispatchEvent(ev);
    sfx('ui', 'move');
  }
  function overlayPress(btn) {
    var a = document.activeElement, inOverlay = UI.overlay && UI.overlay.node.contains(a);
    // A choice list or a slider: left and right change it, A steps a list to its next choice, up and down move on.
    if (inOverlay && isSetting(a) && (btn === 'left' || btn === 'right' || btn === 'a')) { changeSetting(a, btn); return; }
    if (btn === 'up' || btn === 'left') { moveFocus(-1); return; }
    if (btn === 'down' || btn === 'right') { moveFocus(1); return; }
    if (btn === 'a') { if (inOverlay && a.tagName === 'BUTTON') a.click(); else { var f = focusables()[0]; if (f && f.tagName === 'BUTTON') f.click(); } return; }
    if (btn === 'b' || btn === 'menu') { if (UI.overlay && UI.overlay.back) { sfx('ui', 'cancel'); UI.overlay.back(); } else if (btn === 'menu' && UI.overlay && UI.overlay.kind === 'battle') { /* menu does nothing in battle */ } }
  }
  var toastT = 0;
  // Notices wait their turn: a quest turn in says it is complete and hands over several rewards in one breath, and each must be
  // readable, so a notice that arrives while another is showing queues behind it.
  var toastQ = [];
  function showToast(msg, ms) { UI.toast.textContent = msg; pixelText(UI.toast); UI.toast.classList.add('is-on'); toastT = ms; live(msg); }
  function toast(msg) {
    if (!UI.toast) return;
    if (toastT > 0) { if (toastQ.length < 8 && toastQ.indexOf(msg) < 0) toastQ.push(msg); return; }
    showToast(msg, toastQ.length ? 1500 : 2200);
  }
  function live(msg) { if (UI.live) UI.live.textContent = msg; }
  function banner(text) { FX.banner = { text: text, t: 0 }; }
  function veil(html) {
    var v = el('div', 'sg-veil', html);
    if (UI.veil) detach(UI.veil);
    UI.veil = v;
    UI.stage.appendChild(v);
    return v;
  }
  function unveil() { if (UI.veil) { detach(UI.veil); UI.veil = null; } }

  // ---------------------------------------------------------------- input: keyboard, touch controller, stage pointer
  var IN = { keyHeld: null, padHeld: null, ptrHeld: null, gpHeld: null };
  var KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right', w: 'up', s: 'down', a: 'left', d: 'right', W: 'up', S: 'down', A: 'left', D: 'right' };
  var BTN = { Enter: 'a', ' ': 'a', z: 'a', Z: 'a', Escape: 'b', x: 'b', X: 'b', Backspace: 'b', m: 'menu', M: 'menu' };
  // A game controller: the d pad or the left stick walks and moves menus, A confirms, B backs out, Start or Y opens the menu.
  // Pads with the standard layout are read by button index; others fall back to the first two axes and the same buttons.
  var GP = { dir: null, held: {}, nextRepeat: 0, seen: false };
  function pollPad(dt) {
    var list = [];
    try { list = navigator.getGamepads ? navigator.getGamepads() : []; } catch (e) { list = []; }
    // Every connected controller plays: an arcade cabinet can show several, and the one in hand need not be the first.
    var pads = [], i;
    for (i = 0; i < (list ? list.length : 0); i++) if (list[i] && list[i].connected) pads.push(list[i]);
    if (!pads.length) { GP.dir = null; GP.held = {}; IN.gpHeld = null; return; }
    var b = function (n) { return pads.some(function (p) { return !!(p.buttons[n] && (p.buttons[n].pressed || p.buttons[n].value > 0.6)); }); };
    var stick = function (n) { return pads.reduce(function (v, p) { var x = p.axes[n] || 0; return Math.abs(x) > Math.abs(v) ? x : v; }, 0); };
    var ax = stick(0), ay = stick(1), dir = null;
    if (b(12) || ay < -0.55) dir = 'up'; else if (b(13) || ay > 0.55) dir = 'down'; else if (b(14) || ax < -0.55) dir = 'left'; else if (b(15) || ax > 0.55) dir = 'right';
    var btn = { a: b(0), b: b(1), menu: b(9) || b(3) };
    keys(btn).forEach(function (k) {
      if (btn[k] && !GP.held[k]) { audioUnlock(); press(k); }
      GP.held[k] = btn[k];
    });
    var field = P.mode === 'field' && !UI.overlay;
    IN.gpHeld = field ? dir : null;
    if (field) { GP.dir = dir; GP.nextRepeat = 0; return; }
    if (dir) {
      if (dir !== GP.dir) { GP.dir = dir; GP.nextRepeat = 380; audioUnlock(); press(dir); }
      else { GP.nextRepeat -= dt; if (GP.nextRepeat <= 0) { GP.nextRepeat = 130; press(dir); } }
    } else GP.dir = null;
  }
  function held() { return IN.keyHeld || IN.gpHeld || IN.padHeld || IN.ptrHeld || (P.autopilot ? P.autopilot.dir : null); }
  function stopWalking() { IN.keyHeld = null; IN.padHeld = null; IN.ptrHeld = null; if (P.autopilot) P.autopilot = null; }
  // The row under a resting mouse pointer is lit only while the mouse is what the player is using.
  function mouseIdle(on) { if (UI.root) UI.root.classList.toggle('mouse-idle', on); }
  function press(btn) {
    audioUnlock();
    mouseIdle(true);
    if (UI.veil && !UI.veil.dataset.passive) return;
    if (P.mode === 'battle' && BT && BT.hold && TXT.cur) { if (btn === 'a' || btn === 'b') advanceText(); return; }
    if (UI.overlay) { overlayPress(btn); return; }
    if (P.mode === 'event') { if (btn === 'a' || btn === 'b') { if (FX.card) { cardKey(); } else if (TXT.cur) advanceText(); } return; }
    if (P.mode === 'field') {
      if (btn === 'a') interact();
      else if (btn === 'menu' || btn === 'b') openMenu();
      return;
    }
    if (P.mode === 'battle') { if (btn === 'menu' || btn === 'b') { if (BT && BT.auto) { BT.auto = false; toast('Auto battle off.'); } } return; }
  }
  function onKeyDown(e) {
    var t = e.target, tag = t && t.tagName;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    var inForm = (tag === 'SELECT' || tag === 'INPUT' || tag === 'TEXTAREA') && !(UI.overlay && isSetting(t));
    if (inForm && e.key !== 'Escape') return;
    var dir = KEYS[e.key], btn = BTN[e.key];
    if (UI.overlay) {
      if (dir) { e.preventDefault(); press(dir); return; }
      if ((e.key === 'Enter' || e.key === ' ') && tag === 'BUTTON' && UI.overlay.node.contains(t)) return;
      if (btn) { e.preventDefault(); press(btn); }
      return;
    }
    if (dir) { e.preventDefault(); audioUnlock(); IN.keyHeld = dir; if (P.mode !== 'field') press(dir); return; }
    if (btn) { e.preventDefault(); if (!e.repeat) press(btn); }
  }
  function onKeyUp(e) { if (KEYS[e.key] && KEYS[e.key] === IN.keyHeld) IN.keyHeld = null; }
  var PAD = { layout: null, pressed: {}, ptrs: {} };
  function padScheme() { var s = G.kit.touch && G.kit.touch.scheme, ch = G.b && G.b.charter.specs && G.b.charter.specs.mobileControls; var ok = EU.SCHEMES; var v = ok.indexOf(s) >= 0 ? s : ok.indexOf(ch) >= 0 ? ch : 'dpad'; return v === 'tap' ? 'dpad' : v === 'hybrid' ? 'stick' : v; }
  // The Charter's skin, with controls sized to the controller area rather than to the game screen.
  function padSkin() { var s = {}, t = G.kit.touch || {}; keys(t).forEach(function (k) { s[k] = t[k]; }); var h = UI.padCv ? UI.padCv.height : 100; s.size = Math.round(Math.min(G.W * 0.4, h * 0.62)); return s; }
  function drawPad() {
    if (!UI.padCv || !PAD.layout || !UI.root.classList.contains('has-pad')) return;
    var c = UI.padCv.getContext && UI.padCv.getContext('2d');
    if (!c) return;
    c.imageSmoothingEnabled = false;
    c.clearRect(0, 0, UI.padCv.width, UI.padCv.height);
    try { EU.touch.draw(c, PAD.layout, padSkin(), { pressed: PAD.pressed, entries: G.ent, font: G.kit.font || null }); } catch (e) { /* the pad stays blank */ }
  }
  function padHit(e) { var r = UI.padCv.getBoundingClientRect(); return EU.touch.hit(PAD.layout, (e.clientX - r.left) / (r.width || 1) * UI.padCv.width, (e.clientY - r.top) / (r.height || 1) * UI.padCv.height); }
  function padUpdate() {
    var dir = null, pressed = {};
    keys(PAD.ptrs).forEach(function (id) { var h = PAD.ptrs[id]; if (!h) return; if ((h.key === 'dpad' || h.key === 'stick') && h.dir) { dir = h.dir; pressed[h.key] = h.key === 'stick' ? { vx: h.vx, vy: h.vy } : h.dir; } else if (h.key !== 'dpad' && h.key !== 'stick') pressed[h.key] = true; });
    IN.padHeld = P.mode === 'field' && !UI.overlay ? dir : null;
    PAD.pressed = pressed;
    drawPad();
  }
  function bindPad() {
    var cv = UI.padCv;
    cv.addEventListener('pointerdown', function (e) {
      e.preventDefault(); audioUnlock();
      try { cv.setPointerCapture(e.pointerId); } catch (x) { /* ok */ }
      var h = padHit(e);
      PAD.ptrs[e.pointerId] = h;
      if (h && (h.key === 'a' || h.key === 'b' || h.key === 'menu')) press(h.key);
      else if (h && h.dir && (UI.overlay || P.mode !== 'field')) press(h.dir);
      padUpdate();
    });
    cv.addEventListener('pointermove', function (e) {
      var old = PAD.ptrs[e.pointerId];
      if (!old) return;
      var h = padHit(e);
      if (h && (h.key === 'dpad' || h.key === 'stick')) { if (UI.overlay && h.dir && h.dir !== old.dir) press(h.dir); PAD.ptrs[e.pointerId] = h; padUpdate(); }
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (n) { cv.addEventListener(n, function (e) { delete PAD.ptrs[e.pointerId]; padUpdate(); }); });
  }
  // The stage itself: hold a finger on the map to walk toward it (Day 147's aim), tap to advance text, tap next to the
  // party to act on that cell.
  function bindStage() {
    var cv = UI.cv;
    function logical(e) { var r = cv.getBoundingClientRect(); return [(e.clientX - r.left) / (r.width || 1) * G.W, (e.clientY - r.top) / (r.height || 1) * G.H]; }
    function aim(e) {
      if (P.mode !== 'field' || !P.walker) { IN.ptrHeld = null; return; }
      var p = logical(e), cam = camera(curMap()), T = G.T, w = P.walker;
      var dx = p[0] - (w.fx * T + T / 2 - cam.x), dy = p[1] - (w.fy * T + T / 2 - cam.y);
      if (Math.abs(dx) < T * 0.6 && Math.abs(dy) < T * 0.6) { IN.ptrHeld = null; return; }
      IN.ptrHeld = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    }
    var down = null;
    cv.addEventListener('pointerdown', function (e) {
      audioUnlock();
      try { cv.setPointerCapture(e.pointerId); } catch (x) { /* ok */ }
      down = { x: e.clientX, y: e.clientY, t: now() };
      if (P.mode === 'event') { press('a'); e.preventDefault(); return; }
      if (P.mode === 'field') { aim(e); e.preventDefault(); }
    });
    cv.addEventListener('pointermove', function (e) { if (down && P.mode === 'field') aim(e); });
    ['pointerup', 'pointercancel'].forEach(function (n) {
      cv.addEventListener(n, function (e) {
        var wasTap = down && n === 'pointerup' && now() - down.t < 260 && Math.abs(e.clientX - down.x) < 10 && Math.abs(e.clientY - down.y) < 10;
        IN.ptrHeld = null; down = null;
        if (!wasTap || P.mode !== 'field' || !P.walker || P.walker.moving) return;
        var p = logical(e), cam = camera(curMap()), T = G.T, cx = Math.floor((p[0] + cam.x) / T), cy = Math.floor((p[1] + cam.y) / T), w = P.walker;
        var d = Math.abs(cx - w.x) + Math.abs(cy - w.y);
        if (d === 1) { w.dir = cx > w.x ? 'right' : cx < w.x ? 'left' : cy > w.y ? 'down' : 'up'; interact(); }
        else if (d === 0) interact();
        else if (d === 2 && (cx === w.x || cy === w.y) && npcAt(curMap(), cx, cy)) { w.dir = cx > w.x ? 'right' : cx < w.x ? 'left' : cy > w.y ? 'down' : 'up'; interact(); }
      });
    });
  }

  // ---------------------------------------------------------------- drawing
  var SPR = { party: null, walk: null };
  // The field sprite of someone placed on the stage by a scene: the role a stand-in wears, else the character's own. Someone
  // with neither is drawn as a plain marker, never as another character.
  var STAGE_SPR = {};
  function stageSprite(chr, look) {
    var key = chr + '|' + (look || '');
    if (STAGE_SPR[key] !== undefined) return STAGE_SPR[key];
    var all = artList('spr_').filter(function (s) { return s.mode === 'field' && s.subject; });
    var s = look ? all.filter(function (x) { return x.subject.kind === 'role' && (x.subject.ref === look || x.subject.ref === 'npc:' + look); })[0] : null;
    if (!s) s = all.filter(function (x) { return x.subject.kind === 'chr' && x.subject.ref === chr; })[0] || null;
    return (STAGE_SPR[key] = s ? { s: s, walk: ER.anim.forSprite(G.b.art, s, 'walk') } : null);
  }
  function leaderSprite() {
    var ids = roster(), lead = ids[0];
    if (SPR.lead === lead && SPR.party !== undefined) return SPR.party;
    var all = artList('spr_').filter(function (s) { return s.mode === 'field'; });
    var s = all.filter(function (x) { return x.subject && x.subject.kind === 'chr' && x.subject.ref === lead; })[0] || all.filter(function (x) { return x.kind === 'character'; })[0] || null;
    SPR.lead = lead; SPR.party = s;
    SPR.walk = s ? ER.anim.forSprite(G.b.art, s, 'walk') : null;
    return s;
  }
  function camera(m) {
    var T = G.T, w = P.walker, Wpx = m.w * T, Hpx = m.h * T, px = (w ? w.fx : 0) * T + T / 2, py = (w ? w.fy : 0) * T + T / 2;
    if (CAMFX) { px = CAMFX.cur[0] * T + T / 2; py = CAMFX.cur[1] * T + T / 2; }
    if (wraps(m)) return { x: Math.round(px - G.W / 2), y: Math.round(py - G.H / 2), w: G.W, h: G.H };
    var cx = Wpx <= G.W ? (Wpx - G.W) / 2 : clamp(px - G.W / 2, 0, Wpx - G.W), cy = Hpx <= G.H ? (Hpx - G.H) / 2 : clamp(py - G.H / 2, 0, Hpx - G.H);
    return { x: Math.round(cx), y: Math.round(cy), w: G.W, h: G.H };
  }
  // A vehicle at the foot point (x, y) of its cell. Day 147 art wins when the Art stage has a sprite for the role vehicle:ship or
  // vehicle:airship; otherwise a small pixel drawing stands in. flying lifts the airship off its shadow.
  function drawVehicle(ctx, kind, x, y, o) {
    o = o || {};
    var rec = vehicleSpriteRec(kind), u = G.u, bob = Math.round(Math.sin(now() / 420) * u);
    if (rec) { try { ER.draw.sprite(ctx, G.cache, rec.id, null, 0, x, y - (kind === 'airship' && o.flying ? 6 * u : 0), { dir: o.dir || 'down', pose: 'stand' }); return; } catch (e) { /* fall through to the drawing */ } }
    function r(c, dx, dy, w, h) { ctx.fillStyle = c; ctx.fillRect(x + dx * u, y + dy * u, w * u, h * u); }
    if (kind === 'ship') {
      y += bob;
      r('rgba(10,30,60,0.35)', -8, -1, 16, 2);
      r('#3b2314', -8, -5, 16, 4); r('#3b2314', -6, -1, 12, 1);
      r('#7a4b28', -7, -7, 14, 2); r('#a56a38', -7, -7, 14, 1);
      r('#2a170c', -9, -8, 2, 3); r('#2a170c', 7, -8, 2, 3);
      r('#4a3020', -1, -19, 2, 12);
      r('#f1ebd8', 1, -18, 7, 8); r('#d9d1b8', 1, -12, 7, 2);
      r('#f1ebd8', -7, -15, 6, 6);
      r('#d94a3a', -1, -21, 5, 2);
      return;
    }
    var lift = o.flying ? 6 * u : 0;
    if (o.flying) { ctx.fillStyle = 'rgba(0,0,0,0.28)'; ctx.save(); ctx.translate(x, y - 1 * u); ctx.scale(3, 1); ctx.beginPath(); ctx.arc(0, 0, 3 * u, 0, 6.2832); ctx.fill(); ctx.restore(); }
    y -= lift + (o.flying ? bob : 0);
    r('#c9453a', -9, -21, 18, 3); r('#e8d9b0', -10, -18, 20, 4); r('#c9453a', -10, -14, 20, 3); r('#e8d9b0', -8, -11, 16, 2);
    r('#a8352c', -6, -23, 12, 2);
    r('#3b2314', -6, -9, 1, 3); r('#3b2314', 5, -9, 1, 3);
    r('#6b4528', -6, -6, 12, 5); r('#8a5a34', -6, -6, 12, 1); r('#2a170c', -6, -2, 12, 1);
    r('#9aa4b0', 6, -5, 3, 1);
    var blade = Math.floor(now() / 90) % 2 === 0;
    r('#cfd6df', 9, blade ? -7 : -3, 1, 4);
  }
  // What the cells of an interior should show beyond the tiles: a boss waiting where the story will start its fight, a small
  // key over the key chest, a star over the sealed prize, a padlock on a door that is still shut.
  function bossTroopOf(evtId) {
    var e = storyRec(evtId), found = null;
    (e && e.pages || []).forEach(function (pg) { (function walk(l) { (l || []).forEach(function (c) { if (c && c.op === 'startBattle' && c.trp && !found) found = c.trp; if (c && c.op === 'if') { walk(c.then); walk(c['else']); } }); })(pg.cmds); });
    return found;
  }
  // The flag a boss event sets when the fight is won; once it is up the boss is gone from the map.
  function bossDownFlag(evtId) {
    var e = storyRec(evtId), found = null;
    (e && e.pages || []).forEach(function (pg) { (function walk(l) { (l || []).forEach(function (c) { if (!c || found) return; if (c.op === 'startBattle') (c.win || []).forEach(function (w) { if (w && w.op === 'setFlag' && !found) found = w.flg; }); if (c.op === 'if') { walk(c.then); walk(c['else']); } }); })(pg.cmds); });
    return found;
  }
  function bossSpriteOf(trp) {
    var t = rulesRec(trp), fam = null;
    (t && t.members || []).forEach(function (mb) { var en = rulesRec(mb.enm); if (en && en.isBoss && !fam) fam = en.family; });
    if (!fam) return null;
    var l = artList('spr_').filter(function (r) { return r.subject && r.subject.kind === 'fam' && r.subject.ref === fam; });
    return l.filter(function (r) { return /battle/.test(r.id); })[0] || l[0] || null;
  }
  function fieldMarks(m) {
    var out = [], held = heldKeys();
    movesNow().forEach(function (mv) {
      var e = mv.by === 'step' && mv.map === m.id ? storyRec(mv.evt) : null;
      var down = e && e.kind === 'boss' ? bossDownFlag(mv.evt) : null;
      if (down && ES.state.flag(P.st, G.game.idx, down) >= 1) return;
      if (e && e.kind === 'boss' && Array.isArray(e.at)) out.push({ kind: 'boss', at: e.at, spr: bossSpriteOf(bossTroopOf(mv.evt)) });
    });
    m.features.forEach(function (f) {
      if (f.kind === 'lock' && !(f.requires || []).every(function (k) { return held[k]; })) out.push({ kind: 'lock', at: f.at });
      if (f.kind === 'chest' && !P.shell.opened[m.id + '@' + f.at[0] + ',' + f.at[1]]) {
        if (typeof f.item === 'string' && /^item:key:/.test(f.item)) out.push({ kind: 'key', at: f.at });
        else if (f.prize) out.push({ kind: 'seal', at: f.at });
      }
    });
    return out;
  }
  function drawMark(ctx, k, x, y, t) {
    var u = G.u, bob = Math.round(Math.sin(t / 380) * u);
    function r(c, dx, dy, w, h) { ctx.fillStyle = c; ctx.fillRect(x + dx * u, y + dy * u, w * u, h * u); }
    if (k.kind === 'boss') {
      if (k.spr) { try { ER.draw.sprite(ctx, G.cache, k.spr.id, null, t, x, y, { dir: 'down', pose: 'stand' }); return; } catch (e) { /* drawn below */ } }
      r('rgba(0,0,0,0.4)', -7, -2, 14, 3); r('#5a0f18', -6, -16, 12, 14); r('#c0303c', -4, -14, 8, 6); r('#f4e4b0', -3, -12, 2, 2); r('#f4e4b0', 1, -12, 2, 2);
      return;
    }
    if (k.kind === 'lock') { r('#101018', -4, -9, 8, 7); r('#d8b048', -3, -8, 6, 5); r('#101018', -1, -6, 2, 2); r('#d8b048', -3, -12, 1, 4); r('#d8b048', 2, -12, 1, 4); r('#d8b048', -3, -13, 6, 1); return; }
    // a bright mote above a chest: gold key for the key chest, a pale star for the prize
    var cy = -17 + bob;
    if (k.kind === 'key') { r('#f6d860', -2, cy, 4, 4); r('#101018', -1, cy + 1, 2, 2); r('#f6d860', 0, cy + 4, 1, 5); r('#f6d860', 1, cy + 7, 2, 1); return; }
    r('#e8f0ff', -1, cy, 2, 8); r('#e8f0ff', -4, cy + 3, 8, 2); r('#9cc4ff', -2, cy + 1, 4, 6); r('#9cc4ff', -3, cy + 3, 6, 2);
  }
  function drawField(ctx, t) {
    var m = curMap(), T = G.T;
    if (!m) return;
    var cam = camera(m);
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, G.W, G.H);
    try { drawGround(ctx, m, cam, t); } catch (e) { /* a broken tile draws nothing */ }
    var sprites = [];
    (WD.npcsByMap[m.id] || []).forEach(function (n) {
      if (npcGone(n)) return;
      var a = P.actors[n.id] || {}, at = drawPos(a, actorPos(n));
      if (at[0] * T + T < cam.x || at[0] * T > cam.x + G.W + T || at[1] * T + T < cam.y || at[1] * T > cam.y + G.H + T * 2) return;
      sprites.push({ y: at[1], draw: function () { var x = at[0] * T + T / 2 - cam.x, y = at[1] * T + T - 1 - cam.y; if (n.sprite && artRec(n.sprite)) { try { ER.draw.sprite(ctx, G.cache, n.sprite, sceneWalking(n.id) ? ER.anim.forSprite(G.b.art, artRec(n.sprite), 'walk') : null, t, x, y, { dir: a.dir || n.facing || 'down', pose: 'stand' }); return; } catch (e) { /* marker below */ } } ctx.fillStyle = '#d8c070'; ctx.fillRect(x - 3, y - 10, 6, 10); } });
    });
    keys(STAGE).forEach(function (id) {
      var a = STAGE[id]; if (!a || a.map !== m.id) return;
      var ss = stageSprite(id, a.look), at = nearView(m, cam, drawPos(a, a.at));
      if (at[0] * T + T < cam.x || at[0] * T > cam.x + G.W + T || at[1] * T + T < cam.y || at[1] * T > cam.y + G.H + T * 2) return;
      sprites.push({ y: at[1] + 0.005, draw: function () {
        var x = Math.round(at[0] * T + T / 2 - cam.x), y = Math.round(at[1] * T + T - 1 - cam.y);
        ctx.save(); if (a.ghost) ctx.globalAlpha = 0.5 + 0.12 * Math.sin(t / 420);
        try { if (!ss) throw new Error('no sprite'); ER.draw.sprite(ctx, G.cache, ss.s.id, ss.walk && sceneWalking(id) ? ss.walk : null, t, x, y, { dir: a.dir || 'down', pose: 'stand' }); }
        catch (e) { ctx.fillStyle = '#e8e0c0'; ctx.fillRect(x - 4, y - 12, 8, 12); }
        ctx.restore();
      } });
    });
    if (m.kind !== 'overworld' && !(IX && IX.kind === 'scene')) {
      var vis = fieldMarks(m);
      vis.forEach(function (k) {
        if (k.at[0] * T + T < cam.x || k.at[0] * T > cam.x + G.W + T || k.at[1] * T + T < cam.y || k.at[1] * T > cam.y + G.H + T * 2) return;
        sprites.push({ y: k.at[1] + 0.003, draw: function () { drawMark(ctx, k, k.at[0] * T + T / 2 - cam.x, k.at[1] * T + T - 1 - cam.y, t); } });
      });
    }
    if (m.kind === 'overworld' && (!FX.passAt || t - FX.passAt > 500)) { FX.passAt = t; try { syncPass(); } catch (e) { /* keep the drawn tiles */ } }
    var w = P.walker, spr = leaderSprite(), vo = m.kind === 'overworld' ? vehOf().on : null;
    if (m.kind === 'overworld') ['ship', 'airship'].forEach(function (k) {
      var q = vehOf()[k]; if (!q) return;
      var qn = nearView(m, cam, [q.x, q.y]); q = { x: qn[0], y: qn[1] };
      if (q.x * T + T < cam.x || q.x * T > cam.x + G.W + T || q.y * T + T < cam.y || q.y * T > cam.y + G.H + T * 2) return;
      sprites.push({ y: q.y + (k === 'airship' ? 0.005 : 0.002), draw: function () { drawVehicle(ctx, k, q.x * T + T / 2 - cam.x, q.y * T + T - 1 - cam.y, { flying: false }); } });
    });
    if (w) sprites.push({ y: w.fy + 0.01, draw: function () {
      var x = Math.round(w.fx * T + T / 2 - cam.x), y = Math.round(w.fy * T + T - 1 - cam.y);
      if (vo === 'airship') { drawVehicle(ctx, 'airship', x, y, { flying: true, dir: w.dir }); return; }
      if (vo === 'ship') drawVehicle(ctx, 'ship', x, y, { dir: w.dir });
      if (spr) { try { ER.draw.sprite(ctx, G.cache, spr.id, w.moving || held() || sceneWalking('player') ? SPR.walk : null, w.walkT, x, vo === 'ship' ? y - 4 * G.u : y, { dir: w.dir, pose: 'stand' }); return; } catch (e) { /* marker below */ } }
      ctx.fillStyle = '#f0f0f0'; ctx.fillRect(x - 4, y - 12, 8, 12);
    } });
    sprites.sort(function (a, b) { return a.y - b.y; }).forEach(function (s) { s.draw(); });
    try { drawGround(ctx, m, cam, t, { layer: 'above' }); } catch (e) { /* fine */ }
  }
  function drawWindowText(ctx, t) {
    var tx = TXT.cur, u = G.u, font = G.font, line = font.line * u, padX = 8 * u, padY = 6 * u;
    if (!tx) return;
    var rows = 3, nameH = tx.name ? line : 0, h = rows * line + nameH + 2 * padY + 2 * u, x = 4 * u, y = G.H - h - 4 * u, w = G.W - 8 * u;
    EU.window(ctx, G.kit.window || null, x, y, w, h, { entries: G.ent, unit: u, open: tx.open });
    if (tx.open < 1) return;
    var ix = x + padX, iy = y + padY + u;
    if (tx.por) {
      try { var f = G.cache.portrait(tx.por, 'neutral'); if (f) { ER.draw.frame(ctx, f, ix, y + Math.round((h - f.h) / 2)); ix += f.w + 6 * u; } } catch (e) { /* no portrait */ }
    }
    var light = EU.color(G.kit.window && G.kit.window.light, G.ent, '#e8e8f0');
    if (tx.name) { EU.text(ctx, font, tx.name, ix, iy, { color: '#f0d070', shadow: '#000000', scale: u }); iy += line; }
    var page = tx.pages[tx.page], left = Math.floor(tx.shown);
    page.forEach(function (ln, i) {
      if (left <= 0) return;
      var s = ln.slice(0, left); left -= ln.length + 1;
      EU.text(ctx, font, s, ix, iy + i * line, { color: light, shadow: '#000000', scale: u });
    });
    if (tx.shown >= pageChars(tx) && Math.floor(t / 400) % 2 === 0 && !UI.overlay) {
      ctx.fillStyle = light;
      var ax = x + w - padX - 2 * u, ay = y + h - padY - 2 * u;
      ctx.fillRect(ax - 3 * u, ay - 3 * u, 7 * u, u); ctx.fillRect(ax - 2 * u, ay - 2 * u, 5 * u, u); ctx.fillRect(ax - u, ay - u, 3 * u, u); ctx.fillRect(ax, ay, u, u);
    }
  }
  function drawBanner(ctx) {
    var b = FX.banner;
    if (!b || P.mode === 'title' || P.mode === 'battle') return;
    var u = G.u, font = G.font, tw = EU.measure(font, b.text, u), w = tw + 16 * u, h = font.line * u + 10 * u, x = Math.round((G.W - w) / 2), y = 6 * u;
    var a = b.t < 200 ? b.t / 200 : b.t > 1600 ? Math.max(0, 1 - (b.t - 1600) / 300) : 1;
    if (a <= 0) return;
    ctx.globalAlpha = a;
    EU.window(ctx, G.kit.window || null, x, y, w, h, { entries: G.ent, unit: u });
    EU.text(ctx, font, b.text, x + 8 * u, y + 5 * u + u, { color: EU.color(G.kit.window && G.kit.window.light, G.ent, '#e8e8f0'), shadow: '#000000', scale: u });
    ctx.globalAlpha = 1;
  }
  function titleBg() { var t = G.kit.title, own = t && t.bg ? artRec(t.bg) : null; return own || bySubject('bgd_', 'role', 'biome:grassland') || artList('bgd_')[0] || null; }
  function drawTitle(ctx, t) {
    try { EU.title(ctx, G.kit.title || null, { entries: G.ent, w: G.W, h: G.H, unit: G.u, tMs: t, font: G.kit.font || null, bgd: titleBg(), text: G.title }); }
    catch (e) { ctx.fillStyle = '#080810'; ctx.fillRect(0, 0, G.W, G.H); EU.text(ctx, G.font, G.title, G.W / 2, G.H / 3, { color: '#f0d070', scale: 2 * G.u, align: 'center' }); }
  }
  function drawEnd(ctx, t, over) {
    ctx.fillStyle = over ? '#12060a' : '#05050c'; ctx.fillRect(0, 0, G.W, G.H);
    var u = G.u, font = G.font, cx = G.W / 2, a = Math.min(1, P.endT / 1200);
    ctx.globalAlpha = a;
    if (over) EU.text(ctx, font, 'GAME OVER', cx, Math.round(G.H * 0.18), { color: '#e86a5a', shadow: '#000', scale: 2 * u, align: 'center' });
    else {
      var info = P.endInfo || { name: 'The End', lines: [], time: '' }, y = Math.round(G.H * 0.08);
      EU.text(ctx, font, 'THE END', cx, y, { color: '#f0d070', shadow: '#000', scale: 2 * u, align: 'center' });
      y += font.line * u * 2 + 6 * u;
      EU.text(ctx, font, info.name, cx, y, { color: '#e8e8f0', shadow: '#000', scale: u, align: 'center' });
      y += font.line * u + 4 * u;
      info.lines.forEach(function (ln) { EU.wrap(font, ln, G.W - 24 * u, u).forEach(function (l2) { EU.text(ctx, font, l2, cx, y, { color: '#b8b8c8', scale: u, align: 'center' }); y += font.line * u; }); });
      EU.text(ctx, font, 'Play time ' + info.time, cx, y + 4 * u, { color: '#8888a0', scale: u, align: 'center' });
    }
    ctx.globalAlpha = 1;
  }
  // Cards: full screen text over black or a backdrop. A card with a hold runs by itself; one without waits for a key.
  function cardKey() {
    var c = FX.card;
    if (!c || c.out) return;
    if (c.t < c.inMs) { c.t = c.inMs; return; }
    c.out = true; c.outT = 0;
  }
  function stepCard(dt) {
    var c = FX.card;
    if (!c) return;
    if (c.out) { c.outT += dt; if (c.outT >= c.outMs) { FX.card = null; nextEffect(); } return; }
    c.t += dt;
    if (c.hold > 0 && c.t >= c.inMs + c.hold) { c.out = true; c.outT = 0; }
  }
  function drawCard(ctx, t) {
    var c = FX.card;
    if (!c) return;
    var e = c.e, u = G.u, font = G.font, a = c.out ? 1 - Math.min(1, c.outT / c.outMs) : Math.min(1, c.t / c.inMs);
    var bg = e.bgd ? artRec(e.bgd) : null;
    ctx.globalAlpha = c.out ? a : 1;
    if (bg) { try { ER.bg.draw(ctx, bg, t, G.W, G.H, { entries: G.ent }); ctx.fillStyle = 'rgba(0,0,0,0.35)'; ctx.fillRect(0, 0, G.W, G.H); } catch (er) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, G.W, G.H); } }
    else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, G.W, G.H); }
    ctx.globalAlpha = a;
    var style = e.style || 'narration', k = (style === 'title' ? 3 : style === 'chapter' || style === 'end' ? 2 : 1) * u;
    var color = style === 'title' ? '#f0d070' : style === 'end' ? '#f0d070' : '#e8e8f0';
    var lines = [];
    String(e.text || '').split('\n').forEach(function (ln) { EU.wrap(font, ln, G.W - 24 * u, k).forEach(function (w2) { lines.push(w2); }); });
    var lh = font.line * k + (style === 'narration' ? 2 * u : 0), sub = e.sub ? EU.wrap(font, String(e.sub), G.W - 24 * u, u) : [], subLh = font.line * u + u;
    var total = lines.length * lh + (sub.length ? 6 * u + sub.length * subLh : 0), y = Math.round((G.H - total) / 2);
    lines.forEach(function (ln, i) { EU.text(ctx, font, ln, G.W / 2, y + i * lh, { color: color, shadow: '#201008', scale: k, align: 'center' }); });
    y += lines.length * lh + 6 * u;
    sub.forEach(function (ln, i) { EU.text(ctx, font, ln, G.W / 2, y + i * subLh, { color: '#c0c0d0', shadow: '#000000', scale: u, align: 'center' }); });
    if (!c.hold && !c.out && c.t >= c.inMs && Math.floor(t / 450) % 2 === 0) EU.text(ctx, font, '...', G.W / 2, G.H - (font.line + 4) * u, { color: '#8888a0', scale: u, align: 'center' });
    ctx.globalAlpha = 1;
  }
  function draw(t) {
    var ctx = UI.ctx;
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (FX.shake) { var sk = FX.shake.power * G.u, fall = 1 - FX.shake.t / FX.shake.ms; ctx.translate(Math.round(Math.sin(FX.shake.t * 0.09) * sk * fall), Math.round(Math.cos(FX.shake.t * 0.13) * sk * fall)); }
    ctx.imageSmoothingEnabled = false;
    if (P.mode === 'boot') { ctx.fillStyle = '#05050a'; ctx.fillRect(0, 0, G.W, G.H); return; }
    if (P.mode === 'title') drawTitle(ctx, t);
    else if (P.mode === 'battle' && BT) { try { BT.P.draw(); } catch (e) { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, G.W, G.H); } }
    else if (P.mode === 'ending') drawEnd(ctx, t, false);
    else if (P.mode === 'gameover') drawEnd(ctx, t, true);
    else { drawField(ctx, t); drawBanner(ctx); }
    if (FX.fade > 0) { ctx.globalAlpha = clamp(FX.fade, 0, 1); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, G.W, G.H); ctx.globalAlpha = 1; }
    if (FX.card) drawCard(ctx, t);
    if (FX.flash) { var p = FX.flash.t / FX.flash.ms; ctx.globalAlpha = Math.max(0, 0.7 * (1 - p)); ctx.fillStyle = FX.flash.color === 'red' ? '#e03030' : FX.flash.color === 'gold' ? '#f0d070' : '#ffffff'; ctx.fillRect(0, 0, G.W, G.H); ctx.globalAlpha = 1; }
    if (P.mode === 'event' || (BT && BT.hold) || (UI.overlay && UI.overlay.keepText)) drawWindowText(ctx, t);
  }

  // ---------------------------------------------------------------- the loop
  var LOOP = { last: 0, t: 0, paused: false, raf: null };
  function update(dt) {
    LOOP.t += dt;
    if (P.mode === 'title') P.titleT = (P.titleT || 0) + dt;
    if (P.mode === 'ending' || P.mode === 'gameover') P.endT = (P.endT || 0) + dt;
    if (P.shell && (P.mode === 'field' || P.mode === 'event' || P.mode === 'battle' || P.mode === 'menu')) P.shell.playMs += dt;
    if (toastT > 0) { toastT -= dt; if (toastT <= 0 && UI.toast) { if (toastQ.length) showToast(toastQ.shift(), toastQ.length ? 1500 : 2200); else UI.toast.classList.remove('is-on'); } }
    if (FX.banner) { FX.banner.t += dt; if (FX.banner.t > 2000) FX.banner = null; }
    if (FX.flash) { FX.flash.t += dt; if (FX.flash.t >= FX.flash.ms) FX.flash = null; }
    if (FX.fadeMs > 0) {
      FX.fadeT += dt;
      var p = Math.min(1, FX.fadeT / FX.fadeMs);
      FX.fade = FX.fadeFrom + (FX.fadeTo - FX.fadeFrom) * p;
      if (p >= 1) { FX.fadeMs = 0; FX.fade = FX.fadeTo; var a = FX.after; FX.after = null; if (a) a(); }
    } else if (FX.wait > 0) {
      FX.wait -= dt;
      if (FX.wait <= 0) { FX.wait = 0; var a2 = FX.after; FX.after = null; if (a2) a2(); }
    }
    if (FX.card) stepCard(dt);
    if (FX.shake) { FX.shake.t += dt; if (FX.shake.t >= FX.shake.ms) FX.shake = null; }
    if (FX.move) stepMoveActor(dt);
    if (CAMFX) stepCam(dt);
    if (TXT.cur && TXT.cur.open < 1) TXT.cur.open = Math.min(1, TXT.cur.open + dt / 140);
    if (TXT.cur && TXT.cur.open >= 1 && TXT.cur.shown < pageChars(TXT.cur)) { TXT.cur.t += dt; TXT.cur.shown = Math.min(pageChars(TXT.cur), TXT.cur.t * (TEXT_CPS[SET.text] || 56) / 1000); }
    if (P.mode === 'battle' && BT) battleStep(dt);
    if (P.mode === 'field' && P.walker && !UI.overlay) {
      // The autopilot feeds one direction per step and lets go while the walker moves, so an arrival never takes a
      // second step with a stale direction. A bump (nothing moved, no transfer) ends it; any event ends it too.
      var ap = P.autopilot;
      if (ap && !P.walker.moving) {
        if (!ap.dirs.length) { if (ap.face) P.walker.dir = ap.face; P.autopilot = null; ap = null; }
        else {
          var tk = ap.dirs.shift();
          if (tk.charAt(0) === 'A') { P.walker.dir = tk.slice(2); interact(); ap.dir = null; }
          else ap.dir = tk;
        }
      }
      var wk = P.walker;
      wk.step(dt, held());
      if (ap && ap.dir) { var moved = wk.moving || P.walker !== wk; ap.dir = null; if (!moved && P.autopilot === ap) P.autopilot = null; }
    }
  }
  function frame(ts) {
    LOOP.raf = null;
    if (!LOOP.paused) {
      var dt = LOOP.last ? Math.max(0, Math.min(100, ts - LOOP.last)) : 16;
      LOOP.last = ts;
      pollPad(dt);
      update(dt);
      draw(LOOP.t);
    }
    schedule();
  }
  function schedule() { if (!LOOP.raf) LOOP.raf = (window.requestAnimationFrame || function (f) { return setTimeout(function () { f(now()); }, 16); })(frame); }

  // ---------------------------------------------------------------- the route planner (tests and the autopilot)
  // Breadth first over (map, cell) with the very rules the walker uses: passable cells, transfers through exits and site
  // entrances, gates and sea by what the party holds now. Returns the list of directions to press, or null.
  function plan(target, o) {
    o = o || {};
    var held0 = heldKeys(), v0 = vehOf(), cm0 = curMap(), onOw = cm0 && cm0.kind === 'overworld';
    var start = { map: P.shell.map, x: P.shell.x, y: P.shell.y, mode: onOw && v0.on === 'ship' ? 's' : onOw && v0.on === 'airship' ? 'a' : 'f' };
    // Where the party's vehicles are parked now, or will be put when it next reaches the overworld.
    var origin = onOw ? [P.shell.x, P.shell.y] : (function () { var se = siteEnterOf(P.shell.map); return se && Array.isArray(se.entrance) ? se.entrance.slice() : (WD.owRec.start || [0, 0]).slice(); })();
    var home = { ship: null, airship: null };
    ['ship', 'airship'].forEach(function (k) {
      if (!held0['vehicle:' + k]) return;
      if (start.mode === (k === 'ship' ? 's' : 'a')) return;
      home[k] = v0[k] ? { x: v0[k].x, y: v0[k].y } : placeVehicle(k, origin);
    });
    start.sh = !!home.ship; start.ah = !!home.airship;
    var seen = {}, queue = [start], goal = null, guard = 0;
    function kOf(n) { return n.map + '@' + n.x + ',' + n.y + '|' + n.mode + (n.sh ? 1 : 0) + (n.ah ? 1 : 0); }
    seen[kOf(start)] = { prev: null, dir: null };
    function isGoal(n) {
      if (n.map !== target.map) return false;
      if (o.adjacent) {
        var ddx = Math.abs(n.x - target.x), ddy = Math.abs(n.y - target.y);
        if (ddx + ddy === 1) return true;
        // Across a counter, a table or an altar: the same one cell reach a person has when pressing A.
        if (ddx + ddy === 2 && (ddx === 0 || ddy === 0)) { var cm = mapData(n.map); if (cm && cm.kind !== 'overworld') { var mx = (n.x + target.x) / 2, my = (n.y + target.y) / 2; return !passable(cm, mx, my, held0); } }
        return false;
      }
      return n.x === target.x && n.y === target.y;
    }
    if (isGoal(start)) return { dirs: [], face: o.adjacent ? faceTo(start, target) : null };
    function push(n, from, tok) {
      var key = kOf(n);
      if (seen[key]) return false;
      seen[key] = { prev: from, dir: tok };
      if (isGoal(n)) { goal = n; return true; }
      queue.push(n);
      return false;
    }
    var qi = 0;
    while (qi < queue.length && !goal && guard++ < 3000000) {
      var n = queue[qi++], m = mapData(n.map);
      if (!m) continue;
      var ow = m.kind === 'overworld';
      var ctx = ow ? { mode: n.mode === 's' ? 'ship' : n.mode === 'a' ? 'airship' : null, shipHere: function (x, y) { return n.sh && home.ship && home.ship.x === x && home.ship.y === y; } } : null;
      if (ow && n.mode === 'f' && n.ah && home.airship && home.airship.x === n.x && home.airship.y === n.y) { if (push({ map: n.map, x: n.x, y: n.y, mode: 'a', sh: n.sh, ah: false }, n, 'A:down')) break; }
      if (ow && n.mode === 'a') {
        var hi = n.y * m.w + n.x;
        if (footOk(m.ow, hi, held0) && m.ow.gateAt[hi] < 0 && !WD.siteAt[hi]) { if (push({ map: n.map, x: n.x, y: n.y, mode: 'f', sh: n.sh, ah: false }, n, 'A:down')) break; }
      }
      for (var d in DIRS) {
        var nx = n.x + DIRS[d][0], ny = n.y + DIRS[d][1], nxt = null, tr = transferFor(m, nx, ny, held0, true, ow ? (n.mode === 'f' ? null : n.mode) : undefined);
        if (tr && !tr.refused) nxt = { map: tr.map, x: tr.at[0], y: tr.at[1], mode: 'f', sh: n.sh, ah: n.ah };
        else if (!tr && passable(m, nx, ny, held0, ctx) && !(o.avoidSteps && stepMoveAt(m.id, nx, ny) && !(target.map === m.id && nx === target.x && ny === target.y))) {
          nxt = { map: n.map, x: nx, y: ny, mode: n.mode, sh: n.sh, ah: n.ah };
          if (ow && n.mode === 'f') {
            if (n.sh && home.ship && home.ship.x === nx && home.ship.y === ny) { nxt.mode = 's'; nxt.sh = false; }
            else if (n.ah && home.airship && home.airship.x === nx && home.airship.y === ny) { nxt.mode = 'a'; nxt.ah = false; }
          }
        } else if (ow && n.mode === 's' && nx >= 0 && ny >= 0 && nx < m.w && ny < m.h && footOk(m.ow, ny * m.w + nx, held0) && !(n.sh && home.ship && home.ship.x === nx && home.ship.y === ny)) {
          // Step ashore: face the land and press A.
          if (push({ map: n.map, x: nx, y: ny, mode: 'f', sh: n.sh, ah: n.ah }, n, 'A:' + d)) break;
          continue;
        }
        if (!nxt) continue;
        if (push(nxt, n, d)) break;
      }
    }
    if (!goal) return null;
    var dirs = [], cur = goal;
    while (true) { var sn = seen[kOf(cur)]; if (!sn || !sn.prev) break; dirs.unshift(sn.dir); cur = sn.prev; }
    return { dirs: dirs, face: o.adjacent ? faceTo(goal, target) : null };
  }
  function faceTo(a, b) { return b.x > a.x ? 'right' : b.x < a.x ? 'left' : b.y > a.y ? 'down' : 'up'; }

  // ---------------------------------------------------------------- test play (Saga Studio, Phase 5)
  // Saga Studio sends {type: 'saga:play', bundle, test: spec}. spec.kind is new, chapter, map, or battle. For the last three
  // the Studio has already replayed the golden path through ENGINE_STORY.host.play to the chapter asked for, and spec.story
  // is that state as ENGINE_STORY.save.toSave wrote it, so the player starts from a state the walk proved. Where to stand:
  // spec.map and spec.at when given (the last changeMap the replay saw, or the map asked for), else the chapter's start town.
  function siteEnterOf(mapId) { var l = (WD.owRec && WD.owRec.sites) || []; for (var i = 0; i < l.length; i++) if (l[i].enter && l[i].enter.map === mapId) return l[i]; return null; }
  function firstFree(m) {
    var held = heldKeys(), cx = Math.floor(m.w / 2), cy = Math.floor(m.h / 2), best = null, bd = 1e9;
    for (var y = 0; y < m.h; y++) for (var x = 0; x < m.w; x++) { var d = Math.abs(x - cx) + Math.abs(y - cy); if (d < bd && passable(m, x, y, held)) { bd = d; best = [x, y]; } }
    return best;
  }
  // A standable cell on a map: the site's own entrance, else where another map's exit lands, else the free cell nearest the middle.
  function entryFor(mapId) {
    var r = worldRec(mapId);
    if (!r) return null;
    if (r.kind === 'overworld') return null;
    var s = siteEnterOf(mapId);
    if (s) return { map: mapId, at: s.enter.at.slice(), dir: 'up' };
    var ms = worldList('map_');
    for (var i = 0; i < ms.length; i++) {
      var ex = Array.isArray(ms[i].exits) ? ms[i].exits : [];
      for (var j = 0; j < ex.length; j++) if (ex[j] && ex[j].to && ex[j].to.map === mapId && Array.isArray(ex[j].to.at)) return { map: mapId, at: ex[j].to.at.slice(), dir: 'down' };
    }
    var m = mapData(mapId), at = m ? firstFree(m) : null;
    return at ? { map: mapId, at: at, dir: 'down' } : null;
  }
  function chapterSite(chId) {
    var l = (WD.owRec && WD.owRec.sites) || [], mine = l.filter(function (s) { return s.chapter === chId; });
    return mine.filter(function (s) { return s.role === 'start'; })[0] || mine.filter(function (s) { return s.kind === 'twn'; })[0] || mine[0] || null;
  }
  function chapterOpening(chId) {
    var s = chapterSite(chId);
    if (s && s.enter && mapData(s.enter.map)) return { map: s.enter.map, at: s.enter.at.slice(), dir: 'up' };
    if (s && Array.isArray(s.front)) return { map: WD.owRec.id, at: s.front.slice(), dir: 'down' };
    return { map: WD.owRec.id, at: (WD.owRec.start || [0, 0]).slice(), dir: 'down' };
  }
  function placeFor(t) {
    var r = t.map ? worldRec(t.map) : null;
    if (r && r.kind === 'overworld') {
      if (Array.isArray(t.at)) return { map: r.id, at: t.at.slice(), dir: 'down' };
      var s = chapterSite(t.chapter);
      return { map: r.id, at: s && Array.isArray(s.front) ? s.front.slice() : (WD.owRec.start || [0, 0]).slice(), dir: 'down' };
    }
    if (r && Array.isArray(t.at) && mapData(r.id)) return { map: r.id, at: t.at.slice(), dir: t.dir && DIRS[t.dir] ? t.dir : 'down' };
    if (r) { var e = entryFor(r.id); if (e && mapData(e.map)) return e; }
    return chapterOpening(t.chapter);
  }
  // Returns null when the test started, else the reason it could not.
  // A scene's commands as the effects the engine would send, with any scene it runs unfolded in place.
  function sceneEffects(id, depth) {
    var ev = storyRec(id), pg = ev && Array.isArray(ev.pages) ? ev.pages[0] : null, out = [];
    (pg && Array.isArray(pg.cmds) ? pg.cmds : []).forEach(function (c) {
      if (!isObj(c)) return;
      // The lines for who is there, as the story engine plays them.
      var here = function (w) { return [].concat(w).some(function (x) { return (P.st && P.st.party || []).indexOf(x) >= 0; }); };
      if (c.ifIn !== undefined && !here(c.ifIn) || c.ifOut !== undefined && here(c.ifOut)) return;
      if (c.op === 'callEvent') { if (depth < 8) out = out.concat(sceneEffects(c.evt, depth + 1)); return; }
      var e = copy(c); if (c.op === 'vehicle') e.vehicle = c.kind; e.kind = c.op; delete e.op; out.push(e);
    });
    return out;
  }
  function testStart(t) {
    G.test = t;
    if (t.kind === 'new') { title(); return null; }
    if (!isObj(t.story)) return 'The Studio sent no story state for this test.';
    var st;
    try { st = ES.save.fromSave(t.story, G.game.idx); } catch (e) { return 'The test state could not be read: ' + e.message; }
    seedParty(st);
    var sh = freshShell(), at = placeFor(t);
    if (!at || !mapData(at.map) && at.map !== WD.owRec.id) return 'There is no place to stand for this test.';
    sh.map = at.map; sh.x = at.at[0]; sh.y = at.at[1]; sh.dir = at.dir || 'down';
    P.st = st; P.shell = sh; P.actors = {}; P.statusMemo = null; P.storyMusic = null; P.enterPending = null; P.played = []; P.faults = []; P.lastAuto = null; BT = null; IX = null;
    // Everyone starts level with the chapter, the ones who are gone too, so they come back as they would have left.
    var cast = castAt(st.chapter);
    if (cast.party.length) st.party = cast.party.concat((st.party || []).filter(function (c) { return cast.party.indexOf(c) < 0 && cast.gone.indexOf(c) < 0; }));
    seedExp(P.st.chapter);
    cast.gone.forEach(function (c) { P.shell.exp[c] = expAt(targetLevelOf(st.chapter)); var sp = startParty() || [], w = st.party.slice(), i = sp.indexOf(c); w.splice(i < 0 ? w.length : Math.min(i, w.length), 0, c); carryOff(c, w); });
    makeWalker();
    closeOverlay();
    TXT.cur = null; FX.fade = 1; FX.fadeFrom = 1; FX.fadeTo = 0; FX.fadeMs = 500; FX.fadeT = 0; FX.after = null;
    P.mode = 'field';
    banner(t.label || placeName(curMap()));
    if (t.kind === 'battle') {
      if (!rulesRec(t.trp)) return 'Troop ' + t.trp + ' is not in this game.';
      startBattle({ trp: t.trp, canEscape: true, canLose: true, source: 'test', zone: null, done: function (out) {
        P.mode = 'field';
        toast('Test battle: ' + (out === 'win' ? 'won' : out === 'flee' ? 'fled' : 'lost') + '.');
        tell({ type: 'saga:battle', trp: t.trp, outcome: OUTCOMES[out] || out });
      } });
      return null;
    }
    playMusic(locationMusic(), true);
    if (t.kind === 'scene') {
      var fx = sceneEffects(t.scene, 0);
      if (!fx.length) return 'That scene has nothing to play yet.';
      begin({ kind: 'scene', local: fx, done: function () { toast('The scene is over. Close, or press Restart to watch it again.'); } });
      return null;
    }
    P.enterPending = sh.map;
    afterQuiet();
    return null;
  }
  function tell(msg) { if (window.parent && window.parent !== window) try { window.parent.postMessage(msg, '*'); } catch (x) { /* ok */ } }

  // ---------------------------------------------------------------- boot
  var READY = { resolve: null }, ready = new Promise(function (r) { READY.resolve = r; });
  var STARTS = 0;
  function start(b, opts) {
    opts = opts || {};
    var why = unplayable(b);
    if (why) { veil('<strong>This game cannot start</strong><span>' + esc(why) + '</span>'); tell({ type: 'saga:error', message: why }); return false; }
    var title0 = (b.charter.sections && b.charter.sections.premise && b.charter.sections.premise.title) || 'Saga';
    veil('<strong>' + esc(title0) + '</strong><div class="sg-load" role="progressbar" aria-label="Loading" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div><span class="sg-load-line">Reading the game&hellip;</span>');
    var bar = UI.veil.querySelector('.sg-load'), line = UI.veil.querySelector('.sg-load-line'), terr = null, LOADKEY = 'sagaplayer:load-ms';
    // How far along the loading is. Raising the world is one long piece of work that lets nothing else draw, so the bar glides
    // through it on the time it took last time on this device; a CSS transition keeps moving while the work runs.
    function at(pct, words, ms) {
      bar.setAttribute('aria-valuenow', String(pct)); bar.firstChild.style.transitionDuration = Math.max(80, ms || 80) + 'ms'; bar.firstChild.style.transform = 'scaleX(' + pct / 100 + ')';
      if (words) line.textContent = words;
    }
    var STEPS = [
      function () { readBundle(b); applyWindowColors(); setupCanvas(); at(85, 'Raising the world from its seed...', Math.min(20000, Number(load(LOADKEY)) || 1500)); },
      function () { buildWorld(); store(LOADKEY, String(WD.ms)); at(95, 'Gathering the party...'); },
      function () { P.shell = freshShell(); P.st = freshStory(); makeWalker(); at(100); },
      function () {
        unveil();
        G.test = null;
        if (isObj(opts.test)) { terr = testStart(opts.test); if (terr) { toast(terr); title(); } }
        else if (opts.save) { var e = restore(opts.save); if (e) { toast(e); title(); } }
        else title();
        if (G.warnings.length && window.console) G.warnings.forEach(function (w) { console.warn('[saga] ' + w); });
        READY.resolve(api);
        tell({ type: 'saga:started', title: G.title, test: isObj(opts.test) ? opts.test.kind : null, error: terr, state: api.debug.state() });
      }
    ], mine = ++STARTS;
    (function next(i) {
      setTimeout(function () {
        if (mine !== STARTS) return;  // a newer start took over
        try { STEPS[i](); } catch (err) {
          veil('<strong>This game could not start</strong><span>' + esc(err && err.message || String(err)) + '</span>');
          tell({ type: 'saga:error', message: err && err.message || String(err) });
          if (window.console) console.error(err);
          return;
        }
        if (i + 1 < STEPS.length) next(i + 1);
      }, 30);
    })(0);
    return true;
  }
  function chooser(msg) {
    var v = veil('<strong>Saga player</strong><span>' + esc(msg || 'Open a game bundle (a Final export from Saga Studio) to play.') + '</span>');
    v.dataset.passive = '1';
    var b = el('button', 'sg-back', 'Open a game bundle'); b.type = 'button';
    b.addEventListener('click', function () {
      UI.file.accept = '.json,application/json';
      UI.file.value = '';
      UI.file.onchange = function () { var f = UI.file.files && UI.file.files[0]; if (!f) return; var rd = new FileReader(); rd.onload = function () { var j = null; try { j = JSON.parse(String(rd.result)); } catch (e) { j = null; } if (!j) { chooser('That file is not JSON.'); return; } start(j); }; rd.readAsText(f); };
      UI.file.click();
    });
    v.appendChild(b);
  }
  function boot() {
    loadSettings();
    buildDom(document.body);
    bindStage(); bindPad();
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('resize', layout);
    window.addEventListener('pointerdown', function () { audioUnlock(); }, { capture: true });
    window.addEventListener('blur', function () { stopWalking(); });
    window.addEventListener('message', function (e) {
      var d = e.data;
      if (!isObj(d) || d.type !== 'saga:play' || !isObj(d.bundle)) return;
      start(d.bundle, { save: isObj(d.save) ? d.save : null, test: isObj(d.test) ? d.test : null });
    });
    schedule();
    UI.cv.width = 256; UI.cv.height = 224; UI.ctx = UI.cv.getContext('2d'); G.W = 256; G.H = 224; layout();
    var inline = document.getElementById('saga-bundle');
    if (inline && inline.textContent.trim()) {
      var b = null;
      try { b = JSON.parse(inline.textContent); } catch (e) { b = null; }
      if (b) { start(b); return; }
    }
    if (isObj(window.SAGA_BUNDLE)) { start(window.SAGA_BUNDLE); return; }
    var q = /[?&]bundle=([^&#]+)/.exec(location.search);
    if (q && typeof fetch === 'function') {
      veil('<div class="sg-spin" aria-hidden="true"></div><span>Opening the game&hellip;</span>');
      fetch(decodeURIComponent(q[1])).then(function (r) { if (!r.ok) throw new Error('The bundle answered ' + r.status + '.'); return r.json(); }).then(function (j) { start(j); }, function (e) { chooser(e.message); });
      return;
    }
    chooser();
    tell({ type: 'saga:ready' });
  }

  // ---------------------------------------------------------------- the public face (and what the tests drive)
  var api = {
    version: VERSION,
    ready: ready,
    OUTCOMES: OUTCOMES,
    start: start,
    debug: {
      pause: function (on) { LOOP.paused = on !== false; },
      tick: function (ms, step) { step = step || 16; var n = Math.ceil((ms || 16) / step); for (var i = 0; i < n; i++) update(step); draw(LOOP.t); return api.debug.state(); },
      press: function (b) { press(b); },
      hold: function (d) { IN.keyHeld = d || null; },
      state: function () {
        var o = UI.overlay;
        return { mode: P.mode, map: P.shell && P.shell.map, x: P.shell && P.shell.x, y: P.shell && P.shell.y, dir: P.walker && P.walker.dir, moving: !!(P.walker && P.walker.moving), autopilot: !!P.autopilot,
          chapter: P.st && P.st.chapter, ending: P.st && P.st.ending, hash: P.st && !P.st.run ? H.hash(P.st, G.game) : null, overlay: o ? o.kind : null,
          text: TXT.cur ? { name: TXT.cur.name, lines: TXT.cur.pages[TXT.cur.page] } : null,
          card: FX.card ? { text: String(FX.card.e.text || ''), style: FX.card.e.style || 'narration' } : null,
          choices: o && o.kind === 'choice' ? Array.prototype.map.call(o.node.querySelectorAll('.sg-item span'), function (s) { return s.textContent; }) : null,
          battle: BT ? { trp: BT.o.trp, auto: BT.auto, ended: BT.ended, awaiting: !!awaiting() } : null, faults: P.faults.length, steps: P.shell && P.shell.steps, warnings: G.warnings.slice() };
      },
      story: function () { return copy(P.st); },
      patchStory: function (fn) { fn(P.st); return copy(P.st); },
      scene: function (cmds) { begin({ kind: 'test', local: (cmds || []).map(function (c) { var e = copy(c); if (c.op === 'vehicle') e.vehicle = c.kind; e.kind = c.op; delete e.op; return e; }) }); },
      stage: function () { return { actors: copy(STAGE), cam: CAMFX ? { cur: CAMFX.cur.slice(), follow: !!CAMFX.follow } : null, veh: copy(vehOf()), at: P.walker ? [P.walker.x, P.walker.y] : null }; },
      shell: function () { return copy(P.shell); },
      music: function () { return AU.role || (AU.want && (AU.want.role || AU.want.track)) || null; },
      giveKey: function (k) { P.shell.keys[k] = 1; return true; },
      moves: function () { return movesNow(); },
      faults: function () { return copy(P.faults); },
      played: function () { return copy(P.played); },
      record: function (id) { return copy(rulesRec(id) || worldRec(id) || storyRec(id) || artRec(id)); },
      plan: function (map, x, y, o) { return plan({ map: map, x: x, y: y }, o); },
      travel: function (map, x, y, o) {
        o = o || {};
        var p = plan({ map: map, x: x, y: y }, o);
        if (!p) return null;
        P.autopilot = { dirs: p.dirs.slice(), face: p.face, dir: null };
        return p.dirs.length;
      },
      choose: function (text) {
        var o = UI.overlay;
        if (!o || o.kind !== 'choice') return false;
        var bs = Array.prototype.slice.call(o.node.querySelectorAll('.sg-item'));
        var hit = bs.filter(function (b) { return b.querySelector('span').textContent === text; })[0];
        if (!hit) return false;
        hit.click(); return true;
      },
      fight: function (trp) { if (P.mode !== 'field' || !rulesRec(trp)) return false; startBattle({ trp: trp, canEscape: true, canLose: false, source: 'encounter', zone: null, done: function () {} }); return true; },
      autoBattle: function (on) { P.botAuto = on !== false; if (BT) BT.auto = P.botAuto; },
      encounters: function (on) { P.botNoEncounters = on === false; },
      saveTo: function (slot) { return saveTo(slot); },
      readSlot: readSlot,
      restore: function (s) { return restore(s); },
      snapshot: function () { return snapshot(); },
      vehicle: function () { return JSON.parse(JSON.stringify(vehOf())); },
      placeShip: function (x, y) { return placeVehicle('ship', [x, y]); },
      can: function (x, y) { var m = WD.maps[WD.owRec.id] || mapData(WD.owRec.id), i = y * m.w + x; return { foot: footOk(m.ow, i, heldKeys()), site: !!WD.siteAt[i], tr: transferFor(m, x, y, heldKeys(), true, null) }; },
      ow: function () { var m = WD.maps[WD.owRec.id] || mapData(WD.owRec.id); return { w: m.w, h: m.h, sea: m.ow.sea, gateAt: m.ow.gateAt, st: m.ow.st, ground: m.ow.ground, deco: m.deco, gates: m.ow.gates }; },
      newGame: function () { newGame(); },
      title: function () { title(); },
      party: function () { return partyMembers(); },
      partyStats: function () { return partyStats(); },
      openMenu: function () { openMenu(); },
      overlayText: function () { return UI.overlay ? UI.overlay.node.textContent : ''; },
      clickItem: function (label) { if (!UI.overlay) return false; var b = Array.prototype.filter.call(UI.overlay.node.querySelectorAll('button'), function (x) { return x.textContent.indexOf(label) === 0; })[0]; if (!b || b.disabled) return false; b.click(); return true; },
      world: function () { return { ms: WD.ms, maps: keys(WD.maps).length, overworld: WD.owRec && WD.owRec.id, start: WD.owRec && WD.owRec.start, warnings: G.warnings.slice() }; },
      grid: function (id, x0, y0, x1, y1) {
        var m = mapData(id); if (!m || m.kind === 'overworld') return null;
        var rows = [], held = heldKeys(), ex = {}, i, j;
        (m.exits || []).forEach(function (e) { if (Array.isArray(e.at)) ex[e.at[0] + ',' + e.at[1]] = 1; });
        for (j = Math.max(0, y0 | 0); j <= Math.min(m.h - 1, y1 === undefined ? m.h - 1 : y1); j++) {
          var r = '';
          for (i = Math.max(0, x0 | 0); i <= Math.min(m.w - 1, x1 === undefined ? m.w - 1 : x1); i++) r += ex[i + ',' + j] ? 'E' : npcAt(m, i, j) ? 'n' : passable(m, i, j, held) ? '.' : '#';
          rows.push(r);
        }
        return rows;
      },
      mapInfo: function (id) { var m = mapData(id); return m ? { id: m.id, kind: m.kind, w: m.w, h: m.h, exits: copy(m.exits), features: copy(m.features) } : null; },
      held: function () { return heldKeys(); },
      test: function () { return G.test ? { kind: G.test.kind, chapter: G.test.chapter || null, map: G.test.map || null, trp: G.test.trp || null } : null; },
      saveKey: function (slot) { return saveKey(slot); },
      sizes: function () { var r = UI.stage.getBoundingClientRect(); return { stage: [r.width, r.height], pad: UI.root.classList.contains('has-pad'), scale: UI.scale }; }
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
  return api;
})();
