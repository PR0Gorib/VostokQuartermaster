/*
 * tres.js - lossless reader/editor for Godot .tres text resources (Road to Vostok saves).
 *
 * Design rules:
 *  - The file is kept as its original lines. Blocks only point at lines, nothing is re-serialised,
 *    so an untouched file round-trips byte-for-byte (spacing, number formats, line endings).
 *  - Edits replace single lines or remove whole blocks; everything else stays exactly as the game wrote it.
 *  - Plain script, no modules/bundler: works in the Tauri webview (window.Tres) and in Node (module.exports).
 */
(function (root) {
  'use strict';

  var HEADER_RE = /^\[(gd_resource|ext_resource|sub_resource|resource|node|connection|editable)(\s[^\]]*)?\]\s*$/;
  var PROP_RE = /^([A-Za-z_][\w\/.:\-]*)\s=\s(.*)$/;
  var ATTR_RE = /([\w]+)=("(?:[^"\\]|\\.)*"|[^\s\]]+)/g;
  var MOD_PATH_RE = /^res:\/\/mods\/([^\/]+)\//i;

  function parseAttrs(header) {
    var attrs = {}, m;
    ATTR_RE.lastIndex = 0;
    while ((m = ATTR_RE.exec(header))) {
      var v = m[2];
      if (v.charAt(0) === '"') v = v.slice(1, -1);
      attrs[m[1]] = v;
    }
    return attrs;
  }

  function Tres(text) {
    var eol = text.indexOf('\r\n') !== -1 ? '\r\n' : '\n';
    var lines = text.split(eol);
    this.eol = eol;
    this.blocks = [];
    var cur = null;
    for (var i = 0; i < lines.length; i++) {
      var hm = HEADER_RE.exec(lines[i]);
      if (hm) {
        cur = { kind: hm[1], lines: [lines[i]], attrs: parseAttrs(lines[i]) };
        this.blocks.push(cur);
      } else {
        if (!cur) { cur = { kind: 'preamble', lines: [], attrs: {} }; this.blocks.push(cur); }
        cur.lines.push(lines[i]);
      }
    }
  }

  Tres.parse = function (text) { return new Tres(text); };

  Tres.prototype.serialize = function () {
    var out = [];
    for (var i = 0; i < this.blocks.length; i++) out.push.apply(out, this.blocks[i].lines);
    return out.join(this.eol);
  };

  /* ---------- lookups ---------- */
  Tres.prototype.ext = function () { return this.blocks.filter(function (b) { return b.kind === 'ext_resource'; }); };
  Tres.prototype.subs = function () { return this.blocks.filter(function (b) { return b.kind === 'sub_resource'; }); };
  Tres.prototype.main = function () { return this.blocks.filter(function (b) { return b.kind === 'resource'; })[0] || null; };
  Tres.prototype.extById = function (id) { return this.ext().filter(function (b) { return b.attrs.id === id; })[0] || null; };
  Tres.prototype.subById = function (id) { return this.subs().filter(function (b) { return b.attrs.id === id; })[0] || null; };

  /* ---------- properties (key = value on one line; continuation lines belong to the previous key) ---------- */
  function propIndex(block, key) {
    for (var i = 1; i < block.lines.length; i++) {
      var m = PROP_RE.exec(block.lines[i]);
      if (m && m[1] === key) return i;
    }
    return -1;
  }
  Tres.prototype.keys = function (block) {
    var ks = [];
    for (var i = 1; i < block.lines.length; i++) { var m = PROP_RE.exec(block.lines[i]); if (m) ks.push(m[1]); }
    return ks;
  };
  Tres.prototype.get = function (block, key) {
    var i = propIndex(block, key);
    return i < 0 ? undefined : PROP_RE.exec(block.lines[i])[2];
  };
  Tres.prototype.set = function (block, key, rawValue) {
    var i = propIndex(block, key);
    if (i < 0) throw new Error('No such property: ' + key);
    block.lines[i] = key + ' = ' + rawValue;
  };
  // insert a new property right after `afterKey` (or at the end of the block's content, before trailing blank lines)
  Tres.prototype.insert = function (block, key, rawValue, afterKey) {
    var at = afterKey ? propIndex(block, afterKey) : -1;
    if (at >= 0) { block.lines.splice(at + 1, 0, key + ' = ' + rawValue); return; }
    var end = block.lines.length;
    while (end > 1 && block.lines[end - 1].trim() === '') end--;
    block.lines.splice(end, 0, key + ' = ' + rawValue);
  };

  /* ---------- reference helpers ---------- */
  function refIds(raw, fn) {
    var re = new RegExp(fn + '\\("([^"]+)"\\)', 'g'), out = [], m;
    while ((m = re.exec(raw))) out.push(m[1]);
    return out;
  }
  Tres.prototype.blockRefs = function (block, fn) {
    var out = [];
    for (var i = 1; i < block.lines.length; i++) out.push.apply(out, refIds(block.lines[i], fn));
    return out;
  };

  // readable name from an item path: res://Items/Food/Canned_Pineapple/Canned_Pineapple.tres -> "Canned Pineapple"
  Tres.itemName = function (path) {
    var parts = path.split('/'), f = parts.pop().replace(/\.tres$/i, '');
    if (f === 'Item' && parts.length > 2) f = parts.pop();   // some mods name every definition Item.tres
    f = f.replace(/_/g, ' ');
    return f;
  };
  // top folders of the base game (lower case), filled in by the app from RTV.pck. Some mods put their folders straight
  // under res:// instead of res://mods/; with this set, any top folder the game does not have belongs to a mod.
  Tres.baseRoots = null;
  Tres.modOf = function (path) {
    var m = MOD_PATH_RE.exec(path); if (m) return m[1];
    var r = Tres.baseRoots && /^res:\/\/([^\/]+)\//i.exec(path);
    return r && !Tres.baseRoots[r[1].toLowerCase()] ? r[1] : null;
  };

  // every res:// dependency, with the mod it belongs to (null = base game)
  Tres.prototype.dependencies = function () {
    return this.ext().map(function (b) {
      return { id: b.attrs.id, type: b.attrs.type, path: b.attrs.path, mod: Tres.modOf(b.attrs.path || ''), name: Tres.itemName(b.attrs.path || '') };
    });
  };

  // dependencies that come from mods which are not installed (installed = array of mod folder names, case-insensitive)
  Tres.prototype.orphans = function (installed) {
    var have = {};
    (installed || []).forEach(function (n) { have[String(n).toLowerCase()] = true; });
    return this.dependencies().filter(function (d) { return d.mod && !have[d.mod.toLowerCase()]; });
  };

  // how many sub_resources point at an ext_resource
  Tres.prototype.usesOf = function (extId) {
    var n = 0;
    this.subs().concat(this.main() ? [this.main()] : []).forEach(function (b) {
      for (var i = 1; i < b.lines.length; i++) if (b.lines[i].indexOf('ExtResource("' + extId + '")') !== -1 && !/^script = /.test(b.lines[i])) n++;
    });
    return n;
  };

  /* ---------- removal ---------- */
  function removeFromArrays(self, subId) {
    var token = 'SubResource("' + subId + '")';
    self.blocks.forEach(function (b) {
      for (var i = 1; i < b.lines.length; i++) {
        var l = b.lines[i];
        if (l.indexOf(token) === -1) continue;
        var n = l.replace(', ' + token, '');
        if (n === l) n = l.replace(token + ', ', '');
        if (n === l) n = l.replace(token, '');
        b.lines[i] = n;
      }
    });
  }

  // Remove every item slot that uses ext_resource `extId` (plus anything nested/stored inside those slots),
  // then drop the now unused ext_resource. Returns a report of what was removed.
  Tres.prototype.removeItemsUsing = function (extId) {
    var self = this, report = { slots: [], children: [], fitted: 0, ext: null };
    var target = this.extById(extId);
    if (!target) throw new Error('No ext_resource with id ' + extId);
    report.ext = { id: extId, path: target.attrs.path };

    var doomed = [];
    this.subs().forEach(function (b) {
      if (self.get(b, 'itemData') === 'ExtResource("' + extId + '")') doomed.push(b.attrs.id);
    });
    report.slots = doomed.slice();

    // collect everything those slots own (nested attachments, storage contents), recursively
    var queue = doomed.slice(), seen = {};
    doomed.forEach(function (d) { seen[d] = true; });
    while (queue.length) {
      var sb = this.subById(queue.shift());
      if (!sb) continue;
      this.blockRefs(sb, 'SubResource').forEach(function (cid) {
        if (!seen[cid]) { seen[cid] = true; doomed.push(cid); queue.push(cid); report.children.push(cid); }
      });
    }

    // a loose item is a wrapper around its slot: without this the wrapper would stay behind with no item data
    var wrappers = this.subs().filter(function (b) {
      var sd = /^SubResource\("([^"]+)"\)/.exec(self.get(b, 'slotData') || '');
      return sd && doomed.indexOf(sd[1]) !== -1 && doomed.indexOf(b.attrs.id) === -1;
    }).map(function (b) { return b.attrs.id; });

    // fitted to another item (suppressor, optic, magazine, plate): take off only that part and keep the item
    var token = 'ExtResource("' + extId + '")';
    this.subs().forEach(function (b) {
      if (doomed.indexOf(b.attrs.id) !== -1) return;
      var raw = self.get(b, 'nested'); if (!raw || raw.slice(raw.indexOf('](') + 1).indexOf(token) === -1) return;
      while (self.get(b, 'nested').slice(self.get(b, 'nested').indexOf('](') + 1).indexOf(token) !== -1) { self.removeRef(b, 'nested', token); report.fitted++; }
      var file = String(target.attrs.path).split('res://').pop();
      if (/magazine|drum/i.test(file) && self.get(b, 'amount') !== undefined) self.set(b, 'amount', '0');   // the rounds were in that magazine
      if (/armor_plate|armorplate/i.test(file) && self.get(b, 'condition') !== undefined) self.set(b, 'condition', '0');   // a rig's condition is its plate's
    });

    doomed.concat(wrappers).forEach(function (sid) {
      removeFromArrays(self, sid);
      var blk = self.subById(sid);
      if (blk) self.blocks.splice(self.blocks.indexOf(blk), 1);
    });

    if (this.usesOf(extId) === 0) this.blocks.splice(this.blocks.indexOf(target), 1);
    return report;
  };

  // Remove one sub_resource (an item slot) and everything it owns (items stored inside it, recursively),
  // dropping the references to them from arrays. Returns the removed ids; an empty list if the id does not exist.
  // Remove every reference to a block that is not in the file (from lists; a lone property is blanked). Used to repair dangling references.
  Tres.prototype.dropRef = function (subId) { removeFromArrays(this, subId); };

  Tres.prototype.removeSlot = function (subId) {
    var self = this;
    if (!this.subById(subId)) return [];
    var doomed = [subId], queue = [subId], seen = {};
    seen[subId] = true;
    while (queue.length) {
      var sb = this.subById(queue.shift());
      if (!sb) continue;
      this.blockRefs(sb, 'SubResource').forEach(function (cid) { if (!seen[cid]) { seen[cid] = true; doomed.push(cid); queue.push(cid); } });
    }
    // an item block can be shared (two loose items pointing at the same slot data): keep anything that a block outside the removal still
    // refers to, and whatever only that kept block leads to
    var inD = {}; doomed.forEach(function (d) { inD[d] = true; });
    for (var changed = true; changed;) {
      changed = false;
      this.blocks.forEach(function (bk) {
        if (bk.kind !== 'sub_resource' && bk.kind !== 'resource') return;
        if (bk.kind === 'sub_resource' && inD[bk.attrs.id]) return;
        self.blockRefs(bk, 'SubResource').forEach(function (cid) { if (cid !== subId && inD[cid]) { inD[cid] = false; changed = true; } });
      });
    }
    doomed = doomed.filter(function (d) { return inD[d]; });
    doomed.forEach(function (sid) {
      removeFromArrays(self, sid);
      var blk = self.subById(sid);
      if (blk) self.blocks.splice(self.blocks.indexOf(blk), 1);
    });
    return doomed;
  };

  /* ---------- adding things (new ids, resources and array entries) ---------- */
  // a fresh sub_resource id in the game's own style: Resource_ + 5 lowercase letters/digits
  Tres.prototype.newSubId = function () {
    var chars = 'abcdefghijklmnopqrstuvwxyz0123456789', id;
    do { id = 'Resource_'; for (var i = 0; i < 5; i++) id += chars.charAt(Math.floor(Math.random() * chars.length)); } while (this.subById(id));
    return id;
  };
  // Returns the id of the ext_resource for `path`, adding one (next free number) if the file does not have it yet.
  Tres.prototype.extFor = function (path, type) {
    var ex = this.ext(), i, max = 0;
    for (i = 0; i < ex.length; i++) { if (ex[i].attrs.path === path) return ex[i].attrs.id; var n = parseInt(ex[i].attrs.id, 10); if (!isNaN(n) && n > max) max = n; }
    var id = String(max + 1), line = '[ext_resource type="' + type + '" path="' + path + '" id="' + id + '"]';
    var blk = { kind: 'ext_resource', lines: [line], attrs: parseAttrs(line) };
    var at = ex.length ? this.blocks.indexOf(ex[ex.length - 1]) + 1 : 1;
    if (ex.length) { var last = ex[ex.length - 1]; if (last.lines.length > 1 && last.lines[last.lines.length - 1] === '') { last.lines.pop(); blk.lines.push(''); } }
    this.blocks.splice(at, 0, blk);
    return id;
  };
  // Adds a sub_resource. Godot needs a sub_resource to be defined BEFORE anything that references it, so pass the block
  // that will reference it as `before` (it is then inserted right in front of it); without it, it goes before the main [resource].
  // props = [[key, rawValue], ...]. Returns its id.
  Tres.prototype.addSub = function (props, type, before) {
    var id = this.newSubId(), line = '[sub_resource type="' + (type || 'Resource') + '" id="' + id + '"]';
    var lines = [line]; props.forEach(function (p) { lines.push(p[0] + ' = ' + p[1]); }); lines.push('');
    var blk = { kind: 'sub_resource', lines: lines, attrs: parseAttrs(line) };
    var m = this.main(), at = m ? this.blocks.indexOf(m) : this.blocks.length;
    if (before && this.blocks.indexOf(before) >= 0) at = this.blocks.indexOf(before);
    this.blocks.splice(at, 0, blk);
    return id;
  };
  // Appends a token such as SubResource("Resource_abc12") to an array property: key = Array[...]([a, b]) or ([])
  Tres.prototype.appendRef = function (block, key, token) {
    var i = propIndex(block, key);
    if (i < 0) throw new Error('No such property: ' + key);
    var line = block.lines[i];
    if (/\(\[\]\)\s*$/.test(line)) block.lines[i] = line.replace(/\(\[\]\)\s*$/, '([' + token + '])');
    else if (/\]\)\s*$/.test(line)) block.lines[i] = line.replace(/\]\)\s*$/, ', ' + token + '])');
    else throw new Error('Unexpected array format in ' + key);
  };
  // Removes a token such as ExtResource("5") from an array property's contents (not from its type, Array[ExtResource("2")]).
  // Returns true if something was removed.
  Tres.prototype.removeRef = function (block, key, token) {
    var i = propIndex(block, key);
    if (i < 0) throw new Error('No such property: ' + key);
    var line = block.lines[i], at = line.indexOf('(['), head, body, n;
    if (at < 0) throw new Error('Unexpected array format in ' + key);
    head = line.slice(0, at + 2); body = line.slice(at + 2);
    n = body.replace(', ' + token, '');
    if (n === body) n = body.replace(token + ', ', '');
    if (n === body) n = body.replace(token, '');
    block.lines[i] = head + n;
    return n !== body;
  };
  // Drops an ext_resource that nothing refers to any more (keeps the blank line that separates the header from [resource]).
  Tres.prototype.dropExtIfUnused = function (id) {
    var b = this.extById(id);
    if (!b || this.usesOf(id) !== 0) return false;
    var idx = this.blocks.indexOf(b), tail = [];
    while (b.lines.length > 1 && b.lines[b.lines.length - 1] === '') { tail.push(''); b.lines.pop(); }
    this.blocks.splice(idx, 1);
    if (tail.length && idx > 0) Array.prototype.push.apply(this.blocks[idx - 1].lines, tail);
    return true;
  };
  // load_steps in the header is ext + sub resources + the main one; keep it consistent only if it was consistent before
  Tres.prototype.loadSteps = function () {
    var h = this.blocks[0] && this.blocks[0].kind === 'gd_resource' ? this.blocks[0] : null;
    if (!h) return null;
    var m = /load_steps=(\d+)/.exec(h.lines[0]);
    return m ? { block: h, value: +m[1], count: this.ext().length + this.subs().length + 1 } : null;
  };
  Tres.prototype.setLoadSteps = function (before) {
    var now = this.loadSteps();
    if (!before || !now || before.value !== before.count) return;
    now.block.lines[0] = now.block.lines[0].replace(/load_steps=\d+/, 'load_steps=' + now.count);
  };

  // convenience: strip everything that depends on uninstalled mods
  Tres.prototype.removeOrphans = function (installed) {
    var self = this, reports = [];
    this.orphans(installed).forEach(function (o) { reports.push(self.removeItemsUsing(o.id)); });
    return reports;
  };

  /* ---------- migration ---------- */
  // Add properties that exist in a reference save (e.g. a fresh Build 2 file) but not in this one,
  // placed right after the property that precedes them in the reference. Values are copied from the reference.
  Tres.prototype.addMissingFrom = function (reference) {
    var mine = this.main(), theirs = reference.main(), added = [];
    if (!mine || !theirs) return added;
    var have = {};
    this.keys(mine).forEach(function (k) { have[k] = true; });
    var theirKeys = reference.keys(theirs), prev = null;
    for (var i = 0; i < theirKeys.length; i++) {
      var k = theirKeys[i];
      if (!have[k]) {
        this.insert(mine, k, reference.get(theirs, k), prev);
        have[k] = true;
        added.push({ key: k, value: reference.get(theirs, k), after: prev });
      }
      prev = k;
    }
    return added;
  };

  /* ---------- load order check ---------- */
  // Godot loads the file top to bottom, so a SubResource("x") may only be used after [sub_resource id="x"] has appeared.
  Tres.prototype.checkOrder = function () {
    var self = this, defined = {}, problems = [];
    this.blocks.forEach(function (b) {
      if (b.kind === 'sub_resource' || b.kind === 'resource') {
        self.blockRefs(b, 'SubResource').forEach(function (id) { if (!defined[id]) problems.push('SubResource("' + id + '") is used in ' + (b.attrs.id ? b.attrs.id : b.kind) + ' before it is defined'); });
      }
      if (b.kind === 'sub_resource') defined[b.attrs.id] = true;
    });
    return problems;
  };

  /* ---------- integrity check ---------- */
  Tres.prototype.validate = function () {
    var problems = [], self = this;
    var extIds = {}, subIds = {};
    this.ext().forEach(function (b) { extIds[b.attrs.id] = true; });
    this.subs().forEach(function (b) { subIds[b.attrs.id] = true; });
    this.blocks.forEach(function (b) {
      self.blockRefs(b, 'ExtResource').forEach(function (id) { if (!extIds[id]) problems.push('dangling ExtResource("' + id + '") in ' + b.kind); });
      self.blockRefs(b, 'SubResource').forEach(function (id) { if (!subIds[id]) problems.push('dangling SubResource("' + id + '") in ' + b.kind); });
    });
    var seen = {};
    this.ext().concat(this.subs()).forEach(function (b) {
      var k = b.kind + ':' + b.attrs.id;
      if (seen[k]) problems.push('duplicate id ' + k);
      seen[k] = true;
    });
    return problems;
  };

  root.Tres = Tres;
  if (typeof module !== 'undefined' && module.exports) module.exports = Tres;
})(typeof window !== 'undefined' ? window : globalThis);
