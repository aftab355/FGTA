/* Every control in the admin command centre has to do something.

   js/config.js is the one list both pages are built from: admin.html draws a
   control for each field, js/app.js reads each one with C("key") (or, for a
   player, off playerCfg()). A field that app.js never reads is a switch wired
   to nothing — the admin flips it and the site does not change — so this
   fails the build when one appears. It also checks the schema is well formed:
   unique keys, defaults of the right type, select defaults among the options.

   node test/config-schema.test.js */
const fs = require('fs'), path = require('path'), assert = require('assert');
const {FGTA_SCHEMA, FGTA_PLAYER_FIELDS, FGTA_VIEWS} = require('../js/config.js');
const app = fs.readFileSync(path.join(__dirname, '..', 'js', 'app.js'), 'utf8');

let n = 0;
const seen = new Set();
function checkField(f, where){
  const [key, type, label, def, x] = f;
  assert.ok(key && label, where + ': key and label');
  assert.ok(!seen.has(where + key), 'duplicate key ' + key); seen.add(where + key);
  const ok = {bool:'boolean', num:'number', range:'number', text:'string', area:'string', color:'string', select:'string', date:'string'}[type];
  assert.ok(ok, key + ': unknown type ' + type);
  assert.strictEqual(typeof def, type === 'select' && typeof def === 'number' ? 'number' : ok, key + ': default should be ' + ok);
  if(type === 'select') assert.ok(x && x.opts.map(String).includes(String(def)), key + ': default not among options');
  if(type === 'range') assert.ok(x && x.min <= def && def <= x.max, key + ': default outside range');
  if(type === 'color') assert.ok(/^#[0-9a-f]{6}$/i.test(def), key + ': colour must be #rrggbb');
  n++;
}

const unread = [];
for(const s of FGTA_SCHEMA){
  for(const f of s.fields){
    checkField(f, '');
    const key = f[0];
    /* nav.<view>.<prop> is read as "nav." + id + ".<prop>" */
    const nav = key.match(/^nav\.(\w+)\.(show|label|order)$/);
    const read = nav ? FGTA_VIEWS.some(v => v[0] === nav[1]) && app.includes('".' + nav[2] + '"')
                     : app.includes('"' + key + '"');
    if(!read) unread.push(key);
  }
}
for(const f of FGTA_PLAYER_FIELDS){
  checkField(f, 'player.');
  if(!new RegExp('\\.' + f[0] + '\\b').test(app.replace(/FGTA_PLAYER_FIELDS[\s\S]*?\];/, ''))) unread.push('player.' + f[0]);
}
assert.deepStrictEqual(unread, [], 'controls the site never reads: ' + unread.join(', '));
console.log('config schema: ' + n + ' fields, all read by js/app.js');
