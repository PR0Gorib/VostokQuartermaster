const T = require('./lib/t')('mod folders outside res://mods/, fitted attachments, loose items'), { boot } = require('./lib/boot');
const B = boot({ game: true }), { api, F, D, Tres, SAVE, BAK } = B, W = B.w || B.dom.window;
const L = a => a.join('\r\n');
const save = L(['[gd_resource type="Resource" format=3]', '',
  '[ext_resource type="Script" path="res://Scripts/SlotData.gd" id="1"]',
  '[ext_resource type="Resource" path="res://Items/Weapons/AKM/AKM.tres" id="2"]',
  '[ext_resource type="Resource" path="res://NARK_Firearms/M45A1.tres" id="3"]',
  '[ext_resource type="Resource" path="res://NARK_Osprey/Item.tres" id="4"]',
  '[ext_resource type="Resource" path="res://NARK_Firearms/M45A1_Magazine.tres" id="5"]',
  '[ext_resource type="Script" path="res://Scripts/ItemData.gd" id="6"]', '',
  '[sub_resource type="Resource" id="akm"]', 'itemData = ExtResource("2")', 'nested = Array[ExtResource("6")]([ExtResource("4"), ExtResource("5")])', 'condition = 80', 'amount = 30', '',
  '[sub_resource type="Resource" id="gun"]', 'itemData = ExtResource("3")', 'nested = Array[ExtResource("6")]([])', 'condition = 100', 'amount = 7', '',
  '[sub_resource type="Resource" id="loose"]', 'name = "M45A1"', 'slotData = SubResource("gun")', '',
  '[resource]', 'items = Array[ExtResource("6")]([SubResource("loose")])', 'inventory = Array[ExtResource("1")]([SubResource("akm")])', '']);
function zip(names) {
  const e = new TextEncoder(), recs = names.map(n => { const b = e.encode(n), h = new Uint8Array(46 + b.length), v = new DataView(h.buffer); v.setUint32(0, 0x02014b50, true); v.setUint16(28, b.length, true); h.set(b, 46); return h; });
  const len = recs.reduce((s, r) => s + r.length, 0), out = new Uint8Array(len + 22), v = new DataView(out.buffer); let p = 0;
  recs.forEach(r => { out.set(r, p); p += r.length; }); v.setUint32(p, 0x06054b50, true); v.setUint16(p + 8, names.length, true); v.setUint16(p + 10, names.length, true); v.setUint32(p + 12, len, true); v.setUint32(p + 16, 0, true); return out;
}
(async () => {
  const fs = W.__TAURI__.fs; fs.SeekMode = { Start: 0 };
  W.TextDecoder = TextDecoder;
  fs.open = async p => { const d = F[String(p).replace(/\\/g, '/')]; let at = 0; return { seek: async x => { at = x; }, read: async buf => { const s = d.slice(at, at + buf.length); buf.set(s); at += s.length; return s.length; }, close: async () => {} }; };
  F[SAVE + '/Cabin.tres'] = save; B.mk('/game/mods');
  T.section('Without the game file list');
  T.eq(Tres.modOf('res://NARK_Firearms/M45A1.tres'), null, 'behaves as before');
  Tres.baseRoots = { items: true, assets: true, scripts: true, traders: true };
  T.section('Detection');
  let m = await api.scanDir(SAVE);
  T.eq(m.map(x => x.name).sort(), ['NARK_Firearms', 'NARK_Osprey'], 'both top folders are found, base folders are not');
  T.eq(m.map(x => x.found || x.unsure), [false, false], 'not installed');
  T.section('Installed mod whose file name does not match its folders');
  F['/game/mods/Gunworks.vmz'] = zip(['mod.txt', 'NARK_Firearms/Main.gd', 'NARK_Osprey/Item.tres']);
  m = await api.scanDir(SAVE); T.eq(m.map(x => x.found), [true, true], 'found from the archive file list');
  delete F['/game/mods/Gunworks.vmz']; F['/game/mods/Other.7z'] = 'x';
  m = await api.scanDir(SAVE); T.eq(m.map(x => x.unsure), [true, true], 'an archive that cannot be read makes it not sure');
  delete F['/game/mods/Other.7z'];
  T.section('Cleaning');
  await api.cleanTo(SAVE, 'x', ['NARK_Firearms', 'NARK_Osprey'], false, [], 'live');
  const k = Object.keys(F).filter(p => p.indexOf(BAK) === 0 && p.endsWith('/data/Cabin.tres')).pop(), out = F[k], t = Tres.parse(out);
  T.ok(!/NARK/.test(out), 'no mod path is left');
  T.eq([t.get(t.subById('akm'), 'nested'), t.get(t.subById('akm'), 'amount')], ['Array[ExtResource("6")]([])', '0'], 'the AKM is kept, parts taken off, rounds 0');
  T.ok(!t.subById('loose') && !t.subById('gun'), 'the loose mod weapon and its wrapper are gone');
  T.eq(t.validate().concat(t.checkOrder(), api.brokenIn(t, 'Cabin.tres')), [], 'the copy is valid with no broken items');
  T.eq(Tres.itemName('res://NARK_Osprey/Item.tres'), 'NARK Osprey', 'a definition called Item.tres is named after its folder');
  T.done();
})().catch(e => { console.log('ERROR', e); process.exit(1); });
