// === STUDIO:GUIDE BEGIN ===
// Saga Studio, Game Guide: writes a player's guide for the finished game, in the shape of the strategy guides found online
// for role playing games, from the project in memory and nothing else.
//
//   Studio.guide.build(bundle)  ->  { title, slug, md, html, sections }
//   Studio.guide.addButtons(el) ->  puts "Game Guide (HTML)" and "Game Guide (Markdown)" in a panel
//
// What it reads: the Charter (premise, setting, villain, party, chapters, glossary), the Codex (characters, enemies, troops,
// items, equipment, abilities, Seeds, limits, status effects, shops, rumors, side quest seeds), the World (regions, towns,
// dungeons, caves, vehicles) and the Story (main and side quests, endings). A part the project does not have yet is left out
// instead of invented, so the guide can be written at any stage and grows as the project does.
// The guide spoils the story. The first page says so. It is one self contained page (light and dark, printable) and a
// Markdown copy of the same text. Plain ES5; pure functions on the bundle, so a test can run it without a browser.
(function () {
  'use strict';
  var G = {};
  var S = (window.Studio = window.Studio || {});
  S.guide = G;
  G.VERSION = '1.0.0';

  // ---------------------------------------------------------------- reading the bundle
  function isObj(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
  function list(o) { return isObj(o) ? Object.keys(o).sort().map(function (k) { return o[k]; }) : []; }
  function get(o, k) { return isObj(o) ? o[k] : undefined; }
  function str(v) { return v == null ? '' : String(v); }
  function cap(s) { s = str(s); return s.charAt(0).toUpperCase() + s.slice(1); }
  function num(v, d) { v = Number(v); return isFinite(v) ? v : d; }
  function ucAll(s) { return str(s).toUpperCase(); }
  // The guide's own copy uses no dashes as punctuation. Names a creator typed are left as they are.
  function plain(s) { return str(s).replace(/\s*[\u2013\u2014]\s*/g, ', '); }

  function model(b) {
    var R = isObj(b.rules) ? b.rules : {}, W = isObj(b.world) ? b.world : {}, T = isObj(b.story) ? b.story : {};
    var C = isObj(b.charter) ? b.charter : {}, sec = isObj(C.sections) ? C.sections : {};
    var m = { b: b, R: R, W: W, T: T, C: C, sec: sec, WR: isObj(W.records) ? W.records : {}, TR: isObj(T.records) ? T.records : {} };
    m.chapters = Array.isArray(sec.chapters) ? sec.chapters.filter(isObj) : [];
    m.chIdx = {}; m.chapters.forEach(function (c, i) { m.chIdx[c.id] = i; });
    m.name = function (prefix, id) { var r = get(get(R, prefix), id) || get(get(m.WR, prefix), id) || get(get(m.TR, prefix), id); return r && r.name ? r.name : id ? String(id) : ''; };
    m.rec = function (prefix, id) { return get(get(R, prefix), id) || get(get(m.WR, prefix), id) || get(get(m.TR, prefix), id) || null; };
    m.chName = function (id) { var c = m.chapters[m.chIdx[id]]; return c ? c.name : ''; };
    return m;
  }

  var STATS = [['hp', 'HP'], ['mp', 'MP'], ['str', 'STR'], ['mag', 'MAG'], ['def', 'DEF'], ['mdef', 'MDEF'], ['spd', 'SPD'], ['luck', 'LUCK']];
  var ELEMENTS = ['earth', 'air', 'water', 'fire', 'holy', 'unholy'];
  function statLine(s) { s = s || {}; return STATS.filter(function (x) { return s[x[0]] != null && s[x[0]] !== 0; }).map(function (x) { return x[1] + ' ' + s[x[0]]; }).join(', '); }
  function affinity(m, enm) {
    var fam = m.rec('fam_', enm.family), base = fam && fam.defaultAffinity || {}, over = enm.affinity || {}, weak = [], resist = [], absorb = [], immune = [];
    ELEMENTS.forEach(function (e) {
      var a = over[e] || base[e] || 'normal';
      if (a === 'weak') weak.push(cap(e)); else if (a === 'resist') resist.push(cap(e)); else if (a === 'absorb') absorb.push(cap(e)); else if (a === 'immune' || a === 'null') immune.push(cap(e));
    });
    return { weak: weak, resist: resist, absorb: absorb, immune: immune };
  }
  function affText(a) {
    var p = [];
    if (a.weak.length) p.push('Weak to ' + a.weak.join(', '));
    if (a.resist.length) p.push('resists ' + a.resist.join(', '));
    if (a.absorb.length) p.push('absorbs ' + a.absorb.join(', '));
    if (a.immune.length) p.push('immune to ' + a.immune.join(', '));
    return p.length ? p.map(cap).join('. ') + '.' : 'No elemental weakness.';
  }
  function targetText(t) {
    t = t || {};
    var side = t.side === 'ally' ? 'ally' : t.side === 'foe' ? 'foe' : t.side === 'self' ? 'self' : str(t.side || 'any');
    if (side === 'self') return 'The caster';
    return (t.scope === 'all' ? 'All ' : 'One ') + (side === 'foe' ? (t.scope === 'all' ? 'foes' : 'foe') : (t.scope === 'all' ? 'allies' : 'ally'));
  }
  function abilityLine(a) {
    var cost = a.cost || {}, bits = [];
    if (a.element) bits.push(cap(a.element));
    bits.push(cap(a.kind || 'ability'));
    if (num(a.power, 0)) bits.push('power ' + a.power);
    if (num(cost.mp, 0)) bits.push(cost.mp + ' MP');
    if (num(cost.ap, 0)) bits.push(cost.ap + ' AP');
    bits.push(targetText(a.targeting));
    return bits.join(', ');
  }

  // ---------------------------------------------------------------- the sections, as blocks
  // A block is {t:'h2'|'h3'|'p'|'ul'|'table'|'note', ...}. Rendering to Markdown and to HTML is done once, below.
  function table(head, rows) { return { t: 'table', head: head, rows: rows }; }
  function P(x) { return { t: 'p', x: plain(x) }; }
  function H3(x) { return { t: 'h3', x: x }; }
  function UL(items) { return { t: 'ul', items: items.map(plain) }; }

  function secOverview(m) {
    var pr = m.sec.premise || {}, v = m.sec.villain || {}, bl = [];
    bl.push({ t: 'note', title: 'Spoiler warning', x: 'This guide covers the whole game: every chapter, every boss, the allies you recruit and the endings. If you are playing for the first time, read the Controls and Basics sections and keep the rest closed until you need it.' });
    if (pr.premise) bl.push(P(pr.premise));
    if (pr.setting) bl.push(H3('The world'), P(pr.setting));
    var vl = str(v.villain || v.name);
    if (vl) bl.push(H3('The enemy'), P(vl));
    var tm = m.chapters.reduce(function (n, c) { return n + num(c.targetMinutes, 0); }, 0);
    bl.push(H3('At a glance'));
    var rows = [['Chapters', String(m.chapters.length || 0)], ['Playable characters', String(list(get(m.R, 'chr_')).length)], ['Enemy types', String(list(get(m.R, 'enm_')).length)], ['Bosses', String(bosses(m).length)], ['Endings', String(list(get(m.TR, 'end_')).length)]];
    if (tm) rows.push(['Estimated first playthrough', 'About ' + Math.round(tm / 60 * 10) / 10 + ' hours']);
    bl.push(table(['Fact', 'Value'], rows));
    return { id: 'overview', title: 'Overview', blocks: bl };
  }

  function secControls(m) {
    var bl = [];
    bl.push(table(['Action', 'Keyboard', 'Game controller', 'Touch'], [
      ['Move', 'Arrow keys or W, A, S, D', 'D pad or left stick', 'The on screen pad'],
      ['Confirm, talk, open a chest', 'Enter, Space or Z', 'A (bottom button)', 'A button'],
      ['Cancel, go back', 'Escape, X or Backspace', 'B (right button)', 'B button'],
      ['Open the menu', 'M', 'Start', 'Menu button'],
      ['Quit on a Raspberry Pi', 'Close the browser window', 'Hold Select and Start together', 'Not available']
    ]));
    bl.push(H3('Settings'));
    bl.push(P('Open the menu and choose Settings to change music and sound volume, text speed, battle speed, random battles on or off, the screen shape (Classic or Widescreen) and the touch controls. Turning random battles off keeps story fights and removes the rest, which is handy when you only want to follow the story.'));
    bl.push(H3('Saving'));
    bl.push(P('The game saves by itself at key moments and when you return to the title, and the Save entry in the menu writes to a slot of your choice. Save before every boss.'));
    return { id: 'controls', title: 'Controls and Settings', blocks: bl };
  }

  function secBasics(m) {
    var bl = [], stats = list(get(m.R, 'sta_'));
    bl.push(H3('The menu'));
    bl.push(P('Status shows each character and their numbers. Party lets you swap who walks with you once you have more than the active team. Equip and Materia sets weapons, armor, accessories and the Seeds socketed in them. Items uses what you carry. Magic casts healing spells outside battle. Journal lists your quests and what to do next. World map shows where you have been. Save writes to a slot, and Return to title saves automatically before it leaves. Once you own an airship, an Airship entry appears on the overworld.'));
    bl.push(H3('Battles'));
    bl.push(P('Battles happen when you walk in the wild and in dungeons, and at fixed points in the story. Each fighter acts when their turn comes, and faster fighters act more often. Choose Attack for a basic strike, a spell or skill for something stronger, an item to heal, or Run to try to flee. Boss fights cannot be fled.'));
    bl.push(P('Fighters who are alive at the end of a battle share the experience, so a fallen friend misses it. A fighter at zero HP is knocked out until revived or the battle ends.'));
    var seeds = list(get(m.R, 'mat_'));
    if (seeds.length) {
      bl.push(H3('Seeds'));
      var mg = m.sec.magic && m.sec.magic.magicSystem;
      bl.push(P(mg || 'Magic comes from Seeds socketed into your gear. Seeds earn ability points in battle and grow stronger as they do.'));
    }
    var elems = ELEMENTS.map(function (e) { return cap(e); }).join(', ');
    bl.push(H3('Elements'));
    bl.push(P('Attacks and enemies carry an element: ' + elems + '. Earth opposes Air, Fire opposes Water, and Holy opposes Unholy. Hitting an enemy with the element it is weak to does extra damage, while a resisted element does little or nothing. Every enemy and boss entry in this guide lists what it is weak to.'));
    if (stats.length) {
      bl.push(H3('Status effects'));
      bl.push(table(['Status', 'What it does', 'How to cure it'], stats.map(function (s) {
        var cured = s.cure && Array.isArray(s.cure.curedBy) ? s.cure.curedBy.map(function (id) { return m.name('itm_', id) !== id ? m.name('itm_', id) : m.name('abl_', id); }).join(', ') : '';
        if (s.cure && s.cure.battleEnd) cured = (cured ? cured + '. ' : '') + 'Fades when the battle ends';
        return [s.name, plain(s.notes || ''), cured || 'Wears off in time'];
      })));
    }
    return { id: 'basics', title: 'Basics', blocks: bl };
  }

  function recruitMap(m) {
    var r = {};
    list(get(m.R, 'chr_')).forEach(function (c) { if (c.joinsChapter) r[c.id] = c.joinsChapter; });
    return r;
  }
  function secParty(m) {
    var chars = list(get(m.R, 'chr_')), join = recruitMap(m), bl = [], bios = {};
    ((m.sec.party && m.sec.party.members) || []).forEach(function (p) { if (p && p.name) bios[p.name] = p; });
    if (!chars.length) return null;
    bl.push(P('Two heroes start the journey. The others join as the story reaches them. A recruit waits for you in the starting town of the chapter shown, and talking to them brings them into the party.'));
    chars.sort(function (a, z) { return (join[a.id] ? m.chIdx[join[a.id]] : -1) - (join[z.id] ? m.chIdx[join[z.id]] : -1); });
    bl.push(table(['Character', 'Weapon', 'Joins', 'Starting stats'], chars.map(function (c) {
      return [c.name, cap(c.weaponClass || ''), join[c.id] ? m.chName(join[c.id]) : 'From the start', statLine(c.baseStats)];
    })));
    chars.forEach(function (c) {
      bl.push(H3(c.name));
      var bio = bios[c.name];
      if (bio && bio.past) bl.push(P(bio.past));
      var lean = c.statLeanings || {}, top = STATS.filter(function (s) { return num(lean[s[0]], 1) >= 1.3; }).map(function (s) { return s[1]; });
      var low = STATS.filter(function (s) { return num(lean[s[0]], 1) <= 0.7; }).map(function (s) { return s[1]; });
      var tips = [];
      if (top.length) tips.push('Strongest at ' + top.join(', ') + '.');
      if (low.length) tips.push('Weakest at ' + low.join(', ') + '.');
      if (c.weaponClass) tips.push('Uses ' + c.weaponClass + ' class weapons.');
      if (tips.length) bl.push(P(tips.join(' ')));
      (c.limitTree || []).forEach(function (lid) {
        var l = m.rec('lim_', lid); if (!l) return;
        var ab = l.action ? m.rec('abl_', l.action) : null;
        bl.push(P('Limit break, ' + l.name + ': ' + plain(l.notes || '') + (ab ? ' (' + abilityLine(ab) + ')' : '')));
      });
    });
    return { id: 'party', title: 'Party Members', blocks: bl };
  }

  function secItems(m) {
    var itms = list(get(m.R, 'itm_')), eq = list(get(m.R, 'eqp_')), bl = [];
    if (!itms.length && !eq.length) return null;
    ['consumable', 'key', 'material'].forEach(function (k) {
      var set = itms.filter(function (i) { return i.kind === k; });
      if (!set.length) return;
      bl.push(H3(k === 'consumable' ? 'Consumables' : k === 'key' ? 'Key items' : 'Crafting materials'));
      bl.push(table(['Item', 'Price', 'What it does'], set.map(function (i) {
        var ab = i.effect ? m.rec('abl_', i.effect) : null;
        return [i.name, i.price != null && i.kind !== 'key' ? i.price + ' gil' : 'Not sold', plain(i.notes || (ab ? abilityLine(ab) : ''))];
      })));
    });
    ['weapon', 'armor', 'accessory'].forEach(function (slot) {
      var set = eq.filter(function (e) { return e.slot === slot; }).sort(function (a, z) { return num(a.tier, 0) - num(z.tier, 0) || num(a.price, 0) - num(z.price, 0); });
      if (!set.length) return;
      bl.push(H3(slot === 'weapon' ? 'Weapons' : slot === 'armor' ? 'Armor' : 'Accessories'));
      bl.push(table(['Name', slot === 'weapon' ? 'Type' : 'Tier', 'Bonuses', 'Price', 'Notes'], set.map(function (e) {
        return [e.name, slot === 'weapon' ? cap(e.weaponClass || '') : String(e.tier != null ? e.tier : ''), statLine(e.stats), e.price != null ? e.price + ' gil' : '', plain(e.notes || '')];
      })));
    });
    return { id: 'items', title: 'Items and Equipment', blocks: bl };
  }

  function secMagic(m) {
    var seeds = list(get(m.R, 'mat_')), abl = list(get(m.R, 'abl_')), bl = [];
    if (!seeds.length && !abl.length) return null;
    if (seeds.length) {
      bl.push(P('Seeds are socketed into gear. Each one grows through levels as it earns ability points, and each level teaches a new ability or adds a stat bonus.'));
      seeds.forEach(function (s) {
        var thr = s.apThresholds || [], rows = (s.grants || []).map(function (g) {
          var a = g.abl ? m.rec('abl_', g.abl) : null, mods = statLine(g.statMods).replace(/(\w+) (-?\d+)/g, '$1 $2');
          return ['Level ' + g.level, thr[g.level - 1] != null ? String(thr[g.level - 1]) + ' AP' : '', a ? a.name + ' (' + abilityLine(a) + ')' : '', mods];
        });
        bl.push(H3(s.name + (s.element ? ', ' + cap(s.element) : '')));
        if (rows.length) bl.push(table(['Level', 'AP needed', 'Learns', 'Stat changes'], rows));
      });
    }
    var other = abl.filter(function (a) { return a.kind === 'attack' || a.kind === 'status' || a.kind === 'passive'; });
    if (other.length) {
      bl.push(H3('Other abilities'));
      bl.push(table(['Ability', 'Details'], other.map(function (a) { return [a.name, plain(a.notes || abilityLine(a))]; })));
    }
    return { id: 'magic', title: 'Seeds and Magic', blocks: bl };
  }

  function shopsSec(m) {
    var shops = list(get(m.R, 'shp_')), bl = [];
    if (!shops.length) return null;
    shops.forEach(function (s) {
      bl.push(H3(s.name));
      bl.push(table(['For sale', 'Price'], (s.inventory || []).map(function (e) {
        var r = m.rec('itm_', e.item) || m.rec('eqp_', e.item);
        var price = e.price != null ? e.price : r && r.price;
        return [r ? r.name : str(e.item), price != null ? price + ' gil' : ''];
      })));
    });
    return { id: 'shops', title: 'Shops', blocks: bl };
  }

  // Where each enemy is met: through the troops the world's encounter tables use, by chapter.
  function enemyChapters(m) {
    var map = {};
    function addTroop(tid, ch) {
      var t = m.rec('trp_', tid); if (!t || !ch) return;
      (t.members || []).forEach(function (mb) { (map[mb.enm] = map[mb.enm] || {})[ch] = 1; });
    }
    list(get(m.R, 'trp_')).forEach(function (t) { if (t.chapter) addTroop(t.id, t.chapter); });
    var Z = m.W.zones || {};
    ['field', 'interior'].forEach(function (k) {
      (Array.isArray(Z[k]) ? Z[k] : []).forEach(function (z) { (z.troops || []).forEach(function (e) { addTroop(e.troop, z.chapter); }); });
    });
    return map;
  }
  function dropsText(m, e) {
    var d = (e.drops || []).map(function (x) { var n = m.name('itm_', x.item); if (n === x.item) n = m.name('eqp_', x.item); if (n === x.item) n = m.name('mat_', x.item) !== x.item ? m.name('mat_', x.item) + ' (Seed)' : n; return n + (x.chance != null ? ' (' + Math.round(x.chance * 100) + '%)' : ''); });
    var st = (e.steal || []).map(function (x) { var n = m.name('itm_', x.item); if (n === x.item) n = m.name('eqp_', x.item); return n; });
    var out = [];
    if (d.length) out.push('Drops ' + d.join(', '));
    if (st.length) out.push('Steal ' + st.join(', '));
    return out.join('. ');
  }
  function secBestiary(m) {
    var en = list(get(m.R, 'enm_')).filter(function (e) { return !e.isBoss; }), chs = enemyChapters(m), bl = [];
    if (!en.length) return null;
    bl.push(P('Every ordinary enemy, grouped by family. Level, hit points, rewards and elemental weaknesses are listed so you can pick the right Seed before a fight.'));
    var fams = {};
    en.forEach(function (e) { (fams[e.family || 'none'] = fams[e.family || 'none'] || []).push(e); });
    Object.keys(fams).sort().forEach(function (fid) {
      var fam = m.rec('fam_', fid);
      bl.push(H3(fam ? fam.name : 'Other enemies'));
      fams[fid].sort(function (a, z) { return num(a.level, 0) - num(z.level, 0); });
      bl.push(table(['Enemy', 'Level', 'HP', 'EXP', 'Gil', 'Weakness', 'Found in', 'Items'], fams[fid].map(function (e) {
        var a = affinity(m, e), where = Object.keys(chs[e.id] || {}).sort(function (x, y) { return m.chIdx[x] - m.chIdx[y]; }).map(function (c) { var i = m.chIdx[c]; return i == null ? '' : 'Ch ' + (i + 1); }).filter(Boolean).join(', ');
        return [e.name, String(e.level != null ? e.level : ''), String(e.stats && e.stats.hp != null ? e.stats.hp : ''), String(e.exp != null ? e.exp : ''), String(e.gil != null ? e.gil : ''), a.weak.join(', ') || 'None', where || 'Special', dropsText(m, e)];
      })));
    });
    return { id: 'bestiary', title: 'Bestiary', blocks: bl };
  }

  function bosses(m) {
    var out = [];
    list(get(m.R, 'trp_')).forEach(function (t) {
      var bm = (t.members || []).filter(function (mb) { var e = m.rec('enm_', mb.enm); return e && e.isBoss; });
      if (bm.length) out.push({ troop: t, members: t.members, boss: m.rec('enm_', bm[0].enm) });
    });
    out.sort(function (a, z) { var ai = m.chIdx[a.troop.chapter], zi = m.chIdx[z.troop.chapter]; return (ai == null ? 99 : ai) - (zi == null ? 99 : zi) || String(a.troop.name).localeCompare(String(z.troop.name)); });
    return out;
  }
  function bossBlocks(m, b, withHead) {
    var e = b.boss, a = affinity(m, e), bl = [];
    if (withHead) bl.push(H3(plain(String(b.troop.name).replace(/^Boss,\s*/, '')) + (m.chName(b.troop.chapter) ? ' (' + m.chName(b.troop.chapter) + ')' : '')));
    var rows = [['Level', String(e.level != null ? e.level : '')], ['HP', String(e.stats && e.stats.hp != null ? e.stats.hp : '')], ['Attack and defense', statLine({ str: e.stats && e.stats.str, mag: e.stats && e.stats.mag, def: e.stats && e.stats.def, mdef: e.stats && e.stats.mdef, spd: e.stats && e.stats.spd })], ['Rewards', (e.exp != null ? e.exp + ' EXP, ' : '') + (e.gil != null ? e.gil + ' gil, ' : '') + (e.ap != null ? e.ap + ' AP' : '')], ['Elements', affText(a)]];
    var dr = dropsText(m, e); if (dr) rows.push(['Items', dr]);
    var party = (b.members || []).filter(function (mb) { return mb.enm !== e.id; }).map(function (mb) { return m.name('enm_', mb.enm); });
    if (party.length) rows.push(['Fights alongside', party.join(', ')]);
    bl.push(table(['Detail', 'Value'], rows));
    var tips = [];
    if (a.weak.length) tips.push('Use ' + a.weak.join(' or ') + ' magic. It does the most damage.');
    if (a.resist.length) tips.push('Skip ' + a.resist.join(' and ') + ' attacks, which are resisted.');
    if (a.absorb.length) tips.push('Never use ' + a.absorb.join(' or ') + ', which heals it.');
    if (b.troop.flags && b.troop.flags.noEscape) tips.push('You cannot run from this fight, so save first and bring healing items.');
    if (e.notes) tips.push(plain(e.notes));
    if (tips.length) bl.push(UL(tips));
    return bl;
  }
  function secBosses(m) {
    var bs = bosses(m), bl = [];
    if (!bs.length) return null;
    bl.push(P('Every boss in story order, with its numbers, what it is weak to and what to bring. You cannot flee a boss fight, so save before you step into the room.'));
    bs.forEach(function (b) { bl = bl.concat(bossBlocks(m, b, true)); });
    return { id: 'bosses', title: 'Bosses', blocks: bl };
  }

  // ---------------------------------------------------------------- the walkthrough
  var ROLE = { start: 'Start town', second: 'Second town', key: 'Key dungeon', boss: 'Boss dungeon', cave: 'Cave', castle: 'Castle' };
  function chapterSites(m, ch) {
    var out = [];
    ['twn_', 'dgn_'].forEach(function (p) { list(get(m.WR, p)).forEach(function (s) { if (s.chapter === ch.id) out.push(s); }); });
    var order = { start: 0, second: 1, key: 2, cave: 3, boss: 4, castle: 5 };
    out.sort(function (a, z) { return (order[a.role] != null ? order[a.role] : 9) - (order[z.role] != null ? order[z.role] : 9); });
    return out;
  }
  function secWalkthrough(m) {
    var bl = [];
    if (!m.chapters.length) return null;
    var join = recruitMap(m), chars = list(get(m.R, 'chr_')), qByCh = {}, sideByCh = {};
    list(get(m.TR, 'qst_')).forEach(function (q) {
      if (q.kind === 'main' && q.chapter) qByCh[q.chapter] = q;
      if (q.kind === 'side' && q.chapter) (sideByCh[q.chapter] = sideByCh[q.chapter] || []).push(q);
    });
    var bs = bosses(m);
    m.chapters.forEach(function (ch, i) {
      bl.push({ t: 'h3', x: 'Chapter ' + (i + 1) + ': ' + plain(ch.name).replace(/^Chapter \d+,?\s*/i, '') });
      var meta = [];
      if (ch.continentLabel) meta.push('Region: ' + ch.continentLabel);
      if (ch.targetMinutes) meta.push('About ' + ch.targetMinutes + ' minutes');
      if (meta.length) bl.push(P(meta.join('. ') + '.'));
      if (ch.summary) bl.push(P(ch.summary));
      var sites = chapterSites(m, ch);
      if (sites.length) {
        bl.push(table(['Place', 'What it is', 'How to use it'], sites.map(function (s) {
          var how = s.role === 'start' ? 'Rest at the inn, shop, and talk to everyone. Recruits and quest givers wait here.' :
            s.role === 'second' ? 'A second stop with its own shops, people and treasure.' :
            s.role === 'key' ? 'Search every room and open the chests. The seal you need for the boss dungeon is here.' :
            s.role === 'boss' ? 'Needs the seal from the key dungeon. The chapter boss waits at the bottom.' :
            s.role === 'cave' ? 'Optional. Treasure chests and tougher fights.' : s.role === 'castle' ? 'Explore for treasure and story.' : /^twn_/.test(s.id) ? 'Shops, an inn, townsfolk and treasure. Worth a visit before the dungeon.' : 'Explore and open every chest.';
          return [(s.role === 'start' && ch.townName ? ch.townName : s.role === 'cave' && ch.caveName ? ch.caveName : s.role === 'key' && ch.keyDungeonName ? ch.keyDungeonName : s.role === 'boss' && ch.bossDungeonName ? ch.bossDungeonName : s.name), ROLE[s.role] || (s.id && /^twn_/.test(s.id) ? 'Town' : 'Place'), how];
        })));
      }
      var q = qByCh[ch.id];
      if (q && q.stages) {
        var nm = function (role) { var f = sites.filter(function (x) { return x.role === role; })[0]; return f ? (role === 'start' && ch.townName ? ch.townName : role === 'key' && ch.keyDungeonName ? ch.keyDungeonName : role === 'boss' && ch.bossDungeonName ? ch.bossDungeonName : f.name) : ''; };
        var bname = bs.filter(function (x) { return x.troop.chapter === ch.id; }).map(function (x) { return plain(String(x.troop.name).replace(/^Boss,\s*/, '')); }).join(' and ');
        var steps = [];
        q.stages.forEach(function (st) {
          if (st.key === 'arrive') steps.push('Reach ' + (nm('start') || 'the start town') + ' and talk to the people there.');
          else if (st.key === 'key') steps.push('Clear ' + (nm('key') || 'the key dungeon') + ' and take the seal from its treasure chest.');
          else if (st.key === 'boss') steps.push('Break the seal on ' + (nm('boss') || 'the boss dungeon') + (bname ? ' and defeat ' + bname : '') + '.');
          else if (st.key === 'exit' && st.label) steps.push(plain(st.label) + '.');
        });
        if (steps.length) { bl.push(P('Main path:')); bl.push({ t: 'ol', items: steps }); }
      }
      var rec = chars.filter(function (c) { return join[c.id] === ch.id; });
      if (rec.length) bl.push(P('New ally: ' + rec.map(function (c) { return c.name; }).join(', ') + '. Find them in the start town and talk to them to add them to your party.'));
      var bb = bs.filter(function (b) { return b.troop.chapter === ch.id; });
      if (bb.length) bl.push(P('Boss: ' + bb.map(function (b) { return plain(String(b.troop.name).replace(/^Boss,\s*/, '')); }).join(' and ') + '. See the Bosses section for numbers and tips.'));
      var reward = [];
      sites.forEach(function (s) { (s.grants || []).forEach(function (g) { if (/^vehicle:/.test(g)) reward.push(g.slice(8)); }); });
      if (reward.length) bl.push(P('Reward: you gain the ' + reward.join(' and ') + '. Board it from the overworld menu or by walking onto it, and park it anywhere it can stop.'));
      var sd = sideByCh[ch.id] || [];
      if (sd.length) bl.push(P('Side quests here: ' + sd.map(function (s) { return s.name; }).join(', ') + '.'));
    });
    return { id: 'walkthrough', title: 'Walkthrough', blocks: bl };
  }

  function secQuests(m) {
    var side = list(get(m.TR, 'qst_')).filter(function (q) { return q.kind === 'side'; }), bl = [], seeds = list(get(m.R, 'sdq_'));
    if (!side.length) return null;
    bl.push(P('Optional quests add story, gil and items. Talk to the people in each chapter\'s towns to start them, and check the Journal in the menu for the next step.'));
    side.sort(function (a, z) { return (m.chIdx[a.chapter] == null ? 99 : m.chIdx[a.chapter]) - (m.chIdx[z.chapter] == null ? 99 : m.chIdx[z.chapter]) || String(a.name).localeCompare(String(z.name)); });
    side.forEach(function (q) {
      bl.push(H3(q.name + (m.chName(q.chapter) ? ' (' + m.chName(q.chapter) + ')' : '')));
      if (q.notes) bl.push(P(q.notes));
    });
    return { id: 'quests', title: 'Side Quests', blocks: bl };
  }

  function secRumors(m) {
    var r = list(get(m.R, 'rmr_')), bl = [];
    if (!r.length) return null;
    bl.push(P('Villagers share rumors. Some are true and some are not. This list tells you which, so you can stop chasing the false ones.'));
    r.sort(function (a, z) { return (m.chIdx[a.chapter] == null ? 99 : m.chIdx[a.chapter]) - (m.chIdx[z.chapter] == null ? 99 : m.chIdx[z.chapter]); });
    bl.push(table(['Rumor', 'Chapter', 'True?'], r.map(function (x) { var i = m.chIdx[x.chapter]; return [plain(x.text), i == null ? '' : 'Ch ' + (i + 1), x.truthful ? 'True' : 'False']; })));
    return { id: 'rumors', title: 'Rumors', blocks: bl };
  }

  function secEndings(m) {
    var en = list(get(m.TR, 'end_')), bl = [];
    if (!en.length) return null;
    bl.push(P('The story ends one of ' + en.length + ' ways, depending on what you did along the way.'));
    en.sort(function (a, z) { return num(a.order, 0) - num(z.order, 0); });
    en.forEach(function (e) { bl.push(H3(e.name)); if (e.concept) bl.push(P(e.concept)); if (e.notes && e.notes !== e.concept) bl.push(P(e.notes)); });
    return { id: 'endings', title: 'Endings', blocks: bl };
  }

  function secTips(m) {
    var bl = [], seeds = list(get(m.R, 'mat_')).length;
    bl.push(UL([
      'Save before every boss and before opening a door you cannot come back from.',
      'Talk to everyone in a new town. Villagers give hints, rumors and quest starts.',
      'Rest at inns when your HP and MP are low. It costs gil but saves items.',
      'Check an enemy\'s weakness in the Bestiary before choosing a Seed.' + (seeds ? '' : ''),
      'Every chest is worth opening. Chests in caves and dungeons hold gil and useful items.',
      'Boss fights cannot be fled. Heal early and keep a revive item in the bag.',
      'If a fight is too hard, turn back, earn a level or two, and come again with better gear.',
      'Keys and seals open locked doors. If a door will not open, you have not found its key yet.'
    ]));
    return { id: 'tips', title: 'Tips and Tricks', blocks: bl };
  }

  function secGlossary(m) {
    var g = Array.isArray(m.C.glossary) ? m.C.glossary.filter(isObj) : [];
    if (!g.length) return null;
    g = g.slice().sort(function (a, z) { return String(a.term).localeCompare(String(z.term)); });
    return { id: 'glossary', title: 'Glossary', blocks: [table(['Term', 'Kind', 'Meaning'], g.map(function (x) { return [x.term, cap(x.category || ''), plain(x.definition || '')]; }))] };
  }

  // ---------------------------------------------------------------- rendering
  function esc(s) { return str(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[^\x00-\x7f]/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function mdc(s) { return str(s).replace(/\|/g, '\\|').replace(/\n/g, ' '); }
  function toMd(title, secs) {
    var o = ['# ' + title + ': Game Guide', '', '## Contents', ''];
    secs.forEach(function (s) { o.push('* [' + s.title + '](#' + s.id + ')'); });
    o.push('');
    secs.forEach(function (s) {
      o.push('<a id="' + s.id + '"></a>', '', '## ' + s.title, '');
      s.blocks.forEach(function (b) {
        if (b.t === 'h3') o.push('### ' + b.x, '');
        else if (b.t === 'p') o.push(b.x, '');
        else if (b.t === 'note') o.push('> **' + b.title + '.** ' + b.x, '');
        else if (b.t === 'ul') { b.items.forEach(function (i) { o.push('* ' + i); }); o.push(''); }
        else if (b.t === 'ol') { b.items.forEach(function (i, n) { o.push((n + 1) + '. ' + i); }); o.push(''); }
        else if (b.t === 'table') {
          o.push('| ' + b.head.map(mdc).join(' | ') + ' |', '| ' + b.head.map(function () { return '---'; }).join(' | ') + ' |');
          b.rows.forEach(function (r) { o.push('| ' + r.map(mdc).join(' | ') + ' |'); }); o.push('');
        }
      });
    });
    return o.join('\n');
  }
  var CSS = ':root{--bg:#faf8f3;--fg:#1d1b19;--mut:#6a645c;--line:#d9d3c8;--acc:#8a4b12;--card:#fffdf9;--note:#fbeccd;--head:#efe9dc}' +
    '@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#15130f;--fg:#ece6da;--mut:#a59d90;--line:#37322a;--acc:#e0a050;--card:#1d1a15;--note:#3a2e16;--head:#26221b}}' +
    'html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.6 Georgia,"Times New Roman",serif}' +
    '.wrap{display:grid;grid-template-columns:15rem minmax(0,1fr);gap:2rem;max-width:78rem;margin:0 auto;padding:1.5rem max(16px,env(safe-area-inset-right,0px)) 4rem max(16px,env(safe-area-inset-left,0px))}' +
    'nav{position:sticky;top:1rem;align-self:start;max-height:calc(100vh - 2rem);overflow:auto;font:14px/1.5 system-ui,sans-serif}nav a{display:block;padding:.2rem .5rem;color:var(--fg);text-decoration:none;border-radius:4px}nav a:hover{background:var(--head)}nav b{display:block;margin:0 0 .5rem;font-size:15px}' +
    'main{min-width:0}h1{font-size:2.2rem;margin:.2em 0}h2{font-size:1.6rem;margin:2.2em 0 .5em;padding-bottom:.2em;border-bottom:2px solid var(--line);color:var(--acc)}h3{font-size:1.15rem;margin:1.6em 0 .3em}' +
    '.sub{color:var(--mut);margin:0 0 1.5rem;font:14px system-ui,sans-serif}.note{background:var(--note);border-left:4px solid var(--acc);padding:.7rem 1rem;margin:1rem 0;border-radius:4px}' +
    '.tw{overflow-x:auto;margin:.7rem 0}table{border-collapse:collapse;width:100%;font:14px/1.45 system-ui,sans-serif;background:var(--card)}th,td{border:1px solid var(--line);padding:.4rem .6rem;text-align:left;vertical-align:top}th{background:var(--head)}' +
    'ul,ol{padding-left:1.4rem}@media (max-width:760px){.wrap{display:block}nav{position:static;max-height:none;margin-bottom:1.5rem}}' +
    '@media print{nav{display:none}.wrap{display:block;padding:0}body{background:#fff;color:#000}h2{break-after:avoid}table,.note{break-inside:avoid}}';
  function toHtml(title, secs, stamp) {
    var o = ['<!doctype html>', '<html lang="en">', '<head>', '<meta charset="utf-8">', '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>' + esc(title) + ' Game Guide</title>', '<style>' + CSS + '</style>', '</head>', '<body>', '<div class="wrap">', '<nav aria-label="Sections"><b>' + esc(title) + '</b>'];
    secs.forEach(function (s) { o.push('<a href="#' + s.id + '">' + esc(s.title) + '</a>'); });
    o.push('</nav>', '<main>', '<h1>' + esc(title) + '</h1>', '<p class="sub">Game Guide. Made with Saga Studio (AppADay 150). ' + esc(stamp) + '</p>');
    secs.forEach(function (s) {
      o.push('<section id="' + s.id + '"><h2>' + esc(s.title) + '</h2>');
      s.blocks.forEach(function (b) {
        if (b.t === 'h3') o.push('<h3>' + esc(b.x) + '</h3>');
        else if (b.t === 'p') o.push('<p>' + esc(b.x) + '</p>');
        else if (b.t === 'note') o.push('<div class="note"><strong>' + esc(b.title) + '.</strong> ' + esc(b.x) + '</div>');
        else if (b.t === 'ul') o.push('<ul>' + b.items.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ul>');
        else if (b.t === 'ol') o.push('<ol>' + b.items.map(function (i) { return '<li>' + esc(i) + '</li>'; }).join('') + '</ol>');
        else if (b.t === 'table') o.push('<div class="tw"><table><thead><tr>' + b.head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr></thead><tbody>' +
          b.rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>');
      });
      o.push('</section>');
    });
    o.push('</main>', '</div>', '</body>', '</html>', '');
    return o.join('\n');
  }

  // ---------------------------------------------------------------- the public parts
  G.sections = function (b) {
    var m = model(b || {});
    return [secOverview(m), secControls(m), secBasics(m), secParty(m), secWalkthrough(m), secBosses(m), secBestiary(m), secItems(m), secMagic(m), shopsSec(m), secQuests(m), secRumors(m), secEndings(m), secTips(m), secGlossary(m)].filter(Boolean);
  };
  function slugOf(t) { return String(t || 'game').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'game'; }
  G.build = function (b) {
    b = b || {};
    var title = str((b.kit && b.kit.title) || (b.charter && b.charter.sections && b.charter.sections.premise && b.charter.sections.premise.title) || 'Untitled Saga');
    var secs = G.sections(b), stamp = 'Written from the project as of ' + str((b.kit && b.kit.updatedAt) || '').slice(0, 10) + '.';
    if (!(b.kit && b.kit.updatedAt)) stamp = '';
    return { title: title, slug: slugOf(title), sections: secs, md: toMd(title, secs), html: toHtml(title, secs, stamp) };
  };
  G.addButtons = function (parent) {
    var U = S.util || (window.Kit && window.Kit.util) || null;
    var row = document.createElement('div'); row.className = 'build-actions';
    var note = document.createElement('p'); note.className = 'muted';
    note.textContent = 'Game Guide: a player\'s guide written from this project, with a walkthrough, bosses, enemies, items and more. It spoils the story. It reads the project as it is now, so rebuild it after changes.';
    function mk(label, id, ext, mime) {
      var btn = document.createElement('button'); btn.type = 'button'; btn.className = 'btn'; btn.id = id; btn.textContent = label;
      btn.addEventListener('click', function () {
        try {
          var g = G.build(window.Kit.bundle.current()), text = ext === 'html' ? g.html : g.md, name = g.slug + '-game-guide.' + ext;
          var blob = new Blob([text], { type: mime }), a = document.createElement('a'), url = URL.createObjectURL(blob);
          a.href = url; a.download = name; a.rel = 'noopener'; a.style.display = 'none'; document.body.appendChild(a); a.click();
          setTimeout(function () { if (a.parentNode) a.parentNode.removeChild(a); URL.revokeObjectURL(url); }, 4000);
          if (window.Kit && Kit.ui) Kit.ui.toast('Built ' + name + ' (' + Math.round(text.length / 1024) + ' KB).', 'ok', 5000);
          G.last = { name: name, bytes: text.length, kind: ext };
        } catch (e) { if (window.Kit && Kit.ui) Kit.ui.toast('The game guide could not be built: ' + e.message, 'warn', 8000); }
      });
      return btn;
    }
    row.appendChild(mk('Game Guide (HTML)', 'btnGuideHtml', 'html', 'text/html'));
    row.appendChild(mk('Game Guide (Markdown)', 'btnGuideMd', 'md', 'text/markdown'));
    parent.appendChild(note); parent.appendChild(row);
  };
  G.installed = true;
})();
// === STUDIO:GUIDE END ===
