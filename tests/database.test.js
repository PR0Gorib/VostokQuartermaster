const T = require('./lib/t')('database: item list, sorting, filters, CSV'), { boot } = require('./lib/boot'), fx = require('./lib/fixtures');
const B = boot({ game: true }), { api, F, w, SAVE } = B, P = fx.P;
// a small stand-in for the game's item data: [path, value, weight, w, h, rarity, subtype, sells, slots, extra]
const ITEMS = [
  [P.akm, 3500, 3.6, 6, 2, 'Rare', 'Rifle', ['gunsmith'], ['Primary', 'Secondary'], { type: 'Weapon', ammo: 'res://Items/Ammo/A/A.tres', magazineSize: 30, weaponType: 'Rifle' }],
  [P.bandage, 60, 0.05, 1, 1, 'Common', '', ['doctor'], [], { maxAmount: 5 }],
  [P.pills, 120, 0.1, 1, 1, 'Common', '', ['doctor'], [], {}],
  [P.soup, 45, 0.4, 1, 1, 'Common', '', ['generalist'], [], {}],
  [P.matches, 20, 0.02, 1, 1, 'Common', '', ['generalist'], ['Matches'], {}],
  [P.vest, 1500, 5, 3, 3, 'Rare', 'Rig', ['gunsmith'], ['Rig'], {}],
  ['res://Items/Misc/Gold_Watch/Gold_Watch.tres', 3000, 0.1, 1, 1, 'Legendary', '', [], [], {}],
  ['res://Items/Misc/Lumber/Lumber.tres', 0, 12, 2, 5, 'Common', '', [], [], {}],
  ['res://Items/Misc/Odd, "Name"/Odd, "Name".tres', 10, 1, 1, 1, 'Common', '', [], [], {}],
  ['res://Items/Clothing/Beanie_Flame/Beanie_Flame.tres', 100, 0.2, 1, 1, '', '', ['generalist', 'grandma'], ['Head'], {}]   // no rarity, and a trader that is not listed
];
const by = {}; ITEMS.forEach(i => { by[i[0]] = i; });
w.Pck.open = async () => ({ names: ITEMS.map(i => i[0].replace('res://', '') + '.remap'), has: () => true, read: async () => new Uint8Array(0) });
w.Pck.itemDef = async (pk, p) => { const i = by[p]; if (!i) return null; const x = i[9]; return Object.assign({ ok: true, type: 'Item', value: i[1], weight: i[2], size: [i[3], i[4]], rarity: i[5], subtype: i[6], sells: i[7], slots: i[8], maxAmount: 0, defaultAmount: 0, weaponType: '', ammo: '', magazineSize: 0, compatible: [] }, x); };
(async () => {
  F[SAVE + '/Attic.tres'] = fx.attic(); F[SAVE + '/Character.tres'] = fx.character(); B.mk(SAVE);
  T.section('Reading the items');
  const items = await api.dbLoad(); T.eq(items.length, 10, 'every item definition in the pack is listed');
  const akm = items.filter(i => i.name === 'AKM')[0];
  T.eq([akm.cat, akm.type, akm.rar, akm.val, akm.kg, akm.w, akm.h, akm.cells], ['Weapons', 'Rifle', 'Rare', 3500, 3.6, 6, 2, 12], 'value, weight (kg), size, category and type are read');
  T.eq([Math.round(akm.vc * 100) / 100, Math.round(akm.vk * 100) / 100], [291.67, 972.22], 'value per cell and per kg are worked out');
  const lumber = items.filter(i => i.name === 'Lumber')[0]; T.eq([lumber.vc, lumber.vk], [0, 0], 'an item with no value has no value per cell or per kg');
  T.eq(items.filter(i => i.name === 'Bandage')[0].type, '', 'the type column is empty rather than repeating the category');
  const tot = await api.dbOwned(); items.forEach(i => { i.owned = tot[i.path] || 0; });
  T.eq([items.filter(i => i.name === 'Bandage')[0].owned, items.filter(i => i.name === 'AKM')[0].owned, items.filter(i => i.name === 'Matches')[0].owned], [3, 1, 20], 'In my save counts stacks by quantity and a weapon once (items inside a bag are not counted)');
  T.eq(items.filter(i => i.name === 'Beanie Flame')[0].sells, ['generalist'], 'the Grandma trader is not listed as a seller');
  T.section('Sorting');
  const D = api.DB, names = () => api.dbRows().map(r => r.name);
  D.sort = 'name'; D.dir = 1; T.eq(names()[0], 'AKM', 'name sorts A to Z'); D.dir = -1; T.eq(names()[0], 'Vest', 'and Z to A');
  D.sort = 'val'; D.dir = -1; T.eq(names().slice(0, 2), ['AKM', 'Gold Watch'], 'value sorts high to low'); T.eq(names()[names().length - 1], 'Lumber', 'items with no value sort last');
  D.dir = 1; T.eq(names()[names().length - 1], 'Lumber', 'and still last when sorting low to high'); T.eq(names()[0], 'Odd, "Name"', 'with the lowest real value first');
  D.sort = 'kg'; D.dir = -1; T.eq(names()[0], 'Lumber', 'weight sorts heavy to light');
  D.sort = 'rar'; D.dir = -1; T.eq(names().slice(0, 1), ['Gold Watch'], 'rarity sorts Legendary first when high to low'); T.eq(names().slice(1, 3).sort(), ['AKM', 'Vest'], 'the Rare items come next'); T.eq(names()[names().length - 1], 'Beanie Flame', 'items with no rarity come last');
  D.dir = 1; T.eq(names()[0] === 'Beanie Flame', false, 'sorted low to high, items with no rarity are still last'); T.eq(names()[names().length - 1], 'Beanie Flame', 'last again'); T.eq(names().slice(-2, -1), ['Gold Watch'], 'with Legendary at the end of the real ones');
  D.sort = 'vk'; D.dir = -1; T.eq(names()[0], 'Gold Watch', 'value per kg ranks the best loot for its weight first');
  T.section('Filters');
  D.sort = 'name'; D.dir = 1;
  D.q = 'vest'; T.eq(names(), ['Vest'], 'search by name'); D.q = 'misc'; T.eq(names().length, 4, 'search also matches the category'); D.q = '';
  D.cat = 'Medical'; T.eq(names().sort(), ['Bandage', 'Painkillers'], 'category'); D.cat = '';
  D.rar = 'Legendary'; T.eq(names(), ['Gold Watch'], 'rarity'); D.rar = '';
  D.trader = 'doctor'; T.eq(names().sort(), ['Bandage', 'Painkillers'], 'sold by a trader'); D.trader = '';
  D.slot = 'Primary'; T.eq(names(), ['AKM'], 'equipment slot'); D.slot = '';
  D.trader = 'grandma'; T.eq(names(), [], 'there is no Grandma filter result'); D.trader = '';
  D.own = true; T.eq(names().sort(), ['AKM', 'Bandage', 'Canned Soup', 'Matches', 'Painkillers', 'Vest'], 'only what I own (shelter, carried and equipped items)'); D.own = false;
  D.cat = 'Medical'; D.rar = 'Rare'; T.eq(names(), [], 'filters combine (nothing is both Medical and Rare)'); D.cat = D.rar = '';
  T.section('Copy as CSV');
  D.sort = 'name'; D.dir = 1; D.cat = 'Weapons'; let lines = api.dbCsv().split('\r\n');
  T.eq(lines.length, 2, 'a header and the rows currently shown'); T.eq(lines[0], 'Name,Category,Type,Rarity,Value (EUR),Weight (kg),Width,Height,Value per cell,Value per kg,Stacks up to,Sold by,In my save', 'the header names the units');
  T.eq(lines[1], 'AKM,Weapons,Rifle,Rare,3500,3.6,6,2,291.67,972.22,,Gunsmith,1', 'the row has the values');
  D.cat = 'Misc'; D.q = 'odd'; lines = api.dbCsv().split('\r\n'); T.has(lines[1], '"Odd, ""Name"""', 'names with commas and quotes are quoted properly in the CSV'); D.cat = D.q = '';
  T.done();
})().catch(e => { console.log('ERROR', e); process.exit(1); });
