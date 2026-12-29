const T = require('./lib/t')('repair without a game folder: broken items only'), { boot } = require('./lib/boot');
const B = boot(), { api, F, Tres, SAVE, BAK } = B, W = B.w || B.dom.window;
const save = ['[gd_resource type="Resource" format=3]', '',
  '[ext_resource type="Resource" path="res://mods/Demo/Gun.tres" id="1"]', '',
  '[sub_resource type="Resource" id="w"]', 'name = "Lost"', 'slotData = ', '',
  '[resource]', 'items = Array[ExtResource("1")]([SubResource("w")])', ''].join('\r\n');
const page = () => W.document.querySelector('#pg-repair');
(async () => {
  api.setGame('');   // no game folder (the harness sets a mods folder by default)
  F[SAVE + '/Cabin.tres'] = save;
  await api.renderRepair();
  T.ok(/Broken items/.test(page().textContent), 'the broken item is listed');
  T.ok(page().querySelector('[data-act="pickgame"]'), 'the game folder button is offered');
  T.eq(page().querySelectorAll('input[data-mod]').length, 0, 'no mod can be ticked');
  T.ok(!page().querySelector('[data-act="clean"]').disabled, 'a cleaned copy can be created');
  await api.cleanTo(SAVE, 'x', [], true, [], 'live');
  const k = Object.keys(F).find(p => p.indexOf(BAK) === 0 && p.endsWith('/data/Cabin.tres'));
  T.ok(k && !/Lost/.test(F[k]), 'the copy no longer has the broken item');
  T.eq(F[SAVE + '/Cabin.tres'], save, 'the live save is unchanged');
  T.done();
})().catch(e => { console.log('ERROR', e); process.exit(1); });
