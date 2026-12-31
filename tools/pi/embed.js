// Writes tools/pi/launcher.sh into core/export.js between the PI:LAUNCHER markers, one string per line. Run after editing it.
var fs = require('fs'), path = require('path'), R = path.join(__dirname, '..', '..');
var sh = fs.readFileSync(path.join(__dirname, 'launcher.sh'), 'utf8').replace(/\n$/, ''), f = path.join(R, 'core/export.js'), x = fs.readFileSync(f, 'utf8');
if (/[^\x00-\x7f]|\r/.test(sh)) throw new Error('launcher.sh must be plain ASCII with LF line ends.');
var q = function (l) { return "    '" + l.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/<\/(script|style)/gi, '<\\/$1') + "'"; };
var a = x.indexOf('  // PI:LAUNCHER BEGIN'), b = x.indexOf('  // PI:LAUNCHER END');
if (a < 0 || b < a) throw new Error('core/export.js has no PI:LAUNCHER markers.');
var out = x.slice(0, a) + '  // PI:LAUNCHER BEGIN (written by tools/pi/embed.js from tools/pi/launcher.sh; edit that file)\n  var PI_LAUNCHER = [\n' + sh.split('\n').map(q).join(',\n') + '\n  ];\n' + x.slice(b);
if (process.argv[2] === '--check') { console.log(out === x ? 'ok' : 'FAIL core/export.js does not hold tools/pi/launcher.sh'); process.exit(out === x ? 0 : 1); }
fs.writeFileSync(f, out); console.log('embedded ' + sh.split('\n').length + ' lines');
