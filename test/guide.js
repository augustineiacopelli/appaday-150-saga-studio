// Game Guide checks: node test/guide.js [bundle.json]. Builds the guide in plain node and checks the output.
'use strict';
const fs = require('fs'), path = require('path');
global.window = {};
const src = fs.readFileSync(path.join(__dirname, '..', 'core', 'gameguide.js'), 'utf8');
let pass = 0, fail = 0;
function ok(c, m) { if (c) pass++; else { fail++; console.log('FAIL ' + m); } }
ok(!/[^\x00-\x7f]/.test(src), 'gameguide.js is pure ASCII');
ok(!/(^\s*(let|const) |=>)/m.test(src.replace(/\/\/.*$/gm, '')), 'gameguide.js is plain ES5');
ok(!/(roundRect|ellipse|confirm\(|eval\()/.test(src), 'no forbidden APIs');
eval(src);
const G = window.Studio.guide;
const e = G.build({});
ok(e.sections.length >= 3 && e.html.indexOf('<!doctype html>') === 0, 'empty project still builds');
const f = process.argv[2] || path.join(__dirname, 'out', 'guide-fixture.json');
if (fs.existsSync(f)) {
  const g = G.build(JSON.parse(fs.readFileSync(f, 'utf8')));
  ['overview', 'walkthrough', 'bosses', 'bestiary', 'party'].forEach(id => ok(g.sections.some(s => s.id === id), 'section ' + id));
  ok(!/[^\x00-\x7f]/.test(g.html), 'html is ASCII');
  ok(!/<script/i.test(g.html), 'html has no script');
  ok(!/ [–—] /.test(g.md), 'markdown has no dashes as punctuation');
  ok(g.md.indexOf('undefined') < 0 && g.md.indexOf('NaN') < 0 && g.md.indexOf('[object') < 0, 'no undefined, NaN or object text');
} else console.log('(no bundle given, skipping project checks)');
console.log('guide: ' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
