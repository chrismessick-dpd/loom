/* Loom tests: the harness file (envelope and summary), the merge, name and part number from Signoff
   PL, and sync against a fake GitHub (fake-hub.js, copied from Signoff PL). */
(function () {
  'use strict';
  const R = LM.store, M = LM.model, SG = window.Signoff;
  const out = document.getElementById('out');
  const results = [];
  const NSP = 'loom.test.';
  function clearNs() { Object.keys(localStorage).filter(k => k.indexOf(NSP) === 0).forEach(k => localStorage.removeItem(k)); if (LM.local) LM.local.reset(NSP); }
  R.setNamespace(NSP);

  function eq(a, b, msg) {
    const sa = JSON.stringify(a), sb = JSON.stringify(b);
    if (sa !== sb) throw new Error((msg || 'not equal') + '\n  got:  ' + sa + '\n  want: ' + sb);
  }
  function ok(v, msg) { if (!v) throw new Error(msg || 'expected true'); }
  const tests = [];
  const test = (name, fn) => tests.push({ name, fn });

  function harness(title, extra) {
    const h = M.blank(title);
    Object.assign(h, extra || {});
    return M.normalize(h);
  }
  const stable = v => SG.model.stableStringify(v);

  // ── The local store (assets/local.js, 2026-11-19): harnesses, systems, formboards, and base in IndexedDB ──
  test('local store: localStorage moves in, reads back, and its keys go; only changed documents are written', async () => {
    const ns = 'loom.test-local.', name = LM.local.dbName(ns);
    await new Promise(r => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => r(); });
    LM.local.MAPS.forEach(m => localStorage.removeItem(ns + m));
    const h1 = { id: 'h1', title: 'One', updated: 100 }, h2 = { id: 'h2', title: 'Two', updated: 200 }, s1 = { id: 's1', title: 'Sys', updated: 50 };
    localStorage.setItem(ns + 'harnesses', JSON.stringify({ h1, h2 }));
    localStorage.setItem(ns + 'systems', JSON.stringify({ s1 }));
    let st = new LM.local.Store(ns);
    const info = await st.load();
    eq([info.backend, info.absorbed, Object.keys(st.get('harnesses')).sort(), st.get('systems').s1.title], ['idb', 3, ['h1', 'h2'], 'Sys'], 'everything moved in');
    eq([localStorage.getItem(ns + 'harnesses'), localStorage.getItem(ns + 'systems')], [null, null], 'and the localStorage keys are gone');
    // A page closing writes what isn't written yet to localStorage (the inbox); the next load takes the newer one.
    const map = st.get('harnesses');
    map.h1 = Object.assign({}, map.h1, { title: 'One, edited', updated: 300 });
    st.flushSync('harnesses');
    eq(Object.keys(JSON.parse(localStorage.getItem(ns + 'harnesses'))), ['h1'], 'only the changed document goes to the inbox');
    await st.chain;
    // An older writer's whole map in the inbox: an older copy never replaces a newer one.
    localStorage.setItem(ns + 'harnesses', JSON.stringify({ h1: { id: 'h1', title: 'stale', updated: 150 }, h3: { id: 'h3', title: 'Three', updated: 10 } }));
    if (st.db) st.db.close();
    st = new LM.local.Store(ns);
    await st.load();
    const hs = st.get('harnesses');
    eq([hs.h1.title, hs.h2.title, hs.h3.title, localStorage.getItem(ns + 'harnesses')], ['One, edited', 'Two', 'Three', null], 'newer wins, new ones come in, the inbox goes');
    // A document gone from the map is deleted; one unchanged isn't rewritten.
    delete hs.h3;
    const before = Object.assign({}, st.last.harnesses);
    ok(await st.set('harnesses', hs), 'set');
    eq([Object.keys(st.last.harnesses).sort(), st.last.harnesses.h2 === before.h2], [['h1', 'h2'], true], 'deleted, and the rest kept');
    if (st.db) st.db.close();
    const st2 = new LM.local.Store(ns);
    await st2.load();
    eq(Object.keys(st2.get('harnesses')).sort(), ['h1', 'h2'], 'a new page loads it so');
    if (st2.db) st2.db.close();
    await new Promise(r => { const q = indexedDB.deleteDatabase(name); q.onsuccess = q.onerror = q.onblocked = () => r(); });
  });

  // ── Wire routes (route.js) ──
  const RT = LM.route;
  const A = { x: 0, y: 0, out: 1 }, B = { x: 300, y: 100, in: 1 };
  test('route: v sets the middle runs, and the end runs belong to the terminals', () => {
    eq(RT.corners(A, B, [150]), [{ x: 0, y: 0 }, { x: 150, y: 0 }, { x: 150, y: 100 }, { x: 300, y: 100 }]);
    eq(RT.runs(A, B, [100, 50, 200]).map(r => [r.axis, r.k]), [['h', -1], ['v', 0], ['h', 1], ['v', 2], ['h', -1]]);
    ok(RT.fits(A, B, [150], 20), 'a Z fits');
    ok(!RT.fits(A, B, [10], 20), 'a vertical run inside the stub does not');
    ok(!RT.fits(A, B, [150, 40], 20), 'an even count does not');
    ok(RT.fits(A, { x: 300, y: 0, in: 1 }, [], 20), 'level terminals may be joined straight');
  });
  test('route: a run dragged flush with its neighbor merges, and a bend can be added back', () => {
    eq(RT.tidy(A, B, [100, 50, 100]), [100], 'a level run of no length goes');
    eq(RT.tidy(A, B, [100, 0, 200]), [200], 'a vertical run of no length goes with the level run before it');
    eq(RT.tidy(A, { x: 300, y: 0, in: 1 }, [150]), [], 'a vertical run between level terminals goes');
    const b = RT.addBend(A, B, [150], 2, { x: 220, y: 100 });
    eq(b, { v: [150, 100, 220], k: 1 }, 'a bend in the last run');
    eq(RT.tidy(A, B, b.v), [150], 'an unmoved bend tidies away');
    eq(RT.addBend(A, B, [150], 0, { x: 60, y: 0 }), { v: [60, 0, 150], k: 1 }, 'a bend in the first run');
    eq(RT.addBend(A, B, [150], 1, { x: 150, y: 40 }), { v: [150, 40, 150], k: 2 }, 'a bend in a vertical run');
  });
  test('route: shape rounds the corners and keeps the ends exact', () => {
    const s = RT.shape(A, B, [150], 20), p0 = s.pts[0], z = s.pts[s.pts.length - 1];
    eq([p0.x, p0.y, z.x, z.y], [0, 0, 300, 100]);
    ok(Math.abs(s.S - (300 + 100 - 4 * 20 + Math.PI * 20)) < 0.5, 'length is the runs less the corners plus two quarter circles: ' + s.S);
    ok(s.pts.every(p => Math.abs(Math.hypot(p.nx, p.ny) - 1) < 1e-6), 'unit normals');
    eq([p0.nx, p0.ny], [-0, 1], 'the normal is on the left of travel (down the screen going right)');
  });
  test('route: auto goes round a part in the way and keeps clear of a route laid before it', () => {
    const G = RT.grid({ x0: -100, y0: -200, x1: 400, y1: 300 }, 10);
    const T = { x: 300, y: 0, in: 1 }, wall = { x0: 130, y0: -60, x1: 170, y1: 60 };
    const v = RT.auto(G, A, T, [wall], 20);
    ok(v && v.length >= 3, 'it bends round the wall: ' + JSON.stringify(v));
    const hit = RT.runs(A, T, v).some(r => Math.max(r.a.x, r.b.x) >= wall.x0 && Math.min(r.a.x, r.b.x) <= wall.x1 && Math.max(r.a.y, r.b.y) >= wall.y0 && Math.min(r.a.y, r.b.y) <= wall.y1);
    ok(!hit, 'no run enters the wall');
    RT.occupy(G, A, T, [], 12);   // a trunk about 24 wide along y = 0
    const A2 = { x: 0, y: 10, out: 1 }, T2 = { x: 300, y: 10, in: 1 }, v2 = RT.auto(G, A2, T2, [], 20);
    ok(v2 && v2.length >= 3, 'a second route between the same ends moves off the first: ' + JSON.stringify(v2));
  });

  // ── Routes in the diagram (conn.js) ──
  const inside = (p, q, r) => {
    // Whether the segment p–q passes through the inside of rectangle r (its edges don't count).
    const x0 = r.x + 1, y0 = r.y + 1, x1 = r.x + r.w - 1, y1 = r.y + r.h - 1;
    if (Math.abs(p.y - q.y) < 0.01) return p.y > y0 && p.y < y1 && Math.max(p.x, q.x) > x0 && Math.min(p.x, q.x) < x1;
    return p.x > x0 && p.x < x1 && Math.max(p.y, q.y) > y0 && Math.min(p.y, q.y) < y1;
  };
  test('routes: every wire starts and ends at its pins, and no route runs through a part', () => {
    [LM.demo.harness(), LM.fixtures.fanout(), LM.fixtures.directions()].forEach(h => {
      const Lo = LM.conn.layout(h, M.analyze(h), {});
      h.wires.forEach(w => {
        const p = Lo.wirePath(w), m = /^M([-\d.]+) ([-\d.]+)/.exec(p.d), a = p.ends[0].at;
        ok(m && Math.abs(+m[1] - a.x) < 0.2 && Math.abs(+m[2] - a.y) < 0.2, h.title + ': ' + M.wireName(w) + ' starts at its pin');
      });
      const parts = Lo.items.filter(i => i.kind === 'conn' || i.kind === 'splice');
      Lo.boxes.forEach(b => {
        const P = b.item.path;
        ok(P && P.routed, b.key + ' is routed');
        LM.route.runs(P.route.A, P.route.B, P.route.v).forEach(r => parts.forEach(it => {
          ok(!inside(r.a, r.b, it), h.title + ': ' + b.key + ' runs through ' + (it.n.ref || it.n.id));
        }));
      });
    });
  });
  test('routes: no wire kinks (turns tighter than radius 6) on the demo or the routing checks', () => {
    [LM.demo.harness(), LM.fixtures.fanout(), LM.fixtures.directions()].forEach(h => {
      const Lo = LM.conn.layout(h, M.analyze(h), {});
      h.wires.forEach(w => {
        const ln = Lo.lane(w);
        if (!ln) return;
        // Even samples 2 apart along the wire, then the turn over each 8.
        const P = [];
        for (let s = 0; s <= ln.S; s += 2) { let i = 1; while (i < ln.pts.length - 1 && ln.pts[i].s < s) i++; const a = ln.pts[i - 1], b = ln.pts[i], t = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0; P.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }); }
        for (let i = 2; i < P.length - 2; i++) {
          const a = P[i - 2], o = P[i], c = P[i + 2];
          let t = Math.atan2(c.y - o.y, c.x - o.x) - Math.atan2(o.y - a.y, o.x - a.x);
          while (t > Math.PI) t -= 2 * Math.PI;
          while (t < -Math.PI) t += 2 * Math.PI;
          ok(4 / Math.max(1e-6, Math.abs(t)) >= 6, h.title + ': ' + M.wireName(w) + ' kinks near ' + Math.round(o.x) + ', ' + Math.round(o.y));
        }
      });
    });
  });
  test('routes: a wide route dragged into small steps bends no tighter than its wires can follow', () => {
    // Chris's demo, B1 dragged down 30, up 10, and down 50 within about 100 (2026-11-10).
    const h = LM.demo.harness(), b1 = h.sets.find(s => s.label === 'B1'), key = 'g:' + b1.id;
    const R0 = LM.conn.layout(h, M.analyze(h), {}).boxes.find(x => x.key === key).item.path.route, x1 = R0.A.x + 380;
    h.routes = { [key]: { v: [x1, R0.A.y + 30, x1 + 70, R0.A.y + 20, x1 + 100, R0.B.y + 10, R0.B.x - R0.stub - 10], a: R0.A.side, b: R0.B.side } };
    [h, LM.demo.harness(), LM.fixtures.fanout(), LM.fixtures.directions()].forEach(x => {
      const Lo = LM.conn.layout(x, M.analyze(x), {});
      Lo.boxes.forEach(b => {
        const P = b.item.path, half = P.route.half, pts = P.pts;
        // The turn over each 8 units of the path, as a radius.
        const E = [];
        for (let s = 0; s <= P.S; s += 4) { let i = 1; while (i < pts.length - 1 && pts[i].s < s) i++; const a = pts[i - 1], c = pts[i], t = c.s > a.s ? (s - a.s) / (c.s - a.s) : 0; E.push({ x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t }); }
        for (let i = 2; i < E.length - 2; i++) {
          const a = E[i - 2], o = E[i], c = E[i + 2];
          let t = Math.atan2(c.y - o.y, c.x - o.x) - Math.atan2(o.y - a.y, o.x - a.x);
          while (t > Math.PI) t -= 2 * Math.PI;
          while (t < -Math.PI) t += 2 * Math.PI;
          ok(8 / Math.max(1e-6, Math.abs(t)) >= half, x.title + ': ' + b.key + ' bends tighter than its half-width ' + half + ' near ' + Math.round(o.x) + ', ' + Math.round(o.y));
        }
      });
    });
  });
  test('routes: the harness routes exactly as before the shared engine (golden.js)', () => {
    const got = LM.golden.hashes(LM.golden.run()), want = LM.goldenData;
    Object.keys(want).forEach(k => want[k].forEach((x, i) => eq(got[k] && got[k][i], x, `${k}, step ${i}: routes differ (open tests/golden.html here and on the old code to compare)`)));
  });
  test('routes: a shaped route is kept when its parts move, and Real proportions draws boxes', () => {
    const h = LM.fixtures.fanout(), Lo = LM.conn.layout(h, M.analyze(h), {}), b = Lo.boxes[0], R0 = b.item.path.route;
    const v = R0.v.length ? R0.v.map((x, k) => (k % 2 ? x + 20 : x)) : [R0.A.x + R0.A.out * (R0.stub + 30)];
    h.routes = { [b.key]: { v } };
    const node = h.nodes.find(n => n.id === R0.B.node) || h.nodes.find(n => n.id === R0.A.node);
    h.place['n:' + node.id].y += 20;
    const L2 = LM.conn.layout(h, M.analyze(h), {}), P2 = L2.boxes.find(x => x.key === b.key).item.path;
    eq(P2.route.v, v, 'the middle runs stay where they were shaped');
    ok(P2.route.kept, 'and it says so');
    // A second wire joining a lone one between the same two parts keeps the pair's shape.
    const lone = L2.boxes.find(x => x.kind === 'stack' && x.wires.length === 1 && x.item.path.route.A.pins && x.item.path.route.B.pins);
    if (lone) {
      const R1 = lone.item.path.route, w0 = lone.wires[0], v1 = [R1.A.x + R1.A.out * (R1.stub + 60)];
      h.routes[lone.key] = { v: v1 };
      const a = w0.from, bEnd = w0.to, na = M.node(h, a.node), nb = M.node(h, bEnd.node);
      // On the pins next to the first wire's (a wire to pins further off gets a route of its own).
      const used = (n, p) => h.wires.some(x => (x.from.node === n.id && x.from.pin === p) || (x.to.node === n.id && x.to.pin === p));
      const next = (n, pin) => { const L = M.pinList(n), i = L.indexOf(pin); return [L[i + 1], L[i - 1]].find(p => p != null && !used(n, p)); };
      M.addWire(h, { node: a.node, pin: M.isConn(na) ? next(na, a.pin) : null }, { node: bEnd.node, pin: M.isConn(nb) ? next(nb, bEnd.pin) : null });
      const L4 = LM.conn.layout(h, M.analyze(h), {}), now = L4.boxes.find(x => x.wires.some(y => y.id === w0.id));
      eq(now.key, lone.key, 'the pair keeps its key');
      eq(now.wires.length, 2);
      ok(now.item.path.route.kept, 'and its shape');
    }
    const L3 = LM.conn.layout(h, M.analyze(h), { prop: true });
    ok(L3.boxes.every(x => !x.item.path.routed), 'Real proportions keeps its straight boxes');
  });

  // ── History (history.js) ──
  test('history: a diff names what changed, and layout alone reads as moved on the drawing', () => {
    const D = LM.history, a = harness('Sensor harness', { updated: Date.parse('2030-01-01T10:00:00Z'), updatedBy: 'alice' });
    const b = JSON.parse(JSON.stringify(a)), [p1, p2] = b.nodes.filter(M.isConn);
    p1.x += 40;
    eq(D.diff(a, b).summary, 'moved on the drawing', 'a part only moved');
    p2.pins = 6;
    const w = M.addWire(b, { node: p1.id, pin: '1' }, { node: p2.id, pin: '1' }, { color: 'RD' });
    b.title = 'Sensor harness B';
    const d = D.diff(a, b);
    ok(d.items.some(it => it.part === 'wire' && it.change === 'added' && /P1\.1 → P2\.1/.test(it.name)), 'the new wire, by its ends');
    ok(d.items.some(it => it.part === 'part' && it.change === 'changed' && /pins/.test(it.detail) && /P2/.test(it.name)), 'P2’s pins changed');
    ok(d.items.some(it => it.part === 'harness' && it.name === 'title'), 'the title changed');
    ok(d.items.some(it => it.change === 'moved on the drawing'), 'and P1 moved');
    const c = JSON.parse(JSON.stringify(b)); c.wires.find(x => x.id === w.id).color = 'BU';
    eq(D.diff(b, c).items.map(it => it.part + ':' + it.change + ':' + it.detail), ['wire:changed:color'], 'a wire recolored');
    const e = JSON.parse(JSON.stringify(c)); e.wires = []; M.normalize(e);
    ok(D.diff(c, e).items.some(it => it.part === 'wire' && it.change === 'removed'), 'a wire removed');
    eq(D.diff(null, a).items[0].change, 'added', 'no earlier version: the harness is new');
  });
  test('history: one row per version, by the harness’s own stamp, skipping writes that changed nothing', () => {
    const D = LM.history, v1 = harness('Pump harness', { updated: Date.parse('2030-01-01T10:00:00Z'), updatedBy: 'alice' });
    const v2 = Object.assign(JSON.parse(JSON.stringify(v1)), { title: 'Pump harness 2', updated: Date.parse('2030-01-01T11:00:00Z'), updatedBy: 'bob' });
    const v2b = JSON.parse(JSON.stringify(v2));   // the same harness written again (a summary-only write)
    const rows = D.rows([{ harness: v2b, commit: { sha: 'c3' } }, { harness: v2, commit: { sha: 'c2' } }, { harness: v1, commit: { sha: 'c1' } }]);
    eq(rows.map(r => r.by + ':' + r.commit.sha + ':' + r.summary), ['bob:c2:title changed'], 'one row: bob’s rename, in the version that first had it');
    eq(D.rows([{ harness: v1, commit: { sha: 'c1' } }], { complete: true })[0].summary.indexOf('Made the harness'), 0, 'the first version makes the harness');
  });

  // ── Version tags (vendor/history.js, the engine's; compare.js is Loom's side) ──
  test('version tags: set, renamed, and removed by commit, as records; bad entries ignored', () => {
    const T = LM.compare.tags, v = { commit: 'a1b2c3d4', at: '2030-01-01T10:00:00.000Z' };
    let h = { tags: T.set({}, v, 'EVT build', 'chris') };
    eq(T.list(h).map(t => [t.commit, t.note, t.updatedBy]), [['a1b2c3d4', 'EVT build', 'chris']]);
    const id = T.list(h)[0].id;
    h = { tags: T.set(h, v, 'EVT build, rev B', 'chris') };
    eq([T.list(h).length, T.list(h)[0].id, T.list(h)[0].note], [1, id, 'EVT build, rev B'], 'renaming keeps the tag');
    const bad = { tags: Object.assign({ x: { commit: 'not a sha', note: 'junk' }, y: null }, h.tags) };
    eq(T.list(bad).length, 1, 'a tag without a commit is ignored');
    eq(T.at(h, v.commit).note, 'EVT build, rev B');
    eq(T.list({ tags: T.set(h, v, null, 'chris') }), [], 'removed');
  });
  test('version tags: a version put back keeps the tags the document has now', () => {
    const T = LM.compare.tags, tags = { t1: { id: 't1', commit: 'abcdef1', note: 'Shipped', at: '', updatedAt: '', updatedBy: '' } };
    eq(LM.compare.carry({ title: 'old' }, { tags }).tags, tags, 'an older version gains today’s tags');
    ok(!('tags' in LM.compare.carry({ title: 'old', tags }, { title: 'now' })), 'and loses tags removed since');
    const s = sysFixture().s, older = JSON.parse(JSON.stringify(s));
    s.tags = tags;
    const cur = LM.system.normalize(JSON.parse(JSON.stringify(older)));
    eq(LM.compare.carry(cur, s).tags, tags, 'a system too');
    eq(T.list(LM.compare.carry(cur, s)).length, 1);
  });
  test('version tags: History names a tag change, and a tag-only version is its own row', () => {
    const D = LM.history, a = harness('Pump harness', { updated: Date.parse('2030-01-01T10:00:00Z'), updatedBy: 'alice' });
    const tag = { id: 't1', commit: 'abcdef1', note: 'EVT build', at: '2030-01-01T10:00:00.000Z', updatedAt: '2030-01-02T10:00:00.000Z', updatedBy: 'bob' };
    const b = Object.assign(JSON.parse(JSON.stringify(a)), { tags: { t1: tag }, updated: Date.parse('2030-01-02T10:00:00Z'), updatedBy: 'bob' });
    eq(D.diff(a, b).summary, 'tagged a version “EVT build”');
    eq(D.diff(a, b).items.map(it => it.part + ':' + it.change), ['tag:tagged a version']);
    const c = Object.assign(JSON.parse(JSON.stringify(b)), { title: 'Pump harness B', tags: { t1: Object.assign({}, tag, { note: 'EVT' }) } });
    eq(D.diff(b, c).summary, 'renamed a tag “EVT build” to “EVT” and title changed');
    const d = Object.assign(JSON.parse(JSON.stringify(c)), { tags: undefined });
    eq(D.diff(c, d).summary, 'removed the tag “EVT”');
    const rows = D.rows([{ harness: b, commit: { sha: 'c2' } }, { harness: a, commit: { sha: 'c1' } }]);
    eq(rows.map(r => r.by + ':' + r.summary), ['bob:tagged a version “EVT build”']);
    const s = sysFixture().s, s2 = Object.assign(JSON.parse(JSON.stringify(s)), { tags: { t1: tag } });
    eq(D.sysDiff(s, s2).summary, 'tagged a version “EVT build”', 'a system too');
  });

  // ── The file ──
  test('envelope and unwrap round-trip a harness', () => {
    const h = harness('Sensor harness', { pn: 'DT-2100', rev: 'B', project: 'Smart Thermostat', updated: Date.parse('2026-11-07T10:00:00Z'), updatedBy: 'alice' });
    const doc = R.envelope(h);
    eq(doc.id, h.id);
    eq(doc.meta, { name: 'Sensor harness', number: 'DT-2100', revision: 'B', project: 'Smart Thermostat', deleted: false, updatedAt: '2026-11-07T10:00:00.000Z', updatedBy: 'alice' });
    const back = R.unwrap(JSON.parse(stable(doc)));
    eq(stable(back), stable(h), 'harness survives the file');
    eq(R.unwrap({ id: 'other', harness: h }), null, 'a file whose harness has another id is refused');
  });

  test('the summary describes the harness for Signoff PL', () => {
    const h = LM.demo.harness();
    const doc = R.envelope(h);
    const s = R.summarize(doc);
    eq([s.tool, s.name, s.number, s.project], ['loom', 'Display & Sensor Harness', '2200430-001', 'Zone Controller']);
    eq([s.total, s.reviewed, s.pct], [0, 0, 0], 'a harness has no checks to review');
    eq(s.harness.wires, h.wires.length);
    eq(s.harness.ends, h.nodes.filter(M.isConn).length);
    ok(s.harness.wireMm > 0, 'wire length summed');
  });

  // ── Merge ──
  test('merge: three-way by stamp against the version this copy was synced from', () => {
    const base = harness('A'), key = R.stampKey(base);
    const mine = JSON.parse(JSON.stringify(base)), theirs = JSON.parse(JSON.stringify(base));
    theirs.title = 'Theirs'; theirs.updated = base.updated + 5000; theirs.updatedBy = 'bob';
    const lost = [], merge = R.makeMerge((l, w) => lost.push([l, w]));
    // Untouched here (its stamp is the base), even with bytes the drawing changed: GitHub's.
    mine.place = { 'n:x': { x: 1, y: 2 } };
    eq(merge(R.envelope(mine), R.envelope(theirs), { base: key }).harness.title, 'Theirs');
    // Untouched there: ours, though GitHub's copy differs in bytes.
    mine.title = 'Mine'; mine.updated = base.updated + 1000;
    const keptTheirs = JSON.parse(JSON.stringify(base)); keptTheirs.place = { 'n:y': { x: 9, y: 9 } };
    eq(merge(R.envelope(mine), R.envelope(keptTheirs), { base: key }).harness.title, 'Mine');
    eq(lost.length, 0, 'no copy either way');
    // One stamp on both sides: one version, drawn differently. GitHub's, no copy.
    eq(merge(R.envelope(keptTheirs), R.envelope(base), { base: '' }).harness.place, base.place);
    eq(lost.length, 0);
    // Changed on both: the newer wins and the other comes back to be kept as a copy.
    eq(merge(R.envelope(mine), R.envelope(theirs), { base: key }).harness.title, 'Theirs');
    eq(lost.length, 1);
    const c = R.conflictCopy(R.unwrap(lost[0][0]), R.unwrap(lost[0][1]), 'h', 'Harness');
    eq([c.title, c.conflictOf.id, c.conflictOf.title], ['Mine (conflict copy)', base.id, 'Theirs']);
    ok(c.id !== base.id && !c.syncBase, 'a new document, never synced');
  });
  test('merge: both edited to the same harness is no conflict', () => {
    const a = harness('A');
    const lost = [];
    const merge = R.makeMerge(l => lost.push(l));
    merge(R.envelope(a), JSON.parse(stable(R.envelope(a))), { base: 'something else' });
    eq(lost.length, 0);
  });

  // ── Name and part number from Signoff PL ──
  test('adoptFromPl: a newer PL edit comes over; an older one does not', () => {
    const h = harness('Old name', { pn: 'P-1', identAt: '2026-11-07T10:00:00.000Z' });
    ok(!R.adoptFromPl(h, [{ name: 'PL name', number: 'P-2', identAt: '2026-11-07T09:00:00.000Z' }]), 'older ignored');
    eq([h.title, h.pn], ['Old name', 'P-1']);
    ok(!R.adoptFromPl(h, [{ name: 'PL name', number: 'P-2', identAt: '' }]), 'unstamped ignored');
    ok(R.adoptFromPl(h, [{ name: 'PL name', number: 'P-2', identAt: '2026-11-07T11:00:00.000Z' }, { name: 'Older PL', number: 'P-3', identAt: '2026-11-07T10:30:00.000Z' }]));
    eq([h.title, h.pn, h.identAt], ['PL name', 'P-2', '2026-11-07T11:00:00.000Z']);
    ok(!R.adoptFromPl(h, [{ name: 'PL name', number: 'P-2', identAt: '2026-11-07T11:00:00.000Z' }]), 'the same stamp twice does nothing');
  });
  test('slimPl keeps a PL project\'s live Loom Parts with their place in the tree', () => {
    const doc = { id: 'pl1', slug: 'x', meta: { name: 'Acme Gizmo', clientProject: 'Gizmo' }, nodes: {
      top: { id: 'top', parent: '', kind: 'assembly', name: 'Gizmo' },
      cab: { id: 'cab', parent: 'top', kind: 'assembly', name: 'Harnesses' },
      n1: { id: 'n1', parent: 'cab', kind: 'part', name: 'Main harness', number: 'H-1', source: 'loom', ref: { tool: 'loom', id: 'h1' }, identAt: 'T' },
      n2: { id: 'n2', parent: 'cab', kind: 'part', name: 'Gone', source: 'loom', ref: { tool: 'loom', id: 'h2' }, deleted: true },
      n3: { id: 'n3', parent: 'top', kind: 'part', name: 'Board', source: 'ee', ref: { tool: 'ee', id: 'p1' } } } };
    const s = R.slimPl(doc);
    eq([s.name, s.clientProject], ['Acme Gizmo', 'Gizmo']);
    eq(s.parts, [{ ref: 'h1', node: 'n1', name: 'Main harness', number: 'H-1', identAt: 'T', path: ['Gizmo', 'Harnesses'] }]);
  });

  // ── From Signoff PL: Parts waiting to be started in Loom ──
  const waitDoc = () => ({ id: 'pl1', slug: 'x', meta: { name: 'Acme Gizmo', clientProject: '' }, nodes: {
    top: { id: 'top', parent: '', kind: 'assembly', name: 'Gizmo' },
    w1: { id: 'w1', parent: 'top', kind: 'part', name: 'Pump harness', number: 'H-3', source: 'loom', ref: null },
    w2: { id: 'w2', parent: 'top', kind: 'part', name: 'Gone', source: 'loom', ref: null, deleted: true },
    w3: { id: 'w3', parent: 'top', kind: 'part', name: 'Bought', source: 'purchased', ref: null },
    w4: { id: 'w4', parent: 'top', kind: 'part', name: 'New board', source: 'ee', ref: null } } });
  test('slimPl lists the live Parts waiting for Loom, with the client project PL matches by', () => {
    const s = R.slimPl(waitDoc());
    eq(s.planned, [{ node: 'w1', name: 'Pump harness', number: 'H-3', path: ['Gizmo'] }]);
    eq(s.clientProject, 'Acme Gizmo', 'no client project: the PL project\'s name, as PL\'s tray matches');
  });
  test('waiting and startFromPl: Start makes a harness that names its Part, and the Part leaves the list', () => {
    const pl = R.plIndex([R.slimPl(waitDoc())]);
    eq(pl.planned.map(p => [p.project, p.node, p.projectName, p.clientProject]), [['pl1', 'w1', 'Acme Gizmo', 'Acme Gizmo']]);
    eq(R.waiting(pl, []).length, 1);
    const h = R.startFromPl(harness('Untitled'), pl.planned[0]);
    eq([h.title, h.pn, h.project, h.plPart.project, h.plPart.node], ['Pump harness', 'H-3', 'Acme Gizmo', 'pl1', 'w1']);
    ok(/^\d{4}-\d\d-\d\dT/.test(h.plPart.at), 'stamped with when it was started, for PL’s tie-break');
    eq(R.waiting(pl, [h]), [], 'started: off the list');
    eq(R.waiting(pl, [Object.assign({}, h, { deleted: true })]).length, 1, 'its harness deleted: back on the list');
    const doc = JSON.parse(stable(R.envelope(h)));
    const kept = R.unwrap(doc).plPart;
    eq([kept.project, kept.node], ['pl1', 'w1'], 'the harness keeps it through the file');
    eq(R.summarize(doc).plPart, { project: 'pl1', node: 'w1', at: h.plPart.at }, 'the summary names the Part, for PL to link');
    eq(R.summarize(R.envelope(harness('Plain'))).plPart, undefined, 'a harness not started from PL names none');
  });

  // ── Sync against a fake GitHub ──
  const OWNER = 'acme-test';
  function setup() {
    clearNs();
    localStorage.setItem(NSP + 'repos', JSON.stringify({ owner: OWNER }));
    const hub = new FakeHub();
    hub.makeRepo(OWNER + '/loom_data', { 'README.md': '# data' }, ['alice', 'bob']);
    return hub;
  }
  const opts = hub => ({ token: 'tok-alice', fetch: hub.fetchFor('tok-alice') });
  const file = (hub, id) => JSON.parse(hub.files(OWNER + '/loom_data')['projects/' + id + '.json']);

  test('sync pushes local harnesses as Signoff-shaped files', async () => {
    const hub = setup();
    const h = harness('First', { project: 'Gizmo' });
    const res = await R.sync({ [h.id]: h }, opts(hub));
    eq(res.pushed, 1);
    const f = file(hub, h.id);
    eq([f.id, f.meta.name, f.meta.project, f.summary.tool, f.summary.project], [h.id, 'First', 'Gizmo', 'loom', 'Gizmo']);
    eq(hub.files(OWNER + '/loom_data')['projects/' + h.id + '.json'], stable(f), 'written with stableStringify, as Signoff writes');
    eq(res.login, 'alice');
    eq(R.unsynced(res.store), [], 'nothing left unsynced');
    const again = await R.sync(res.store, opts(hub));
    eq(again.pushed, 0, 'a second sync has nothing to push');
  });

  test('sync: an untouched copy takes another browser\'s edit', async () => {
    const hub = setup();
    const h = harness('Shared');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    const f = file(hub, h.id);
    f.harness.title = 'Renamed by bob'; f.harness.updated += 5000; f.meta.name = 'Renamed by bob';
    hub.push(OWNER + '/loom_data', Object.assign(hub.files(OWNER + '/loom_data'), { ['projects/' + h.id + '.json']: stable(f) }));
    res = await R.sync(res.store, opts(hub));
    eq(res.store[h.id].title, 'Renamed by bob');
    eq(res.conflicts.length, 0);
  });

  test('sync: edits on both sides keep both (newer wins, the other as a conflict copy)', async () => {
    const hub = setup();
    const h = harness('Both');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    const f = file(hub, h.id);
    f.harness.title = 'Theirs'; f.harness.updated = Date.now() + 60000;
    hub.push(OWNER + '/loom_data', Object.assign(hub.files(OWNER + '/loom_data'), { ['projects/' + h.id + '.json']: stable(f) }));
    const mine = res.store[h.id];
    mine.title = 'Mine'; mine.updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    eq(res.store[h.id].title, 'Theirs');
    eq(res.conflicts.map(c => c.title), ['Mine (conflict copy)']);
    // The copy goes up with the next sync.
    const copy = res.conflicts[0];
    res = await R.sync(Object.assign({}, res.store, { [copy.id]: copy }), opts(hub));
    eq(res.pushed, 1);
    eq(file(hub, copy.id).meta.name, 'Mine (conflict copy)');
  });

  test('sync: forget() makes an edit made during a sync merge with the change that sync brought', async () => {
    const hub = setup();
    const h = harness('Racing');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    // Bob changes it; this browser's sync brings his change while the harness is being edited here.
    const f = file(hub, h.id);
    f.harness.title = 'Bob'; f.harness.updated = Date.now() - 60000;
    hub.push(OWNER + '/loom_data', Object.assign(hub.files(OWNER + '/loom_data'), { ['projects/' + h.id + '.json']: stable(f) }));
    const mine = JSON.parse(JSON.stringify(res.store[h.id]));
    res = await R.sync(res.store, opts(hub));
    eq(res.store[h.id].title, 'Bob');
    mine.title = 'Mine, edited during that sync'; mine.updated = Date.now() + 1000;
    R.forget([h.id]);   // what the app does when it keeps such an edit
    res = await R.sync(Object.assign({}, res.store, { [h.id]: mine }), opts(hub));
    eq(res.store[h.id].title, 'Mine, edited during that sync');
    eq(res.conflicts.map(c => c.title), ['Bob (conflict copy)'], 'Bob’s change is kept, not pushed over');
  });

  test('base() is the harness as the last sync left it, for Discard changes', async () => {
    const hub = setup();
    const h = harness('Kept');
    eq(R.base(h.id), null, 'never synced: nothing to go back to');
    const res = await R.sync({ [h.id]: h }, opts(hub));
    const edited = res.store[h.id];
    edited.title = 'Edited here'; edited.updated = Date.now() + 1000;
    eq(R.unsynced({ [h.id]: edited }), [h.id]);
    const b = R.base(h.id);
    eq(b.title, 'Kept');
    eq(R.unsynced({ [h.id]: b }), [], 'the copy counts as synced');
    R.forget([h.id]);
    eq(R.base(h.id), null, 'forget() drops it too');
  });

  test('sync: a deleted harness goes up as a tombstone', async () => {
    const hub = setup();
    const h = harness('Doomed');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    res.store[h.id].deleted = true; res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    const f = file(hub, h.id);
    eq([f.meta.deleted, f.summary.archived], [true, true]);
  });

  test('sync: a file deleted on GitHub drops an untouched local copy', async () => {
    const hub = setup();
    const h = harness('Removed upstream');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    const files = hub.files(OWNER + '/loom_data');
    delete files['projects/' + h.id + '.json'];
    hub.push(OWNER + '/loom_data', files);
    res = await R.sync(res.store, opts(hub));
    eq(res.gone, [h.id]);
    ok(!res.store[h.id]);
  });

  // The guards (2026-11-14: a stale tab wrote false conflict copies of three systems).
  const putFile = (hub, path, doc) => hub.push(OWNER + '/loom_data', Object.assign(hub.files(OWNER + '/loom_data'), { [path]: stable(doc) }));
  test('sync: an unedited copy whose bytes changed (drawn, not edited) takes GitHub’s and writes nothing', async () => {
    const hub = setup();
    const h = harness('Drawn only');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    ok(res.store[h.id].syncBase === R.stampKey(res.store[h.id]), 'each synced copy carries the stamp it came from');
    ok(!('syncBase' in file(hub, h.id).harness), 'and never uploads it');
    const local = res.store[h.id];
    local.place = { 'n:zz': { x: 3, y: 4 } };   // a change no edit stamped
    eq(R.unsynced({ [h.id]: local }), [], 'not an edit: no unsynced dot');
    const head = hub.files(OWNER + '/loom_data')['projects/' + h.id + '.json'];
    res = await R.sync(res.store, opts(hub));
    eq(res.pushed, 0, 'nothing written');
    eq(hub.files(OWNER + '/loom_data')['projects/' + h.id + '.json'], head);
    // And against a newer file from elsewhere: GitHub's, no copy, nothing written.
    const f = file(hub, h.id); f.harness.title = 'Edited elsewhere'; f.harness.updated += 9000; f.meta.name = 'Edited elsewhere';
    putFile(hub, 'projects/' + h.id + '.json', f);
    const stale = res.store[h.id]; stale.place = { 'n:zz': { x: 30, y: 40 } };
    res = await R.sync(res.store, opts(hub));
    eq([res.store[h.id].title, res.conflicts.length, res.pushed], ['Edited elsewhere', 0, 0]);
  });
  test('sync: a stale tab keeps its own base, so another tab’s newer sync never makes its old copy an edit', async () => {
    const hub = setup();
    const h = harness('Two tabs');
    const first = await R.sync({ [h.id]: h }, opts(hub));
    const tabB = JSON.parse(JSON.stringify(first.store));   // tab B, left open
    // Tab A edits and syncs; its bookkeeping in localStorage is now newer than tab B's copy.
    const a = JSON.parse(JSON.stringify(first.store)); a[h.id].title = 'Tab A'; a[h.id].updated = Date.now() + 1000;
    await R.sync(a, opts(hub));
    tabB[h.id].place = { 'n:q': { x: 1, y: 1 } };   // tab B only drew it
    const res = await R.sync(tabB, opts(hub));
    eq([res.store[h.id].title, res.conflicts.length, res.pushed], ['Tab A', 0, 0]);
  });
  test('sync: a copy from before syncBase, stamped before the last sync, counts as unedited', async () => {
    const hub = setup();
    const h = harness('Upgraded');
    const res = await R.sync({ [h.id]: h }, opts(hub));
    const old = res.store[h.id]; delete old.syncBase; old.place = { 'n:p': { x: 5, y: 5 } };
    localStorage.removeItem(NSP + 'base');   // no kept copy to read a base from either
    old.updated = Date.parse(JSON.parse(localStorage.getItem(NSP + 'lastSync')).at) - 1000;   // a fast fake sync can end in the same ms
    eq(R.edited('harness', old), false);
    old.updated = Date.now() + 5000;
    eq(R.edited('harness', old), true, 'stamped after it: an edit');
  });
  test('sync: a file deleted on GitHub drops a copy that was only drawn, never pushes it back', async () => {
    const hub = setup();
    const h = harness('Removed, drawn here');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    res.store[h.id].place = { 'n:d': { x: 1, y: 1 } };
    const files = hub.files(OWNER + '/loom_data');
    delete files['projects/' + h.id + '.json'];
    hub.push(OWNER + '/loom_data', files);
    res = await R.sync(res.store, opts(hub));
    eq(res.gone, [h.id]);
    ok(!hub.files(OWNER + '/loom_data')['projects/' + h.id + '.json'], 'not written back');
  });
  test('sync: an edit made while a sync pushed it sits on what went up, so the next sync makes no copy', async () => {
    const hub = setup();
    const h = harness('During');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    const mine = res.store[h.id]; mine.title = 'Edit 1'; mine.updated = Date.now() + 1000;
    const snap = R.stampKey(mine);
    res = await R.sync({ [h.id]: mine }, opts(hub));
    // The app keeps a later edit (keepEdited in app.js): its base moves to what went up.
    const later = JSON.parse(JSON.stringify(mine)); later.title = 'Edit 2'; later.updated = Date.now() + 2000;
    eq(R.stampKey(res.store[h.id]), snap, 'the sync took this copy as it was');
    later.syncBase = res.store[h.id].syncBase;
    res = await R.sync({ [h.id]: later }, opts(hub));
    eq([res.store[h.id].title, res.conflicts.length], ['Edit 2', 0]);
  });

  test('sync reads Signoff PL: projects, Loom Parts, and a newer name from PL', async () => {
    const hub = setup();
    const h = harness('Loom name', { pn: 'H-1', identAt: '2026-11-07T10:00:00.000Z', project: 'Gizmo' });
    const pl = { schema: 1, id: 'pl9', slug: 'gizmo', meta: { name: 'Acme Gizmo', clientProject: 'Gizmo' }, nodes: {
      a: { id: 'a', parent: '', kind: 'assembly', name: 'Gizmo' },
      n: { id: 'n', parent: 'a', kind: 'part', name: 'Name from PL', number: 'H-1A', source: 'loom', ref: { tool: 'loom', id: h.id }, identAt: '2026-11-07T12:00:00.000Z' } } };
    hub.makeRepo(OWNER + '/signoff_pl_data', { ['projects/pl9.json']: stable(pl) }, ['alice']);
    const res = await R.sync({ [h.id]: h }, opts(hub));
    eq(res.adopted, [h.id]);
    eq([res.store[h.id].title, res.store[h.id].pn], ['Name from PL', 'H-1A']);
    eq(file(hub, h.id).summary.identAt, '2026-11-07T12:00:00.000Z', 'the adopted stamp goes up, so PL sees no newer edit');
    eq(res.pl.projects, [{ id: 'pl9', slug: 'gizmo', name: 'Acme Gizmo', clientProject: 'Gizmo' }]);
    eq(res.pl.links[h.id][0].path, ['Gizmo']);
  });

  test('sync reads waiting Parts from PL, even past a cache from before they were kept', async () => {
    const hub = setup();
    hub.makeRepo(OWNER + '/signoff_pl_data', { ['projects/pl1.json']: stable(waitDoc()) }, ['alice']);
    let res = await R.sync({}, opts(hub));
    eq(res.pl.planned.map(p => p.node), ['w1']);
    // A browser that cached PL before planned Parts were kept: the slim doc by sha, with no version.
    const key = NSP + 'plCache', cached = JSON.parse(localStorage.getItem(key));
    eq(cached.v, 2, 'the cache carries its shape version');
    const old = {};
    Object.keys(cached.files).forEach(p => { const d = Object.assign({}, cached.files[p].doc); delete d.planned; old[p] = { sha: cached.files[p].sha, doc: d }; });
    localStorage.setItem(key, JSON.stringify(old));
    res = await R.sync(res.store, opts(hub));
    eq(res.pl.planned.map(p => p.node), ['w1'], 'an old cache is read again, not trusted');
  });

  test('sync: a conflict copy of a harness started from PL names no PL Part', async () => {
    const hub = setup();
    const h = harness('Started', { plPart: { project: 'pl1', node: 'w1', at: '2026-11-08T10:00:00.000Z' } });
    let res = await R.sync({ [h.id]: h }, opts(hub));
    const f = file(hub, h.id);
    f.harness.title = 'Theirs'; f.harness.updated = Date.now() + 60000;
    hub.push(OWNER + '/loom_data', Object.assign(hub.files(OWNER + '/loom_data'), { ['projects/' + h.id + '.json']: stable(f) }));
    const mine = res.store[h.id];
    mine.title = 'Mine'; mine.updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    eq(res.store[h.id].plPart.node, 'w1', 'the winner keeps the link');
    eq(res.conflicts.map(c => [c.title, c.plPart]), [['Mine (conflict copy)', undefined]], 'the copy drops it');
  });

  test('sync without access to PL still syncs harnesses', async () => {
    const hub = setup();
    const h = harness('No PL');
    const res = await R.sync({ [h.id]: h }, opts(hub));
    eq(res.pushed, 1);
  });

  // ── Shared harnesses (signoff_pl/docs/sharing.md): review-loom-<slug> repos and the shared map ──
  function shareOnHub(hub, id, name) {
    // What Signoff PL's share does: the file moves into its own repo, and loom_data's roster records it.
    const full = OWNER + '/review-loom-' + name;
    const files = hub.files(OWNER + '/loom_data'), text = files['projects/' + id + '.json'];
    hub.makeRepo(full, { 'README.md': '#', ['projects/' + id + '.json']: text }, ['alice', 'cat']);
    delete files['projects/' + id + '.json'];
    const roster = SG.model.mergeRosters(SG.model.emptyRoster(), JSON.parse(files['users.json'] || 'null'));
    roster.shared[id] = { id, repo: full, name, updatedAt: '2026-11-07T12:00:00.000Z', updatedBy: 'alice' };
    roster.users.cat = { login: 'cat', name: 'Cat', role: 'contractor', projects: [id], updatedAt: '2026-11-07T12:00:00.000Z', updatedBy: 'alice' };
    files['users.json'] = stable(roster);
    hub.push(OWNER + '/loom_data', files);
    return full;
  }
  test('sync: a harness shared into its own repo syncs there, and is never pushed back to loom_data', async () => {
    const hub = setup();
    const h = harness('Shared one', { project: 'Gizmo' }), k = harness('Kept inside');
    let res = await R.sync({ [h.id]: h, [k.id]: k }, opts(hub));
    const full = shareOnHub(hub, h.id, 'shared-one');
    res = await R.sync(res.store, opts(hub));
    eq(res.access, 'fte');
    eq([res.homes[h.id], res.homes[k.id]], [full, OWNER + '/loom_data'], 'each harness knows its repo');
    ok(!hub.files(OWNER + '/loom_data')['projects/' + h.id + '.json'], 'the data repo does not get the shared harness back');
    ok(R.isShared(h.id) && !R.isShared(k.id), 'the store says which are shared');
    // An edit here goes to the shared repo.
    res.store[h.id].title = 'Edited by alice'; res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    eq(JSON.parse(hub.files(full)['projects/' + h.id + '.json']).meta.name, 'Edited by alice');
    ok(!hub.files(OWNER + '/loom_data')['projects/' + h.id + '.json'], '…and still not to loom_data');
    // A file planted in the shared repo under another id is ignored.
    const planted = hub.files(full); planted['projects/' + k.id + '.json'] = planted['projects/' + h.id + '.json'].replace(h.id, k.id);
    hub.push(full, planted);
    res = await R.sync(res.store, opts(hub));
    eq(res.store[k.id].title, 'Kept inside', 'a shared repo only counts for the harness the shared map puts there');
  });

  // The drawing for Signoff PL: a stub renderer (app.js draws the real PNG on a canvas).
  function stubThumb() {
    const t = { drawn: 0 };
    t.svg = h => { const s = h.wires.map(w => w.id + w.color).join(','); return { svg: '<svg>' + s + '</svg>', dark: '<svg dark>' + s + '</svg>', w: 400, h: 100 }; };
    t.png = d => { t.drawn++; return Promise.resolve({ bytes: new TextEncoder().encode('PNG ' + d.svg), type: 'image/png', w: 800, h: 200 }); };
    return t;
  }
  test('sync stores a harness drawing for Signoff PL in the repo the harness lives in', async () => {
    const hub = setup(), thumb = stubThumb();
    const h = harness('Drawn'), bare = harness('No wires yet');
    M.addWire(h, { node: h.nodes[0].id, pin: '1' }, { node: h.nodes[1].id, pin: '1' });
    const o = Object.assign(opts(hub), { thumb });
    let res = await R.sync({ [h.id]: h, [bare.id]: bare }, o);
    const D = OWNER + '/loom_data', dir = 'drawing/' + h.id + '/preview/';
    let files = hub.files(D);
    ok(files[dir + 'diagram.png'] && files[dir + 'diagram-dark.png'], 'the picture is stored, light and dark');
    const text = v => (typeof v === 'string' ? v : new TextDecoder().decode(v));
    const index = JSON.parse(text(files[dir + 'index.json']));
    eq(stable([index.tool, index.id, index.hero, index.images]), stable(['loom', h.id, 'diagram', [{ key: 'diagram', file: 'diagram.png', type: 'image/png', w: 800, h: 200 }, { key: 'diagram-dark', file: 'diagram-dark.png', type: 'image/png', w: 800, h: 200 }]]));
    ok(!files['drawing/' + bare.id + '/preview/index.json'], 'a harness with no wires has no drawing');
    eq([thumb.drawn, res.errors.length], [2, 0], 'drawn twice: light and dark');
    // Unchanged: not drawn again, nothing pushed.
    res = await R.sync(res.store, o);
    eq([thumb.drawn, res.pushed], [2, 0]);
    // A changed diagram is drawn again.
    res.store[h.id].wires[0].color = 'RD'; res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, o);
    eq(thumb.drawn, 4);
    // Shared into its own repo: the drawing goes there too (PL only reads it next to the harness).
    const full = shareOnHub(hub, h.id, 'drawn');
    res = await R.sync(res.store, o);
    ok(hub.files(full)[dir + 'index.json'], 'drawn into the shared repo');
    // No wires left: its drawing goes.
    res.store[h.id].wires = []; res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, o);
    ok(!hub.files(full)[dir + 'index.json'] && !hub.files(full)[dir + 'diagram.png'] && !hub.files(full)[dir + 'diagram-dark.png'], 'removed with the last wire');
  });

  test('sync: a drawing that can’t be stored is reported and never fails the sync', async () => {
    const hub = setup(), thumb = stubThumb();
    thumb.png = () => Promise.resolve(null);
    const h = harness('Undrawable');
    M.addWire(h, { node: h.nodes[0].id, pin: '1' }, { node: h.nodes[1].id, pin: '1' });
    const res = await R.sync({ [h.id]: h }, Object.assign(opts(hub), { thumb }));
    eq(res.pushed, 1, 'the harness still went up');
    eq(res.errors.length, 1);
    ok(/drawing for Signoff PL/.test(res.errors[0].message), res.errors[0].message);
  });

  test('sync: a contractor gets only the harnesses shared with them, and their edits reach the FTE', async () => {
    const hub = setup();
    const h = harness('For the client', { project: 'Gizmo' }), k = harness('Internal');
    let res = await R.sync({ [h.id]: h, [k.id]: k }, opts(hub));
    const full = shareOnHub(hub, h.id, 'for-the-client');
    // Cat's browser: nothing yet, no access to loom_data.
    clearNs();
    localStorage.setItem(NSP + 'repos', JSON.stringify({ owner: OWNER }));
    const cat = { token: 'tok-cat', fetch: hub.fetchFor('tok-cat') };
    let cres = await R.sync({}, cat);
    eq(cres.access, 'contractor');
    eq(Object.keys(cres.store), [h.id], 'only the shared harness');
    eq(cres.errors, []);
    cres.store[h.id].title = 'Cat was here'; cres.store[h.id].updated = Date.now() + 1000;
    cres = await R.sync(cres.store, cat);
    eq(cres.pushed, 1);
    // Alice's browser again.
    clearNs();
    localStorage.setItem(NSP + 'repos', JSON.stringify({ owner: OWNER }));
    res = await R.sync({}, opts(hub));
    eq([res.store[h.id].title, res.store[k.id].title], ['Cat was here', 'Internal'], 'the FTE sees both, with the contractor’s edit');
    // Cat loses access: her untouched copy goes at her next sync.
    hub.repos[full].collaborators = ['alice'];
    clearNs();
    localStorage.setItem(NSP + 'repos', JSON.stringify({ owner: OWNER }));
    cres = await R.sync(cres.store, cat);
    eq([cres.access, cres.dropped], ['contractor', [h.id]], 'with nothing shared any more, her untouched copy is dropped (no error: she can still create a project)');
  });

  test('sync: someone who can’t open the data repo and has nothing shared syncs nothing, and keeps their harnesses', async () => {
    clearNs();
    localStorage.setItem(NSP + 'repos', JSON.stringify({ owner: OWNER }));
    const hub = new FakeHub();
    const x = harness('Made offline');
    const res = await R.sync({ [x.id]: x }, opts(hub));
    eq([res.access, Object.keys(res.store), res.dropped], ['contractor', [], []]);
    ok(res.errors.length === 1 && /kept only in this browser/.test(res.errors[0].message), 'it says the harness stays here: ' + JSON.stringify(res.errors));
  });

  // ── Customer projects (docs/projects.md): loom-project-<slug> repos ──
  function projectOnHub(hub, name, members) {
    const slug = R.projectSlug(name), full = OWNER + '/loom-project-' + slug;
    hub.makeRepo(full, { 'README.md': '#', 'project.json': stable({ schema: 1, name, slug, createdAt: '2026-12-14T00:00:00.000Z', createdBy: 'alice' }) }, members || ['alice', 'cat']);
    return full;
  }
  const asCat = hub => { clearNs(); localStorage.setItem(NSP + 'repos', JSON.stringify({ owner: OWNER })); return { token: 'tok-cat', fetch: hub.fetchFor('tok-cat') }; };
  const D = OWNER + '/loom_data';

  test('projects: slugs and matching a Project field', () => {
    eq([R.projectSlug('Gizmo Works'), R.projectSlug('  Café / Ünit 2 '), R.projectSlug('!!!')], ['gizmo-works', 'cafe-unit-2', '']);
    const list = [{ name: 'Gizmo Works', slug: 'gizmo-works', repo: 'o/loom-project-gizmo-works' }];
    eq([!!R.projectNamed(list, 'gizmo works'), !!R.projectNamed(list, 'Gizmo-Works'), !!R.projectNamed(list, 'Gizmo'), !!R.projectNamed(list, '')], [true, true, false, false]);
  });

  test('projects: a harness whose Project names a project moves into it: written, read back, then gone from loom_data', async () => {
    const hub = setup();
    const full = projectOnHub(hub, 'Gizmo Works');
    const h = harness('Pump lead', { project: 'Other client' }), k = harness('Stays');
    let res = await R.sync({ [h.id]: h, [k.id]: k }, opts(hub));
    eq(res.projects.map(p => [p.name, p.repo]), [['Gizmo Works', full]], 'the project is found and named from its project.json');
    eq(res.homes[h.id], D, 'a Project matching no project stays in loom_data');
    res.store[h.id].project = 'gizmo works'; res.store[h.id].projectAt = new Date().toISOString(); res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    eq([res.homes[h.id], res.homes[k.id]], [full, D]);
    ok(hub.files(full)['projects/' + h.id + '.json'], 'written into the project');
    ok(!hub.files(D)['projects/' + h.id + '.json'], '…and its loom_data copy is gone');
    eq(res.moves.map(m => [m.id, m.from, m.to]), [[h.id, D, full]]);
    eq([R.projectOf(h.id).name, R.projectOf(k.id), R.isShared(h.id)], ['Gizmo Works', null, false]);
    const again = await R.sync(res.store, opts(hub));
    eq([again.pushed, again.moves.length, again.homes[h.id]], [0, 0, full], 'a second sync has nothing to do');
  });

  test('projects: when the project can’t be written, the loom_data copy stays and holds the edit', async () => {
    const hub = setup();
    const full = projectOnHub(hub, 'Gizmo Works');
    const h = harness('Pump lead');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    hub.refuse = { [full]: true };
    res.store[h.id].project = 'Gizmo Works'; res.store[h.id].projectAt = new Date().toISOString(); res.store[h.id].title = 'Renamed'; res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    const kept = JSON.parse(hub.files(D)['projects/' + h.id + '.json']);
    eq([kept.meta.name, kept.meta.project, res.homes[h.id], res.moves.length], ['Renamed', 'Gizmo Works', D, 0]);
    ok(!hub.files(full)['projects/' + h.id + '.json'] && res.errors.length >= 1, 'the failure is reported');
    // Writable again: the next sync finishes the move.
    hub.refuse = null;
    res = await R.sync(res.store, opts(hub));
    ok(hub.files(full)['projects/' + h.id + '.json'] && !hub.files(D)['projects/' + h.id + '.json'], 'moved at the next sync');
  });

  test('projects: a loom_data copy left behind is removed, never read over the project’s; one written after the move is kept as a conflict copy', async () => {
    const hub = setup();
    const full = projectOnHub(hub, 'Gizmo Works');
    const h = harness('Pump lead');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    const moved = JSON.parse(hub.files(D)['projects/' + h.id + '.json']);   // what a failed delete would leave
    res.store[h.id].project = 'Gizmo Works'; res.store[h.id].projectAt = new Date().toISOString(); res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    const leftover = JSON.parse(hub.files(full)['projects/' + h.id + '.json']);
    eq(leftover.harness.movedFrom, { repo: D, stamp: R.stampKey(res.store[h.id]) }, 'the moved copy says where from and as which version');
    // 1. The version that moved turns up again in loom_data (a delete that failed): removed, no copy.
    const same = JSON.parse(JSON.stringify(leftover)); delete same.harness.movedFrom;
    hub.push(D, Object.assign(hub.files(D), { ['projects/' + h.id + '.json']: stable(same) }));
    res = await R.sync(res.store, opts(hub));
    eq([res.store[h.id].title, !!hub.files(D)['projects/' + h.id + '.json'], res.conflicts.length], ['Pump lead', false, 0]);
    // 2. Another version there (a browser that missed the move wrote it): kept as a conflict copy, then removed.
    moved.harness.title = 'Edited elsewhere'; moved.harness.updated = Date.now() + 5000; moved.harness.updatedBy = 'bob';
    hub.push(D, Object.assign(hub.files(D), { ['projects/' + h.id + '.json']: stable(moved) }));
    res = await R.sync(res.store, opts(hub));
    eq([res.store[h.id].title, !!hub.files(D)['projects/' + h.id + '.json']], ['Pump lead', false]);
    eq(res.conflicts.map(c => c.title), ['Edited elsewhere (conflict copy)']);
  });

  test('projects: a Project that already named the client moves nothing when someone makes that project; set on purpose, it does', async () => {
    const hub = setup();
    const h = harness('Old lead', { project: 'Gizmo Works' }), early = harness('Earlier', { project: 'Gizmo Works', projectAt: '2026-12-01T00:00:00.000Z' });
    let res = await R.sync({ [h.id]: h, [early.id]: early }, opts(hub));
    const full = projectOnHub(hub, 'Gizmo Works');   // made 2026-12-14, after both were filed
    res = await R.sync(res.store, opts(hub));
    eq([res.homes[h.id], res.homes[early.id], res.moves.length], [D, D, 0], 'neither moves on its own');
    ok(hub.files(D)['projects/' + h.id + '.json'] && !hub.files(full)['projects/' + h.id + '.json'], 'still in loom_data only');
    res.store[h.id].projectAt = new Date().toISOString(); res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    eq([res.homes[h.id], res.homes[early.id]], [full, D], 'filed on purpose: it moves');
  });

  test('projects: a browser that missed a move follows it, and its edit is kept (never written back to loom_data)', async () => {
    const NSB = 'loom.testB.';
    const clearB = () => Object.keys(localStorage).filter(k => k.indexOf(NSB) === 0).forEach(k => localStorage.removeItem(k));
    try {
      const hub = setup();
      const full = projectOnHub(hub, 'Gizmo Works');
      const h = harness('Shared lead');
      const a = (await R.sync({ [h.id]: h }, opts(hub))).store;
      // Browser B syncs it too.
      R.setNamespace(NSB); clearB(); if (LM.local) LM.local.reset(NSB);
      localStorage.setItem(NSB + 'repos', JSON.stringify({ owner: OWNER }));
      const b = (await R.sync({}, opts(hub))).store;
      // A files it in the project.
      R.setNamespace(NSP);
      a[h.id].project = 'Gizmo Works'; a[h.id].projectAt = new Date().toISOString(); a[h.id].updated = Date.now() + 1000;
      let ra = await R.sync(a, opts(hub));
      eq(ra.homes[h.id], full);
      // B, which missed it, edits and syncs.
      R.setNamespace(NSB);
      b[h.id].title = 'Edited by B'; b[h.id].updated = Date.now() + 5000;
      const rb = await R.sync(b, opts(hub));
      eq([rb.homes[h.id], rb.store[h.id].title], [full, 'Edited by B'], 'B follows the move');
      ok(!hub.files(D)['projects/' + h.id + '.json'], 'nothing written back to loom_data');
      eq(JSON.parse(hub.files(full)['projects/' + h.id + '.json']).meta.name, 'Edited by B', 'the newer edit is the project’s copy');
      eq(rb.conflicts.length, 1, 'and A’s version is kept as a conflict copy');
      // A again: one live copy, B's edit.
      R.setNamespace(NSP);
      ra = await R.sync(ra.store, opts(hub));
      eq([ra.store[h.id].title, ra.homes[h.id]], ['Edited by B', full]);
    } finally { R.setNamespace(NSP); clearB(); if (LM.local) LM.local.reset(NSB); }
  });

  test('projects: a contractor’s harness goes into their project, moves between projects, and reaches the FTE', async () => {
    const hub = setup();
    const a = projectOnHub(hub, 'Gizmo Works'), b = projectOnHub(hub, 'Widget Co');
    const cat = asCat(hub);
    const h = harness('From a file', { project: 'Gizmo Works' }), loose = harness('No project yet');
    let cres = await R.sync({ [h.id]: h, [loose.id]: loose }, cat);
    eq([cres.access, cres.homes[h.id], cres.homes[loose.id]], ['contractor', a, undefined]);
    ok(hub.files(a)['projects/' + h.id + '.json'], 'written into the project');
    ok(cres.errors.some(e => /kept only in this browser/.test(e.message)), 'the one with no project stays here, and says so');
    // Moved to the other project.
    cres.store[h.id].project = 'Widget Co'; cres.store[h.id].projectAt = new Date().toISOString(); cres.store[h.id].updated = Date.now() + 1000;
    cres = await R.sync(cres.store, cat);
    eq([cres.homes[h.id], !!hub.files(b)['projects/' + h.id + '.json'], !!hub.files(a)['projects/' + h.id + '.json']], [b, true, false]);
    // A name matching no project the contractor can open keeps it where it is.
    cres.store[h.id].project = 'Nobody'; cres.store[h.id].updated = Date.now() + 2000;
    cres = await R.sync(cres.store, cat);
    eq(cres.homes[h.id], b);
    // Alice's browser: she sees it in the project.
    clearNs();
    localStorage.setItem(NSP + 'repos', JSON.stringify({ owner: OWNER }));
    const res = await R.sync({}, opts(hub));
    eq([res.store[h.id].title, res.homes[h.id]], ['From a file', b]);
  });

  test('projects: a harness in a shared review-loom repo stays there', async () => {
    const hub = setup();
    projectOnHub(hub, 'Gizmo Works');
    const h = harness('Shared one');
    let res = await R.sync({ [h.id]: h }, opts(hub));
    const full = shareOnHub(hub, h.id, 'shared-one');
    res = await R.sync(res.store, opts(hub));
    res.store[h.id].project = 'Gizmo Works'; res.store[h.id].projectAt = new Date().toISOString(); res.store[h.id].updated = Date.now() + 1000;
    res = await R.sync(res.store, opts(hub));
    eq([res.homes[h.id], res.moves.length], [full, 0]);
  });

  test('projects: New project calls the Worker, then accepts the invitation', async () => {
    clearNs();
    localStorage.setItem(NSP + 'repos', JSON.stringify({ owner: OWNER }));
    const hub = new FakeHub(), W = 'https://worker.test', calls = [];
    const gh = hub.fetchFor('tok-cat');
    const f = async (url, o) => {
      if (url.indexOf(W) !== 0) return gh(url, o);
      const body = JSON.parse(o.body), route = url.slice(W.length);
      calls.push(route + ' ' + body.access_token);
      const reply = (status, data) => ({ ok: status < 300, status, json: async () => data });
      if (route === '/projects') {
        if (body.name === 'Taken') return reply(409, { error: 'exists', error_description: 'There is already a project named like that.' });
        const slug = R.projectSlug(body.name), full = OWNER + '/loom-project-' + slug;
        hub.makeRepo(full, { 'project.json': stable({ schema: 1, name: body.name, slug }) }, [OWNER]);
        hub.repos[full].invitations.push({ id: 77, login: 'cat' });
        return reply(201, { login: 'cat', project: { name: body.name, slug, repo: full, createdBy: 'cat' }, invited: ['cat'], notInvited: [] });
      }
      if (route === '/invitations') return reply(200, { login: 'cat', invitations: [{ id: 77, repo: OWNER + '/loom-project-gizmo-works' }] });
      return reply(404, {});
    };
    const made = await R.createProject('Gizmo Works', { token: 'tok-cat', fetch: f, worker: W });
    eq([made.project.repo, made.accepted, calls], [OWNER + '/loom-project-gizmo-works', true, ['/projects tok-cat', '/invitations tok-cat']]);
    ok(hub.repos[made.project.repo].collaborators.includes('cat'), 'the invitation was accepted');
    eq(R.projects().map(p => p.name), ['Gizmo Works'], 'listed at once, before a sync');
    const err = await R.createProject('Taken', { token: 'tok-cat', fetch: f, worker: W }).catch(e => e);
    eq([err.code, err.status], ['exists', 409]);
  });

  // ── Copy and paste parts ──
  test('a pasted part is an exact copy without wires, under the next designator of its prefix', () => {
    const h = harness('Copy test');
    const [a, b] = h.nodes;
    a.ref = 'J6'; a.name = 'Main board'; a.pinLabels = { 1: 'VCC', 2: 'GND' }; a.faceView = 'both';
    M.addWire(h, { node: a.id, pin: '1' }, { node: b.id, pin: '1' });
    const sp = M.addNode(h, 'splice', 0, 0);
    sp.ports = { l: [h.wires[0].id], r: [] };
    const wires = h.wires.length, segs = h.segments.length;
    const c = M.copyPart(a), n = M.pastePart(h, c);
    ok(n.id && n.id !== a.id, 'a new id');
    eq(n.ref, 'J7');
    const strip = x => { const o = JSON.parse(JSON.stringify(x)); delete o.id; delete o.ref; return o; };
    eq(strip(n), strip(a), 'everything else is the same');
    eq([h.wires.length, h.segments.length], [wires, segs], 'no wires or segments added');
    ok(!h.wires.some(w => w.from.node === n.id || w.to.node === n.id), 'nothing wired to the copy');
    eq(M.pastePart(h, c).ref, 'J8', 'pasting again takes the next one');
    const s2 = M.pastePart(h, M.copyPart(sp));
    eq(s2.ref, 'S2'); ok(!s2.ports, "a splice's port order names wires and goes");
    eq(M.copyPart(h.wires[0]), null);
  });

  // ── Wire sets ──
  // Deleting a set never deletes what's inside it (Chris): a bundle holding a cable and a second
  // bundle leaves the cable and that bundle, with their wires and their own sets.
  test('deleting a set keeps the sets inside it', () => {
    const h = LM.demo.harness(), L = l => h.sets.find(s => s.label === l);
    const loose = h.wires.filter(w => !h.sets.some(s => s.wires.includes(w.id))).map(w => w.id);
    const b2 = M.makeSet(h, M.wiresIn(h, L('TP2')).concat(loose.slice(0, 2)), { bundle: true });
    const top = M.makeSet(h, M.wiresIn(h, L('C1')).concat(M.wiresIn(h, b2)), { bundle: true });
    ok(b2 && top, 'made the bundles');
    eq(top.sets.map(id => M.set(h, id).label).sort(), ['B2', 'C1'], 'the cable and the bundle sit inside the new bundle');
    const before = h.sets.filter(s => s !== top).map(s => [s.label, M.wiresIn(h, s).slice().sort()]);
    M.dissolveSet(h, top.id);
    M.tidySets(h);
    ok(!M.set(h, top.id), 'the bundle is gone');
    eq(h.sets.map(s => [s.label, M.wiresIn(h, s).slice().sort()]), before, 'every other set stays, with the same wires');
    ok(!M.parentOf(h, L('C1').id) && !M.parentOf(h, b2.id), 'the cable and the inner bundle are now outermost');
    eq(M.set(h, b2.id).sets.map(id => M.set(h, id).label), ['TP2'], 'the inner bundle keeps its own set');
    ok(L('C1').cable && M.set(h, b2.id).bundle, 'they keep what they are');
  });

  // Tables (Chris, 2026-11-11): counts change without losing the text that stays, the columns'
  // shares still sum to 1, and a row grows to its most wrapped cell.
  test('table: rows and columns change, keeping text and column shares', () => {
    const h = LM.demo.harness(), c = M.addTable(h, { kind: 'table', node: null, x: 0, y: 0 });
    eq([c.table.cells.length, c.table.cols.length, c.ref], [2, 2, 'T1'], 'a new table is 2 by 2');
    c.table.cells[1][1] = 'kept'; c.table.cols = [0.25, 0.75];
    M.sizeTable(c, 3, 3);
    eq(c.table.cells.map(r => r.length), [3, 3, 3], 'three rows of three');
    eq(c.table.cells[1][1], 'kept', 'text stays');
    ok(Math.abs(c.table.cols.reduce((a, b) => a + b, 0) - 1) < 1e-9, 'shares sum to 1');
    ok(c.table.cols[1] > c.table.cols[0], 'the old columns keep their proportions');
    M.sizeTable(c, 1, 1);
    eq(c.table.cells, [['']], 'shrinking drops the last rows and columns');
    eq(c.table.cols, [1], 'one column has it all');
    M.tidyNotes(h);
    ok(M.note(h, c.id), 'a table stays through tidyNotes');
  });
  test('table: text wraps in its column, a long word breaks, and rows grow to fit', () => {
    const C = LM.conn;
    ok(C.wrapCell('a b c d e f g h i j k l m n o p', 40).length > 1, 'words wrap');
    const long = C.wrapCell('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 60);
    ok(long.length > 1 && long.join('') === 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 'a long word breaks without losing characters');
    eq(C.wrapCell('one' + String.fromCharCode(10) + 'two', 200), ['one', 'two'], 'line breaks stay');
    const h = LM.demo.harness(), c = M.addTable(h, { kind: 'table', node: null, x: 0, y: 0 });
    const g0 = C.layout(h, M.analyze(h)).tableGeom(c);
    c.table.cells[0][1] = 'a much longer piece of text that has to wrap over several lines';
    const g1 = C.layout(h, M.analyze(h)).tableGeom(c);
    ok(g1.rows[0].h > g0.rows[0].h && g1.rows[1].h === g0.rows[1].h, 'only the wrapped row grows');
    c.table.minH = g1.h + 40;
    const g2 = C.layout(h, M.analyze(h)).tableGeom(c);
    ok(Math.abs(g2.h - (g1.h + 40)) < 1e-6, 'a least height from the corner shares out over the rows');
  });

  // ── Systems (assets/system.js, docs/system.md) ──
  function sysFixture() {
    const Y = LM.system, s = Y.blank('Gizmo');
    const a = Y.addDrawn(s, 'board', { x: 0, y: 0 }), d = Y.addDrawn(s, 'device', { x: 120, y: 0 });
    a.conns.length = 0;
    const c = { id: 'c1', ref: 'J1', pins: [{ pin: '1', net: 'VIN', label: 'VIN' }, { pin: '2', net: 'GND', label: 'GND' }], x: 80, y: 4, side: 'top', used: true, fn: 'Fan', placed: 'hand' };
    a.conns.push(c);
    const h = harness('Fan cable', { pn: '2200100-001' });
    return { Y, s, a, d, c, h, get: id => (id === h.id ? h : null) };
  }
  // ── Connections: one engine for harness wires and system cables (connect.js) ──
  test('connect: a straight route lifts from the grab to the far corner, and a drag keeps an odd shape', () => {
    const CN = LM.connect, R0 = { A: { x: 0, y: 0, out: 1 }, B: { x: 400, y: 0, in: 1 }, v: [], stub: 23, half: 3, r: 13 };
    const st = CN.grab(CN.runAt(R0, { x: 300, y: 0 }), null);
    eq(st.v0.length % 2, 1, 'a shape has an odd count of values');
    eq(st.axis, 'h', 'the lifted piece is level, and drags up and down');
    const v = CN.slide(st, { x: 300, y: 0 }, { x: 300, y: 60 }, null);
    ok(RT.fits(R0.A, R0.B, v, 23), 'the dragged shape fits its ends: ' + v);
    eq(CN.release(R0, v, { mode: 'behind' }).mode, 'behind', 'let go, the record keeps its mode');
  });
  test('connect: the shared run drag keeps the record’s mode and a moved split point', () => {
    const CN = LM.connect, R0 = { A: { x: 0, y: 0, out: 1, side: 'r' }, B: { x: 600, y: 200, in: 1, side: 'l' }, v: [300], stub: 23, half: 3, r: 13 };
    const g = {}, rec = { v: [300], mode: 'behind', split1: { x: 600, y: 200 } };
    const first = CN.dragStart(g, CN.runAt(R0, { x: 300, y: 100 }), rec, null, false, { x: 300, y: 100 });
    eq([first.mode, first.split1], ['behind', rec.split1], 'kept at the start');
    const r = CN.dragTo(g, { x: 340, y: 100 }, null, 0);
    eq(r.v, [340], 'the run moves by the pointer');
    eq([r.mode, r.split1, r.a, r.b], ['behind', rec.split1, 'r', 'l'], 'with its mode, split, and sides');
  });
  test('connect: a drag moves the whole straight run; Shift-drag breaks it where it is grabbed', () => {
    const CN = LM.connect, R0 = { A: { x: 0, y: 0, out: 1 }, B: { x: 600, y: 200, in: 1 }, v: [300], stub: 23, half: 3, r: 13 };
    // The first run (A to x 300), grabbed at x 150 and pulled down 40.
    const run = CN.runAt(R0, { x: 150, y: 0 }), p0 = { x: 150, y: 0 }, p1 = { x: 150, y: 40 };
    const whole = CN.slide(CN.grab(run, null, false), p0, p1, null), cut = CN.slide(CN.grab(run, null, true), p0, p1, null);
    eq(whole, [23, 40, 300], 'whole: from a stub out of the part to the corner');
    eq(cut, [150, 40, 300], 'Shift: from the grab to the corner');
    // A middle run moves as it is; Shift breaks it.
    const mid = CN.runAt(R0, { x: 300, y: 120 });
    eq(CN.slide(CN.grab(mid, null, false), { x: 300, y: 120 }, { x: 340, y: 120 }, null), [340], 'whole middle run');
    const m2 = CN.slide(CN.grab(mid, null, true), { x: 300, y: 120 }, { x: 340, y: 120 }, null);
    ok(m2.length === 3 && RT.fits(R0.A, R0.B, m2, 23), 'broken middle run: ' + m2);
    // A straight route lifts between its stubs.
    const S0 = { A: { x: 0, y: 0, out: 1 }, B: { x: 400, y: 0, in: 1 }, v: [], stub: 23, half: 3, r: 13 };
    eq(CN.grab(CN.runAt(S0, { x: 200, y: 0 }), null, false).v0, [23, 0, 377]);
  });
  test('connect: a shape undone or reset routes afresh, not as it was shaped', () => {
    const M = LM.model, h = LM.fixtures.fanout(), lay = () => LM.conn.layout(h, M.analyze(h), {});
    const b = lay().boxes.find(x => x.item.path.route.v.length === 1), R0 = b.item.path.route, v0 = R0.v.slice();
    h.routes = { [b.key]: { v: [v0[0] + 20], a: R0.A.side, b: R0.B.side } };
    eq(lay().boxes.find(x => x.key === b.key).item.path.route.v, [v0[0] + 20], 'shaped');
    delete h.routes[b.key];
    eq(lay().boxes.find(x => x.key === b.key).item.path.route.v, v0, 'back to the route it finds');
  });
  test('connect: a dragged run snaps straight within 5 grid steps and stays there until dragged past them', () => {
    const CN = LM.connect, RT2 = LM.route, R0 = { A: { x: 0, y: 0, out: 1 }, B: { x: 600, y: 0, in: 1 }, v: [], stub: 23, half: 3, r: 13 };
    const snap = x => Math.round(x / 10) * 10, p0 = { x: 300, y: 0 };
    // A broken piece of a straight route, dragged 120 down, then back up toward straight.
    const st = CN.grab(CN.runAt(R0, p0), snap, true), at = dy => CN.slide(st, p0, { x: 300, y: dy }, snap, 10)[st.k];
    eq(at(120), 120, 'far from straight: where it is dragged');
    eq(at(60), 60, 'six steps away: not yet');
    eq(at(50), 0, 'five steps away: straight');
    eq(at(-40), 0, 'held straight while dragged past it, up to five steps');
    eq(at(-60), -60, 'six steps past: free again');
    eq(CN.slide(st, p0, { x: 300, y: 40 }, snap, 0)[st.k], 40, 'no step (Ctrl): no snap');
    const v = CN.slide(st, p0, { x: 300, y: 30 }, snap, 10);
    eq(CN.release(R0, v, null).v, [], 'let go straight: the bends come out');
    ok(RT2.fits(R0.A, R0.B, [], 23));
  });
  test('connect: a run next to a top or bottom exit snaps into line with it, so the cable drops straight out', () => {
    const CN = LM.connect;
    // A system cable leaving its connector downward: the lead-in from (100, 0) to the terminal at (100, 24).
    const R0 = { A: { x: 100, y: 24, out: -1, stub: 14, from: { x: 100, y: 0 } }, B: { x: 0, y: 300, in: -1, stub: 14 }, v: [84, 200, 30], stub: 24, half: 4, r: 14 };
    const run = CN.runOf(R0, 1), st = CN.grab(run, x => Math.round(x / 4) * 4, false), p0 = { x: 84, y: 100 };
    ok(st.lines.includes(100), 'the exit is one of its lines: ' + st.lines);
    eq(CN.slide(st, p0, { x: 90, y: 100 }, x => Math.round(x / 4) * 4, 4)[0], 100, 'dragged toward it: under the connector');
    eq(CN.slide(st, p0, { x: 60, y: 100 }, x => Math.round(x / 4) * 4, 4)[0], 60, 'well away: where it is dragged');
    const draw = CN.draw(Object.assign({}, R0, { v: [100, 200, 30] })).pts;
    ok(Math.abs(draw[0].x - 100) < 0.5 && Math.abs(draw[1].x - 100) < 0.5 && draw[1].y > 180, 'drawn straight down from the exit to the corner');
  });
  test('system: an end taken off its connector stays where it was dropped, and the cable routes out to it', () => {
    const Y = LM.system, s = Y.blank('Gizmo');
    const a = Y.addDrawn(s, 'board', { x: 0, y: 0 });
    a.w = 80; a.h = 40; a.conns.length = 0;
    const ar = Y.mkConn(a, 'J1', 2, { x: 80 - Y.TAB.w, y: 18 });
    s.cables.push({ id: 'k1', kind: 'link', ends: { a: { block: a.id, conn: ar.id }, b: null }, loose: { b: { x: 200, y: 60 } } });
    Y.normalize(s);
    const L = Y.layout(s).get('k1'), r = L.routes[0], last = r.pts[r.pts.length - 1];
    eq(L.routes.length, 1, 'one route, from J1 to the loose end');
    ok(Math.abs(last.x - 800) < 0.5 && Math.abs(last.y - 240) < 0.5, 'it ends at the loose spot');
    s.cables[0].ends.b = { block: a.id, conn: ar.id }; Y.normalize(s);
    ok(!s.cables[0].loose, 'plugged in again, the spot is dropped');
  });
  test('system: a cable with three ends runs a trunk to a split point, then a branch to each other end', () => {
    const Y = LM.system, s = Y.blank('Gizmo');
    const a = Y.addDrawn(s, 'board', { x: 0, y: 0 }), b = Y.addDrawn(s, 'board', { x: 200, y: -60 }), c = Y.addDrawn(s, 'board', { x: 200, y: 80 });
    [a, b, c].forEach(x => { x.w = 80; x.h = 40; x.conns.length = 0; });
    const ar = Y.mkConn(a, 'J1', 2, { x: 80 - Y.TAB.w, y: 18 }), bl = Y.mkConn(b, 'J1', 2, { x: 0, y: 18 }), cl = Y.mkConn(c, 'J1', 2, { x: 0, y: 18 });
    const h = harness('Y cable', { pn: '2200100-009' });
    const n3 = M.addConnector(h, 300, 300, { family: 'generic-rect', pins: 2 });
    const [n1, n2] = h.nodes.filter(M.isConn);
    s.cables.push({ id: 'k3', kind: 'harness', harness: h.id, ends: { [n1.id]: { block: a.id, conn: ar.id }, [n2.id]: { block: b.id, conn: bl.id }, [n3.id]: { block: c.id, conn: cl.id } } });
    const was = Y.testHooks({ harness: id => (id === h.id ? h : null), harnesses: () => [h], login: () => '', toast: () => {}, refresh: () => {} });
    try {
      Y.normalize(s);
      const L = Y.layout(s).get('k3'), tr = L.routes.find(r => r.trunk), br = L.routes.filter(r => r.fromSplit);
      ok(tr, 'a trunk');
      eq(br.length, 2, 'a branch to each other end');
      eq(L.splits.length, 1, 'one split point');
      const S0 = L.splits[0], end = tr.pts[tr.pts.length - 1];
      ok(Math.hypot(end.x - S0.x, end.y - S0.y) < 1, 'the trunk ends at the split');
      ok(br.every(r => Math.hypot(r.pts[0].x - S0.x, r.pts[0].y - S0.y) < 1), 'each branch starts there');
      ok([tr].concat(br).every(r => RT.fits(r.A, r.B, r.v, r.stub)), 'every piece fits its ends');
      s.cables[0].routes = { split: { split1: { x: S0.x + 48, y: S0.y + 24 } } };
      const L2 = Y.layout(s).get('k3'), e2 = L2.routes.find(r => r.trunk).pts.slice(-1)[0];
      ok(Math.abs(e2.x - S0.x - 48) < 1 && Math.abs(e2.y - S0.y - 24) < 1, 'a dragged split stays where it was put');
      eq(LM.connect.apply(s.cables[0].routes.split, 'reset-route'), null, 'Reset route forgets it');
    } finally { Y.testHooks(was); }
  });
  test('system: a device harness trunk moved off its default routes to its split, and its wires fan from there', () => {
    const { Y, s, a, c, h, get, d } = sysFixture();
    d.x = 300; // the fixture's device block, past where the drawing goes
    const [p1, p2] = h.nodes.filter(M.isConn);
    p2.atDevice = true; p2.name = 'Fan motor';
    M.addWire(h, { node: p1.id, pin: '1' }, { node: p2.id, pin: '1' }, { color: 'RD' });
    M.addWire(h, { node: p1.id, pin: '2' }, { node: p2.id, pin: '2' }, { color: 'BK' });
    s.cables.push({ id: 'k1', kind: 'harness', harness: h.id, ends: { [p1.id]: { block: a.id, conn: c.id } }, lengthMm: null });
    const D = Y.devLayout(s, get).get('k1');
    eq(D.splits.length, 1, 'a split per plugged connector');
    eq(D.trunks.length, 0, 'unmoved, the trunk runs straight out and needs no route');
    const S0 = D.splits[0], key = S0.key;
    s.cables[0].routes = { [key]: { split1: { x: S0.x + 120, y: S0.y + 160 } } };
    const D2 = Y.devLayout(s, get).get('k1');
    eq(D2.trunks.length, 1, 'moved, the trunk is a route');
    const t = D2.trunks[0], e = t.pts[t.pts.length - 1];
    ok(Math.abs(e.x - S0.x - 120) < 1 && Math.abs(e.y - S0.y - 160) < 1, 'ending at the split');
    ok(RT.fits(t.A, t.B, t.v, t.stub), 'and fits its ends');
    eq(D2.paths.length, 2, 'still a line per wire');
    eq(D2.paths.map(p => p.color), D.paths.map(p => p.color), 'in the same colors');
    // Dragged far from its far end, the far end gets a branch of its own, routed by the engine.
    const box = D2.boxes[0];
    s.cables[0].routes = { [key]: { split1: { x: box.x - 900, y: box.y + 600 } } };
    const D3 = Y.devLayout(s, get).get('k1'), br = D3.trunks.filter(r => r.fromSplit);
    eq(br.length, 1, 'a branch to the far end');
    ok(RT.fits(br[0].A, br[0].B, br[0].v, br[0].stub), 'which fits its ends');
    const ends = D3.paths.map(p => p.d.match(/-?\d+(\.\d+)?/g).map(Number).slice(-2));
    ok(ends.every(([x, y]) => x >= D3.boxes[0].x - 1 && x <= D3.boxes[0].x + D3.boxes[0].w + 1 && y >= D3.boxes[0].y - 1 && y <= D3.boxes[0].y + D3.boxes[0].h + 1), 'every wire still ends at its box');
  });
  test('system: a kept layout draws the cables as they are now, so a color set on a swapped copy shows', () => {
    const Y = LM.system, s = Y.blank('Gizmo');
    const a = Y.addDrawn(s, 'board', { x: 0, y: 0 }), b = Y.addDrawn(s, 'board', { x: 0, y: 200 });
    [a, b].forEach(x => { x.w = 80; x.h = 40; x.conns.length = 0; });
    const ar = Y.mkConn(a, 'J1', 2, { x: 80 - Y.TAB.w, y: 18 }), bt = Y.mkConn(b, 'J1', 2, { x: 40, y: 0 });
    s.cables.push({ id: 'k1', kind: 'link', ends: { a: { block: a.id, conn: ar.id }, b: { block: b.id, conn: bt.id } } });
    Y.normalize(s);
    const lo = Y.keptLayout(s);
    // A sync or an undo swaps the cable for a copy; then a color is set on the copy.
    s.cables[0] = JSON.parse(JSON.stringify(s.cables[0]));
    s.cables[0].color = 'RD';
    const lo2 = Y.keptLayout(s);
    ok(lo2 === lo, 'the routes are kept (nothing that moves them changed)');
    ok(lo2.get('k1').cab === s.cables[0] && lo2.get('k1').cab.color === 'RD', 'but the entry is the cable as it is now, with its color');
  });
  test('system: a turned block turns its connectors, their exits, and its size, and its cables still fit', () => {
    const Y = LM.system, s = Y.blank('Gizmo');
    const a = Y.addDrawn(s, 'board', { x: 0, y: 0 }), b = Y.addDrawn(s, 'board', { x: 0, y: 200 });
    [a, b].forEach(x => { x.w = 80; x.h = 40; x.conns.length = 0; });
    const ar = Y.mkConn(a, 'J1', 2, { x: 80 - Y.TAB.w, y: 18 }), bt = Y.mkConn(b, 'J1', 2, { x: 40, y: 0 });
    s.cables.push({ id: 'k1', kind: 'link', ends: { a: { block: a.id, conn: ar.id }, b: { block: b.id, conn: bt.id } } });
    Y.normalize(s);
    const before = Y.layout(s).get('k1').routes[0];
    ok(!before.A.from, 'unturned, J1 leaves from the right side (no lead-in)');
    a.rot = 90;
    const r = Y.layout(s).get('k1').routes[0];
    ok(r.A.from && r.A.y > r.A.from.y, 'turned right, J1 is on the bottom edge and leaves downward');
    ok(r.A.from.y <= (a.y + a.w) * 4 + 0.5, 'within the turned block, now 80 mm tall');
    ok(RT.fits(r.A, r.B, r.v, r.stub), 'and its cable fits its ends');
  });
  test('connect: the route menu walks around, goes behind, and resets, as in the harness editor', () => {
    const CN = LM.connect;
    ok(/Go behind parts/.test(CN.menuHtml(null)) && !/Reset route/.test(CN.menuHtml(null)), 'nothing shaped: no Reset route');
    ok(/Reset route/.test(CN.menuHtml({ v: [10] })), 'shaped: Reset route');
    eq(CN.apply({ v: [10], a: 'r', b: 'l' }, 'behind'), { v: [10], a: 'r', b: 'l', mode: 'behind' });
    eq(CN.apply({ mode: 'behind' }, 'around'), null, 'nothing left to keep');
    eq(CN.apply({ v: [10], a: 'r', b: 'l', mode: 'behind' }, 'reset-route'), { mode: 'behind' });
    eq(CN.record([10, 20, 30]), { v: [10, 20, 30] }, 'a bare v becomes a record');
  });
  test('system: every cable routes from its connector, round the boards, and fits its ends (made-up 30-board system)', () => {
    const s = LM.fixtures.bigSystem(), L = LM.system.layout(s);
    let n = 0;
    L.forEach(({ cab, routes, at }) => routes.forEach(r => {
      n++;
      ok(RT.fits(r.A, r.B, r.v, r.stub), `${cab.name} fits its ends`);
      const p0 = LM.route.shape(r.A, r.B, r.v, r.r).pts[0], g = at[0].g;
      ok(Math.hypot(p0.x - g.ex, p0.y - g.ey) < 0.5, `${cab.name} starts at its connector`);
    }));
    eq(n, 60, 'one route per cable');
  });
  test('system: a shaped cable keeps its runs, and Go behind runs straight past the boards', () => {
    const s = LM.fixtures.bigSystem(), Y = LM.system, CN = LM.connect;
    const L = Y.layout(s), cab = s.cables.find(c => L.get(c.id).routes[0].v.length >= 3), r = L.get(cab.id).routes[0];
    const st = CN.grab(CN.runOf(r, CN.handles(r)[0].j), null), v = CN.slide(st, { x: 0, y: 0 }, { x: 36, y: 36 }, null);
    cab.routes = { b: CN.release(r, v, null) };
    const r2 = Y.layout(s).get(cab.id).routes[0];
    ok(r2.kept, 'kept as shaped');
    eq(r2.v, cab.routes.b.v.map(Number), 'its runs stay where they were dragged');
    cab.routes = { b: { mode: 'behind' } };
    ok(Y.layout(s).get(cab.id).routes[0].behind, 'behind');
  });
  test('system: connections are Loom harnesses, purchased cables, or generic, with ends A and B', () => {
    const Y = LM.system, s = Y.normalize(Object.assign(Y.blank('Gizmo'), { cables: [{ id: 'k1', ends: {} }, { id: 'k2', kind: 'bought', name: 'USB-C, 1 m', pn: 'CBL-1', ends: {} }, { id: 'k3', harness: 'h1', ends: {}, routes: { x: [5] } }] }));
    eq(s.cables.map(c => Y.kindOf(c)), ['link', 'bought', 'harness'], 'no kind and no harness: generic');
    eq(Object.keys(s.cables[0].ends), ['a', 'b'], 'a generic connection has ends A and B');
    eq(s.cables[2].routes.x, { v: [5] }, 'a bare kept v is read as a record');
    eq(Y.statusOf(s.cables[1]).key, 'bought');
    ok(Y.checks(s, () => null).some(x => /USB-C, 1 m: End A isn't plugged in/.test(x.text)), 'open ends are flagged for any kind');
    eq(Y.summarize(s, () => null).cables, [{ name: 'USB-C, 1 m', pn: 'CBL-1', mfr: '', mpn: '', qty: 1 }], 'purchased cables go in the summary');
  });
  test('system: checks flag used connectors with nothing plugged in, open ends, and pin counts', () => {
    const { Y, s, a, c, h, get } = sysFixture();
    const t = Y.checks(s, get).map(x => x.text);
    ok(t.some(x => /A1 J1 \(Fan\) is used, but nothing is plugged into it/.test(x)), 'a used connector with no cable');
    const ends = h.nodes.filter(M.isConn);
    s.cables.push({ id: 'k1', harness: h.id, ends: { [ends[0].id]: { block: a.id, conn: c.id }, [ends[1].id]: null }, lengthMm: null });
    const t2 = Y.checks(s, get);
    ok(!t2.some(x => /A1 J1.*nothing is plugged/.test(x.text)), 'plugged now');
    ok(t2.some(x => x.sev === 'warn' && new RegExp(ends[1].ref + " isn't plugged in").test(x.text)), 'the other end is open');
    eq(t2.some(x => x.sev === 'error' && /pins, the connector 2/.test(x.text)), M.pinList(ends[0]).length !== 2, 'pin counts compared');
    s.cables.push({ id: 'k2', harness: h.id, ends: { [ends[0].id]: { block: a.id, conn: c.id } }, lengthMm: 750 });
    ok(Y.checks(s, get).some(x => x.sev === 'error' && /2 cables plugged into it/.test(x.text)), 'two cables on one connector');
  });
  test('system: a length override is a variant part number, and the summary counts harnesses', () => {
    const { Y, s, h, get } = sysFixture();
    s.cables.push({ id: 'k1', harness: h.id, ends: {}, lengthMm: null }, { id: 'k2', harness: h.id, ends: {}, lengthMm: null }, { id: 'k3', harness: h.id, ends: {}, lengthMm: 750.4 });
    eq(Y.pnOf(h, s.cables[2]), '2200100-001-750');
    const q = Y.summarize(s, get).harnesses.map(x => [x.pn, x.qty]).sort();
    eq(q, [['2200100-001', 2], ['2200100-001-750', 1]]);
    eq(Y.summarize(s, get).kind, 'system');
  });
  test('system: the best end is the one made from that board connector', () => {
    const { Y, s, a, c, h } = sysFixture();
    a.source = { tool: 'ee', id: 'pb1', name: 'Board' };
    const ends = h.nodes.filter(M.isConn);
    ends[1].board = { project: 'pb1', ref: 'J1' };
    eq(Y.bestEnd(s, null, h, a, c).id, ends[1].id);
  });
  // ── Formboard sync (store.js syncFormboards): formboards/projects/, references first, three-way ──
  const fbDoc = extra => Object.assign({ schema: 1, kind: 'formboard', id: 'ftest1', title: 'Plate', system: 'sys1', reference: null, blocks: {}, keep: {}, channels: [], cables: {}, classes: [], settings: {}, updated: 1000, updatedBy: 'alice' }, extra || {});
  const fbOpts = (hub, bytes) => Object.assign(opts(hub), { getRef: () => bytes || null });
  const clone = x => JSON.parse(JSON.stringify(x));
  test('formboard sync: stored under formboards/, its reference goes up first and reads back checked', async () => {
    const hub = setup();
    const text = '0\nSECTION\n2\nENTITIES\n0\nLINE\n10\n0\n20\n0\n11\n100\n21\n0\n0\nENDSEC\n0\nEOF\n', bytes = new TextEncoder().encode(text);
    const f = fbDoc({ reference: { kind: 'dxf', name: 'plate.dxf', sha: 'abc123', scale: 1 } });
    const res = await R.syncFormboards({ [f.id]: f }, fbOpts(hub, bytes));
    const files = hub.files(OWNER + '/loom_data');
    ok(files['formboards/projects/ftest1.json'], 'stored under formboards/');
    ok(files['formboards/refs/abc123.dxf'], 'the reference beside it');
    ok(!Object.keys(files).some(p => p.indexOf('projects/') === 0), 'nothing in projects/, which Signoff PL reads as harnesses');
    const r = res.store[f.id].reference;
    eq([r.file, r.parts, r.bytes], ['formboards/refs/abc123.dxf', null, bytes.length], 'the record names the file');
    eq(JSON.parse(files['formboards/projects/ftest1.json']).formboard.reference.file, r.file, 'the stored formboard names it too');
    eq(new TextDecoder().decode(await R.readFormboardRef(r, opts(hub))), text, 'read back, checked against its SHA-256');
    eq(R.fbUnsynced(res.store), [], 'nothing left unsynced');
    const again = await R.syncFormboards(res.store, fbOpts(hub));
    eq([again.pushed, again.refs], [0, 0], 'a second sync pushes nothing and uploads nothing');
    let bad = null;
    try { await R.readFormboardRef(Object.assign({}, r, { sha256: '0'.repeat(64) }), opts(hub)); } catch (e) { bad = e; }
    ok(bad && bad.code === 'mismatch', 'a reference that doesn’t match its record is refused');
  });
  test('formboard sync: a reference over 4 MB goes up in parts and is joined when read', async () => {
    const hub = setup();
    const big = new Uint8Array(4 * 1048576 + 1000);
    for (let i = 0; i < big.length; i++) big[i] = (i * 7) & 255;
    const f = fbDoc({ reference: { kind: 'step', name: 'frame.step', sha: 'big1', scale: 1 } });
    const res = await R.syncFormboards({ [f.id]: f }, fbOpts(hub, big));
    const r = res.store[f.id].reference;
    eq(r.parts, ['formboards/refs/big1.plm.gz.001', 'formboards/refs/big1.plm.gz.002']);
    const back = await R.readFormboardRef(r, opts(hub));
    ok(back.length === big.length && back[big.length - 1] === big[big.length - 1], 'joined whole');
  });
  test('formboard sync: no reference bytes here fails the sync, and nothing is written', async () => {
    const hub = setup();
    const f = fbDoc({ reference: { kind: 'dxf', name: 'gone.dxf', sha: 'gone1', scale: 1 } });
    let err = null;
    try { await R.syncFormboards({ [f.id]: f }, fbOpts(hub, null)); } catch (e) { err = e; }
    ok(err && /isn’t in this browser/.test(err.message), 'it says why');
    ok(!Object.keys(hub.files(OWNER + '/loom_data')).some(p => p.indexOf('formboards/') === 0), 'no formboard names a missing file');
  });
  test('formboard sync: edited on both sides keeps a conflict copy; an unedited stale copy takes GitHub’s and writes nothing', async () => {
    const hub = setup();
    const res = await R.syncFormboards({ ftest1: fbDoc() }, fbOpts(hub));
    const there = clone(res.store.ftest1); there.title = 'There'; there.updated = 2000;
    await R.syncFormboards({ ftest1: there }, fbOpts(hub));
    const stale = clone(res.store.ftest1);
    const calls = hub.calls.length, r1 = await R.syncFormboards({ ftest1: stale }, fbOpts(hub));
    eq([r1.pushed, r1.store.ftest1.title], [0, 'There'], 'the unedited copy takes GitHub’s');
    ok(!hub.calls.slice(calls).some(c => /POST|PUT|PATCH/.test(c) && /git\/(commits|refs)/.test(c)), 'and commits nothing');
    const here = clone(res.store.ftest1); here.title = 'Here'; here.updated = 3000;
    const r2 = await R.syncFormboards({ ftest1: here }, fbOpts(hub));
    eq(r2.store.ftest1.title, 'Here', 'the newer edit wins');
    eq(r2.conflicts.map(c => [c.title, c.conflictOf.id]), [['There (conflict copy)', 'ftest1']], 'the other is kept as a copy');
  });
  test('system sync: systems go under systems/, never projects/, and come back', async () => {
    const hub = setup();
    const { Y, s, h, get } = sysFixture();
    const res = await R.syncSystems({ [s.id]: s }, get, opts(hub));
    const files = hub.files(OWNER + '/loom_data');
    const path = 'systems/projects/' + s.id + '.json';
    ok(files[path], 'stored under systems/');
    ok(!Object.keys(files).some(p => p.indexOf('projects/') === 0), 'nothing in projects/, which Signoff PL reads as harnesses');
    eq(JSON.parse(files[path]).summary.kind, 'system');
    eq(res.store[s.id].title, s.title);
    eq(R.sysUnsynced(res.store), [], 'nothing left unsynced');
    const again = await R.syncSystems(res.store, get, opts(hub));
    eq(again.pushed, 0, 'a second sync has nothing to push');
  });

  test('system sync keeps the last synced copy for Discard changes (IndexedDB), and an edit can go back to it', async () => {
    const hub = setup();
    const { s, get } = sysFixture();
    const res = await R.syncSystems({ [s.id]: s }, get, opts(hub));
    ok(R.hasSysBase(s.id), 'kept after the sync');
    const edited = JSON.parse(JSON.stringify(res.store[s.id]));
    edited.title = 'Edited here'; edited.blocks[0].x += 40; edited.updated = Date.now() + 1000;
    eq(R.sysUnsynced({ [s.id]: edited }), [s.id], 'the edit is unsynced');
    const b = await R.sysBase(s.id);
    eq(b.title, s.title, 'the copy is the synced one');
    eq(R.sysUnsynced({ [s.id]: b }), [], 'and it is what the sync recorded');
    await R.loadSysBase();
    ok(R.hasSysBase(s.id), 'known again after a reload');
  });
  test('system sync: a stale copy whose blocks were resized by drawing makes no copy and writes nothing', async () => {
    const hub = setup();
    const { s, get } = sysFixture();
    let rs = await R.syncSystems({ [s.id]: s }, get, opts(hub));
    const path = 'systems/projects/' + s.id + '.json';
    const stale = JSON.parse(JSON.stringify(rs.store[s.id]));
    // Elsewhere: a real edit, newer.
    const f = JSON.parse(hub.files(OWNER + '/loom_data')[path]);
    f.system.title = 'Edited elsewhere'; f.system.updated += 60000; f.meta.name = 'Edited elsewhere';
    putFile(hub, path, f);
    const head = hub.files(OWNER + '/loom_data')[path];
    // Here: only what drawing writes (fitMini's block sizes), no stamp.
    stale.blocks[0].h += 12.5; stale.blocks[1].w += 3;
    eq(R.sysUnsynced({ [s.id]: stale }), [], 'not an edit');
    rs = await R.syncSystems({ [s.id]: stale }, get, opts(hub));
    eq([rs.store[s.id].title, rs.conflicts.length, rs.pushed], ['Edited elsewhere', 0, 0]);
    eq(hub.files(OWNER + '/loom_data')[path], head, 'the file is as it was');
  });
  test('system sync: edits on both sides keep one conflict copy that names its original', async () => {
    const hub = setup();
    const { s, get } = sysFixture();
    let rs = await R.syncSystems({ [s.id]: s }, get, opts(hub));
    const path = 'systems/projects/' + s.id + '.json';
    const f = JSON.parse(hub.files(OWNER + '/loom_data')[path]);
    f.system.title = 'Theirs'; f.system.updated = Date.now() + 60000; f.meta.name = 'Theirs';
    putFile(hub, path, f);
    const mine = rs.store[s.id]; mine.blocks[0].x += 40; mine.updated = Date.now() + 1000;
    rs = await R.syncSystems({ [s.id]: mine }, get, opts(hub));
    eq(rs.store[s.id].title, 'Theirs');
    eq(rs.conflicts.map(c => [c.title, c.conflictOf.id]), [[s.title + ' (conflict copy)', s.id]]);
  });
  test('first sync after the upgrade: a system with no base and no kept copy, only drawn, is unedited', async () => {
    const hub = setup();
    const { s, get } = sysFixture();
    const rs = await R.syncSystems({ [s.id]: s }, get, opts(hub));
    const old = JSON.parse(JSON.stringify(rs.store[s.id])); delete old.syncBase; old.blocks[0].h += 9;
    // As before 2026-11-14: no systems sync time, no copy in IndexedDB; a harness sync ran after this one.
    localStorage.removeItem(NSP + 'sysLastSync');
    await new Promise((ok2, bad) => { const r = indexedDB.deleteDatabase('loom-sysbase'); r.onsuccess = ok2; r.onerror = bad; r.onblocked = ok2; });
    await R.loadSysBase();
    localStorage.setItem(NSP + 'lastSync', JSON.stringify({ at: new Date(Date.now() + 1000).toISOString() }));
    eq(R.edited('system', old), true, 'nothing to go by yet');
    await R.sync({}, opts(hub));   // the harness sync, which runs first, seeds the systems' time
    eq(R.edited('system', old), false, 'stamped before the last sync: unedited');
  });
  test('first sync after the upgrade: an old copy with no base never goes over another tab’s newer sync', async () => {
    const hub = setup();
    const h = harness('Legacy');
    const first = await R.sync({ [h.id]: h }, opts(hub));
    const tabB = JSON.parse(JSON.stringify(first.store)); delete tabB[h.id].syncBase;   // kept before syncBase
    const a = JSON.parse(JSON.stringify(first.store)); a[h.id].title = 'Tab A'; a[h.id].updated = Date.now() + 1000;
    await R.sync(a, opts(hub));   // tab A: the kept copy, stamps, and lastSync are now its
    tabB[h.id].place = { 'n:b': { x: 2, y: 2 } };
    let res = await R.sync(JSON.parse(JSON.stringify(tabB)), opts(hub));
    eq([res.store[h.id].title, res.conflicts.length, res.pushed], ['Tab A', 0, 0], 'only drawn: GitHub’s');
    tabB[h.id].title = 'Tab B'; tabB[h.id].updated = Date.now() + 5000;
    res = await R.sync(tabB, opts(hub));
    eq(res.conflicts.map(c => c.title), ['Tab A (conflict copy)'], 'a real edit with no base: a copy, never an overwrite');
  });
  // ── Resolve a conflict copy (resolve.js) ──
  test('resolve: a copy finds its original by conflictOf, or an older one by its title', () => {
    const RS = LM.resolve, o = harness('Main harness'), other = harness('Other');
    const c = R.conflictCopy(JSON.parse(JSON.stringify(o)), o, 'h', 'Harness');
    const store = { [o.id]: o, [other.id]: other, [c.id]: c };
    ok(RS.isCopy(c) && !RS.isCopy(o), 'only the copy is one');
    eq(RS.originOf(c, store).id, o.id);
    const old = JSON.parse(JSON.stringify(c)); delete old.conflictOf; old.id = 'hold';
    store.hold = old;
    eq(RS.originOf(old, store).id, o.id, 'an older copy, by title');
    const twin = harness('Main harness'); store[twin.id] = twin;
    eq(RS.originOf(old, store), null, 'two candidates: no guess');
  });
  test('resolve: Use this copy puts it in the original’s place, keeping the original’s id, base, and PL link', () => {
    const RS = LM.resolve, o = harness('Main harness', { pn: 'P-1', plPart: { project: 'pl1', node: 'n1', at: 'T' } });
    o.syncBase = R.stampKey(o);
    const c = R.conflictCopy(JSON.parse(JSON.stringify(o)), o, 'h', 'Harness');
    c.wires = []; c.place = { 'n:a': { x: 1, y: 1 } };
    c.syncBase = 'x|y';   // a copy synced since it was made
    const plan = RS.apply('use', c, o, { login: 'alice', now: o.updated + 5000, synced: id => id === c.id });
    const n = plan.changes[o.id];
    eq([n.id, n.title, n.syncBase, n.plPart.node, n.updatedBy, n.updated], [o.id, 'Main harness', o.syncBase, 'n1', 'alice', o.updated + 5000]);
    ok(!n.conflictOf, 'no longer a copy');
    eq(n.place, c.place, 'the copy’s content');
    eq([plan.changes[c.id].deleted, plan.open], [true, o.id], 'the synced copy leaves a tombstone, and the original opens');
    ok(R.edited('harness', n), 'an edit, to sync');
    const d = RS.apply('delete', c, o, { synced: () => false });
    eq([d.changes[c.id], d.open], [null, o.id], 'a copy never synced just goes');
    const k = RS.apply('keep', c, o, {});
    eq([k.changes[c.id].title, !!k.changes[c.id].conflictOf, k.open], ['Main harness (kept copy)', false, c.id]);
  });
  test('history: a system diff names blocks, connectors, and cables, and sizes from drawing only move', () => {
    const { s, a, c } = sysFixture(), H = LM.history;
    const b = JSON.parse(JSON.stringify(s));
    b.blocks[0].w += 7; b.blocks[0].x += 10;
    eq(H.sysDiff(s, b).summary, 'moved on the drawing');
    b.blocks[0].conns[0].used = false; b.title = 'Renamed'; b.updated = s.updated + 1000;
    const d = H.sysDiff(s, b);
    ok(d.items.some(it => it.part === 'block' && /J1: used/.test(it.detail)), 'the connector change, named: ' + JSON.stringify(d.items));
    ok(d.items.some(it => it.name === 'title' && it.change === 'changed'));
    const rows = H.rows([{ doc: b }, { doc: s }], { complete: true, diff: H.sysDiff });
    eq(rows.length, 2, 'one row per stamped version');
    void a; void c;
  });

  test('Discard changes reads the last synced version from GitHub when this browser kept none (harness and system)', async () => {
    const hub = setup();
    const h = harness('Kept nowhere', { pn: '2200999-001' });
    const res = await R.sync({ [h.id]: h }, opts(hub));
    const { s, get } = sysFixture();
    const rs = await R.syncSystems({ [s.id]: s }, get, opts(hub));
    // A second sync of each lists the repo, which is when the fake hub learns its blobs (GitHub has them all).
    await R.sync(res.store, opts(hub)); await R.syncSystems(rs.store, get, opts(hub));
    // As if the syncs ran on a version that kept no copies.
    localStorage.removeItem(NSP + 'base'); if (LM.local) LM.local.reset(NSP);   // base lives in the local store now
    await new Promise((ok2, bad) => { const r = indexedDB.deleteDatabase('loom-sysbase'); r.onsuccess = ok2; r.onerror = bad; r.onblocked = ok2; });
    await R.loadSysBase();
    ok(!R.base(h.id) && !R.hasSysBase(s.id), 'no copies kept here');
    ok(R.canDiscard('harness', h.id) && R.canDiscard('system', s.id), 'still offered: GitHub has them');
    const hb = await R.discardCopy('harness', h.id, opts(hub)), sb = await R.discardCopy('system', s.id, opts(hub));
    eq(hb.title, res.store[h.id].title, 'the harness as synced');
    eq(sb.title, rs.store[s.id].title, 'the system as synced');
    eq(R.unsynced({ [h.id]: hb }), [], 'and it is what that sync recorded');
    ok(!R.canDiscard('harness', 'never-synced') && !R.canDiscard('system', 'never-synced'), 'never synced: nothing to go back to');
  });
  test('boards: a connector missing from the pick-and-place is placed at its pads in the netlist', () => {
    // Netlist counts in 0.0001 in; the pick-and-place in mm, offset by (2, 3) mm. J9 isn't fitted.
    const k = 0.00254, rec = (des, pin, x, y) => ({ des, pin, net: 'N' + des + pin, xr: Math.round((x - 2) / k), yr: Math.round((y - 3) / k), access: 0 });
    const net = { recs: [rec('R1', '1', 10, 10), rec('R1', '2', 12, 10), rec('U1', '1', 40, 30), rec('C1', '1', 60, 50), rec('J1', '1', 90, 20), rec('J1', '2', 90, 22), rec('J9', '1', 5, 40), rec('J9', '2', 5, 44), rec('J9', 'MH1', 50, 50)] };
    const pnp = { parts: [{ des: 'R1', x: 11, y: 10, rot: 0, side: 'top' }, { des: 'U1', x: 40, y: 30, rot: 0, side: 'top' }, { des: 'C1', x: 60, y: 50, rot: 0, side: 'top' }, { des: 'J1', x: 90, y: 21, rot: 90, side: 'top' }] };
    const conns = [{ ref: 'J1', pins: [] }, { ref: 'J9', pins: [] }];
    const res = LM.boards.place(conns, net, pnp);
    eq(res.fit.k, k, 'the scale fitted on the parts both files list');
    eq(conns[0].at.from, 'pnp');
    eq(conns[1].at.from, 'netlist');
    ok(Math.abs(conns[1].at.x - 5) < 0.01 && Math.abs(conns[1].at.y - 42) < 0.01, 'J9 at the middle of its pads, mounting pads left out: ' + JSON.stringify(conns[1].at));
    ok(res.outline.x0 <= 5 - 4 + 0.01, 'the outline takes in the netlist-only connector');
  });

  test('system: a tab whose nearest edge faces away from its cable leaves from the nearest edge that doesn’t', () => {
    const Y = LM.system, s = Y.blank('Gizmo');
    // A made-up 80 by 60 mm board with J1 near its bottom edge, 25 mm from its left edge, and a device straight above it.
    const a = Y.addDrawn(s, 'board', { x: 0, y: 200 }); a.w = 80; a.h = 60;
    const j1 = Y.mkConn(a, 'J1', 2, { x: 25, y: 60 - Y.TAB.h });
    const d = Y.addDrawn(s, 'device', { x: 25, y: 0 });
    s.cables.push({ id: 'k1', kind: 'link', name: 'Link', ends: { a: { block: a.id, conn: j1.id }, b: { block: d.id, conn: d.conns[0].id } } });
    Y.layout(s);
    eq(Y.exitSide(a, j1), 'left', 'not the bottom (away from the device), but the nearest edge that isn’t: left');
    const lo = Y.layout(s), R = lo.get('k1').routes[0];
    ok(!(R.A.from && Math.abs(R.A.from.x - R.A.x) < 0.5 && R.A.from.y > R.A.y), 'no lead-in dropping below the tab');
    j1.exit = 'bottom';
    Y.layout(s);
    eq(Y.exitSide(a, j1), 'bottom', 'an exit picked in the panel stays');
    delete j1.exit;
    s.cables[0].routes = { b: { v: [-40, 100, 140] } };
    Y.layout(s);
    eq(Y.exitSide(a, j1), 'bottom', 'a cable shaped by hand keeps the exit it was shaped on');
    delete s.cables[0].routes;
    d.x = 25; d.y = 400;
    Y.layout(s);
    eq(Y.exitSide(a, j1), 'bottom', 'with the device below, the nearest edge faces it and stays');
  });
  test('system: a board with an outline is its outline’s size, its edge kept in its own frame (y down)', () => {
    const Y = LM.system, s = Y.blank('Gizmo');
    // A made-up 60 by 40 mm board with a notch, from 10, 5 in its design's coordinates (y up), and one connector.
    const pts = [10, 5, 70, 5, 70, 45, 40, 45, 40, 35, 10, 35];
    const pkg = { outline: { x0: 10, y0: 5, x1: 70, y1: 45 }, shape: { pts, bbox: [10, 5, 70, 45], file: 'Gizmo_Outline.gbr' },
      connectors: [{ ref: 'J1', pins: [{ pin: '1' }, { pin: '2' }], at: { x: 20, y: 30, side: 'top', from: 'pnp' } }] };
    const b = Y.addBoard(s, { id: 'pg1', name: 'Gizmo board' }, pkg, { x: 0, y: 0 });
    eq([b.w, b.h], [60, 40], 'the block is the outline’s extent, no margin');
    eq(b.shape.pts.slice(0, 4), [0, 40, 60, 40], 'the first corner (10, 5) is the bottom left: 0, 40 down from the top');
    eq(b.shape.pts.slice(6, 8), [30, 0], 'the notch’s top corner (40, 45) is at the top edge');
    eq(b.shape.file, 'Gizmo_Outline.gbr', 'it names the layer it came from');
    const c = b.conns[0];
    eq([+(c.x + Y.TAB.w / 2).toFixed(2), +(c.y + Y.TAB.h / 2).toFixed(2)], [10, 15], 'J1 sits in the same frame: 10 right, 15 down');
    const plain = Y.addBoard(s, { id: 'pg2', name: 'Plain' }, Object.assign({}, pkg, { shape: null }), { x: 0, y: 0 });
    ok(!plain.shape, 'with no outline in its package, a board stays a plain block');
  });
  test('system: an unpopulated connector is skipped by the used checks, and a cable on one is an error', () => {
    const { Y, s, a, c, h, get } = sysFixture();
    c.placed = 'netlist';
    ok(!Y.fitted(c), 'a connector only the netlist placed starts unpopulated');
    ok(!Y.checks(s, get).some(x => /A1 J1/.test(x.text)), 'nothing to say about it while it has no cable');
    c.fitted = true;
    ok(Y.fitted(c) && Y.checks(s, get).some(x => /A1 J1 \(Fan\) is used/.test(x.text)), 'populated by hand, it counts again');
    c.fitted = false;
    const ends = h.nodes.filter(M.isConn);
    s.cables.push({ id: 'k1', harness: h.id, ends: { [ends[0].id]: { block: a.id, conn: c.id } }, lengthMm: null });
    ok(Y.checks(s, get).some(x => x.sev === 'error' && /isn't populated, but a cable is plugged into it/.test(x.text)));
  });

  // ── Systems of systems: Make external, system blocks by link, and the sidebar tree ──
  // A made-up two-level machine: a Pump system (a board whose J1 is external) placed in a Gizmo system.
  function nestFixture() {
    const Y = LM.system, store = Y.store();
    const pump = Y.blank('Gizmo'); pump.title = 'Pump module';
    const a = Y.addDrawn(pump, 'board', { x: 0, y: 0 });
    a.conns.length = 0;
    const j1 = Y.mkConn(a, 'J1', 2, { x: -3, y: 20 }), j2 = Y.mkConn(a, 'J2', 4, { x: 40, y: 20 });
    j1.pins[0].label = 'VIN'; j1.pins[1].label = 'GND'; j1.exit = 'left'; j1.external = true; j1.fn = 'Power in';
    const top = Y.blank('Gizmo'); top.title = 'Gizmo machine';
    const psu = Y.addDrawn(top, 'device', { x: -80, y: 0 });
    store[pump.id] = pump; store[top.id] = top;
    const sb = Y.addSystem(top, pump, { x: 0, y: 0 });
    const done = () => { delete store[pump.id]; delete store[top.id]; };
    return { Y, store, pump, top, a, j1, j2, psu, sb, done };
  }
  test('nest: a placed system shows its external connectors on its block, under ids that stay put, and never stores them', () => {
    const { Y, pump, top, a, j1, j2, sb, done } = nestFixture();
    try {
      eq(sb.kind, 'system'); eq(sb.ref, 'S1'); eq(sb.name, 'Pump module');
      eq(sb.conns.map(c => [c.id, c.ref, c.pins.length, c.fn]), [[a.id + '/' + j1.id, 'A1 J1', 2, 'Power in']], 'only the external connector, named by its block and ref');
      ok(sb.conns[0].x < 0 && sb.conns[0].exit0 === 'left', 'it sits on the left edge, the way it leaves inside, and leaves to the left');
      ok(!/"conns"/.test(JSON.stringify(sb)), 'the stored block keeps no connectors');
      j1.ref = 'P1'; a.x = 300; j2.external = true; Y.resolve();
      eq(sb.conns.map(c => c.id).sort(), [a.id + '/' + j1.id, a.id + '/' + j2.id].sort(), 'a new external connector joins, the old id stays');
      eq(sb.conns.find(c => c.id === a.id + '/' + j1.id).ref, 'A1 P1', 'a rename in the child shows in the parent');
      eq(Y.summarize(top, () => null).blocks.find(b => b.kind === 'system').system, pump.id, 'the summary names the placed system');
      // The stored summary comes from the file alone: the same before the placed system is here (a first
      // sync reads the parent first), as a raw file, and after.
      const withChild = JSON.stringify(Y.summarize(top, () => null)), raw = JSON.parse(JSON.stringify(top));
      delete Y.store()[pump.id];
      eq(JSON.stringify(Y.summarize(raw, () => null)), withChild, 'no placed system here, read straight from the file');
      Y.store()[pump.id] = pump;
    } finally { done(); }
  });
  // ── Formboard (docs/formboard.md): the router's cases (tests/fbroute-cases.js, also run by Node) and the
  // system flattened to its boards and devices, keyed by path. ──
  (LM.fbrouteCases || []).forEach(c => test('formboard route: ' + c.name, c.fn));
  test('formboard flatten: a system placed twice gives two sets of leaves, and cables reach the leaf connector', () => {
    const { Y, pump, top, a, j1, psu, sb, done } = nestFixture();
    try {
      const sb2 = Y.addSystem(top, pump, { x: 0, y: 400 });
      const p1 = psu.conns[0] || Y.mkConn(psu, 'TB1', 2, { x: 0, y: 5 });
      top.cables.push({ id: 'k1', kind: 'link', ends: { a: { block: psu.id, conn: p1.id }, b: { block: sb.id, conn: a.id + '/' + j1.id } } });
      top.cables.push({ id: 'k2', kind: 'link', ends: { a: { block: psu.id, conn: p1.id }, b: { block: sb2.id, conn: a.id + '/' + j1.id } } });
      Y.resolve();
      const fl = Y.flatten(top.id);
      eq(fl.blocks.map(b => b.path).sort(), [psu.id, sb.id + '/' + a.id, sb2.id + '/' + a.id].sort(), 'the device, and the pump board once per placement');
      eq(fl.cables.find(c => c.id === 'k1').ends.map(e => [e.block, e.conn]), [[psu.id, p1.id], [sb.id + '/' + a.id, j1.id]]);
      eq(fl.cables.find(c => c.id === 'k2').ends[1].block, sb2.id + '/' + a.id, 'the second placement’s cable reaches its own board');
      const b1 = fl.blocks.find(b => b.path === sb.id + '/' + a.id), b2 = fl.blocks.find(b => b.path === sb2.id + '/' + a.id);
      ok(b1.x + b1.w <= b2.x || b2.x + b2.w <= b1.x || b1.y + b1.h <= b2.y || b2.y + b2.h <= b1.y, 'the two groups don’t overlap');
      const kept = Y.flatten(top.id, { [sb.id]: true });
      ok(kept.blocks.some(b => b.path === sb.id && b.kind === 'kept'), 'kept as one block');
      eq(kept.cables.find(c => c.id === 'k1').ends[1], { key: 'b', block: sb.id, conn: a.id + '/' + j1.id }, 'a kept block keeps the tab’s path id');
    } finally { done(); }
  });
  test('cable tags: tidied on load, carried by flatten, and set with undo info by setTags', () => {
    const { Y, top, psu, done } = nestFixture();
    try {
      const p1 = psu.conns[0] || Y.mkConn(psu, 'TB1', 2, { x: 0, y: 5 });
      top.cables.push({ id: 'kt', kind: 'link', tags: [' 24 VAC ', '24 vac', '', 'Shielded'], ends: { a: { block: psu.id, conn: p1.id }, b: null } });
      Y.normalize(top);
      eq(top.cables.find(c => c.id === 'kt').tags, ['24 VAC', 'Shielded'], 'trimmed, no blanks, no repeats without case');
      eq(Y.flatten(top.id).cables.find(c => c.id === 'kt').tags, ['24 VAC', 'Shielded']);
      const was = Y.setTags([{ system: top.id, cable: 'kt', tags: ['Low voltage'] }]);
      eq(was, [{ system: top.id, cable: 'kt', tags: ['24 VAC', 'Shielded'] }], 'what it was, for undo');
      eq(top.cables.find(c => c.id === 'kt').tags, ['Low voltage']);
      Y.setTags([{ system: top.id, cable: 'kt', tags: [] }]);
      ok(!('tags' in top.cables.find(c => c.id === 'kt')), 'no tags, no key');
      ok(LM.tags.has(['24 VAC'], '24 vac') && !LM.tags.has(['24 VAC'], '24'), 'names match without case');
    } finally { done(); }
  });
  test('system filter: And needs every section in use, Or any included item, and Exclude fades either way', () => {
    const { Y, pump, done } = nestFixture();
    try {
      const can = { id: 'kc', kind: 'link', name: 'CAN bus', tags: ['Data'], ends: {} }, pwr = { id: 'kp', kind: 'link', name: 'Power', tags: ['24V'], ends: {} };
      pump.cables.push(can, pwr);
      const lit = f => [can, pwr].filter(Y.filterMatch(pump, f).cable).map(c => c.id);
      const f = mode => ({ tags: { '24V': 'in' }, pats: { 'CAN*': 'in' }, states: {}, mode });
      eq(lit(f('and')), [], 'And: a cable needs the tag and the name');
      eq(lit(f('or')), ['kc', 'kp'], 'Or: either one lights it');
      eq(lit(Object.assign(f('or'), { pats: { 'CAN*': 'in', 'Pow*': 'out' } })), ['kc'], 'an Exclude still fades what it matches');
      eq(lit({ tags: { Data: 'in', '24V': 'in' }, pats: {}, states: {}, mode: 'and' }), ['kc', 'kp'], 'within one section, And takes any included item');
    } finally { done(); }
  });
  test('system filter: a pattern clicked off keeps its badge and filters nothing', () => {
    const { Y, top, done } = nestFixture();
    try {
      eq(Y.filterMatch(top, { tags: {}, pats: { 'Pump*': 'off' }, states: {} }), null, 'off: nothing is filtered');
      ok(Y.filterMatch(top, { tags: {}, pats: { 'Pump*': 'in' }, states: {} }), 'in again: it filters');
    } finally { done(); }
  });
  test('system filter: tags include and exclude, names and numbers with wildcards, and a placed system lit by what it holds', () => {
    const { Y, top, pump, psu, a, j1, j2, sb, done } = nestFixture();
    try {
      const p1 = psu.conns[0] || Y.mkConn(psu, 'TB1', 2, { x: 0, y: 5 });
      top.cables.push({ id: 'kt', kind: 'bought', name: 'Mains lead', pn: 'RA-00378', tags: ['Low voltage'], ends: { a: { block: psu.id, conn: p1.id }, b: null } });
      pump.cables.push({ id: 'kp', kind: 'link', name: 'Pump feed', tags: ['24 VAC'], ends: { a: { block: a.id, conn: j2.id }, b: null } });
      const kt = top.cables.find(c => c.id === 'kt'), kp = pump.cables.find(c => c.id === 'kp');
      const F = (tags, ...ps) => Y.filterMatch(top, { tags: tags || {}, pats: Object.fromEntries(ps.filter(Boolean).map(p => (p[0] === '-' ? [p.slice(1), 'out'] : [p, 'in']))) });
      eq(F(), null, 'nothing set: off');
      let m = F({ '24 vac': 'in' });
      ok(!m.cable(kt) && m.cable(kp), 'include: a cable with the tag, without case');
      ok(!m.block(psu) && !m.block(sb) && m.inside(sb), 'blocks have no tags; the placed system holding it lights');
      m = F({ 'Low voltage': 'out' });
      ok(!m.cable(kt) && m.cable(kp), 'exclude: a cable without the tag');
      ok(!m.block(psu), 'exclude alone lights no block by itself');
      m = F(null, 'mains');
      ok(m.cable(kt) && !m.cable(kp), 'a name with no wildcard matches anywhere in it');
      m = F(null, 'Pump*');
      ok(!m.cable(kt) && m.cable(kp) && m.block(sb), 'a wildcard name: the whole name, or the block’s name');
      m = F(null, 'S?');
      ok(m.block(sb) && !m.cable(kt), '? is one character, matched against the ref too');
      m = F(null, 'RA-003*');
      ok(m.cable(kt) && !m.cable(kp) && !m.block(sb) && !m.inside(sb), 'a pattern matches a part number too');
      m = F(null, 'Pump*', 'mains');
      ok(m.cable(kt) && m.cable(kp), 'any included pattern');
      m = F(null, '-mains');
      ok(!m.cable(kt) && m.cable(kp) && !m.block(sb), 'an excluded pattern fades what it matches, and lights no block alone');
      m = F({ 'Low voltage': 'in' }, 'pump');
      ok(!m.cable(kt) && !m.cable(kp) && !m.block(sb), 'every part must hold, and an include keeps blocks from matching by name');
    } finally { done(); }
  });
  test('status statistics: the ladder, Open connectors, counts through placed systems, and a block’s worst', () => {
    const { Y, top, pump, psu, a, j1, j2, sb, done } = nestFixture();
    try {
      const p1 = psu.conns[0] || Y.mkConn(psu, 'TB1', 2, { x: 0, y: 5 });
      p1.used = true; j2.used = true; j1.used = true;
      Y.resolve();
      let st = Y.systemStats(top.id);
      eq(st.counts.open, 3, 'nothing plugged: the device’s TB1, and the board’s J1 (external, nothing above) and J2');
      eq(st.blockState(top, sb), 'open', 'a placed system takes the worst inside it');
      const tab = sb.conns.find(c => c.id === a.id + '/' + j1.id);
      top.cables.push({ id: 'kg', kind: 'link', ends: { a: { block: psu.id, conn: p1.id }, b: { block: sb.id, conn: tab.id } } });
      st = Y.systemStats(top.id);
      eq([st.counts.open, st.counts.generic], [1, 1], 'plugged from above: J1 isn’t open; the link is generic');
      eq(st.blockState(top, psu), 'generic', 'the device takes its cable’s state');
      eq(st.blockState(pump, a), 'open', 'the board inside: J2 still open is worse than J1’s generic cable');
      ok(st.statesIn(pump, a).has('generic') && st.statesIn(pump, a).has('open'), 'every state at the board, its external J1’s cable from above too');
      pump.cables.push({ id: 'kb', kind: 'bought', name: 'Jumper', pn: 'X-1', lengthMm: 120, ends: { a: { block: a.id, conn: j2.id }, b: null } });
      st = Y.systemStats(top.id);
      eq([st.counts.open, st.counts.generic, st.counts.complete, st.total], [0, 1, 1, 2], 'a purchased cable with a part number and length is complete');
      eq(Y.stateOf({ kind: 'bought', pn: 'X-1' }), 'placeholder', 'no length: placeholder');
      eq(Y.stateOf({ kind: 'harness', harness: 'gone' }, null), 'placeholder', 'a missing harness');
      eq(Y.stateOf({ kind: 'harness' }, harness('Empty')), harness('Empty').wires.length ? Y.stateOf({ kind: 'harness' }, harness('Empty')) : 'placeholder', 'no wires: placeholder');
      top.blocks.push(Object.assign({}, sb, { id: 'sb2', ref: 'S2' }));
      Y.resolve();
      eq(Y.systemStats(top.id).total, 2, 'a system placed twice is counted once');
      const m = Y.filterMatch(top, { tags: {}, pats: {}, states: { generic: 'in' } });
      ok(m.cable(top.cables.find(c => c.id === 'kg')) && !m.cable(pump.cables.find(c => c.id === 'kb')), 'status in the filter: cables by their state');
      ok(m.block(psu) && m.inside(sb), 'a block with a cable in that state lights, and the placed system holding one');
    } finally { done(); }
  });
  test('formboard flatten: a connector passed up two levels reaches its board', () => {
    const { Y, store, pump, top, a, j1, sb, done } = nestFixture();
    const plant = Y.blank('Gizmo'); plant.title = 'Plant';
    store[plant.id] = plant;
    try {
      sb.tabs[a.id + '/' + j1.id] = { external: true };
      Y.resolve();
      const tb = Y.addSystem(plant, top, { x: 0, y: 0 }), dev = Y.addDrawn(plant, 'device', { x: -200, y: 0 });
      Y.resolve();
      const tab = tb.conns.find(c => c.id === sb.id + '/' + a.id + '/' + j1.id), d1 = dev.conns[0] || Y.mkConn(dev, 'TB1', 2, { x: 0, y: 5 });
      ok(tab, 'the tab is on the plant’s block for the machine');
      plant.cables.push({ id: 'k9', kind: 'link', ends: { a: { block: dev.id, conn: d1.id }, b: { block: tb.id, conn: tab.id } } });
      const fl = Y.flatten(plant.id);
      eq(fl.cables.find(c => c.id === 'k9').ends[1], { key: 'b', block: tb.id + '/' + sb.id + '/' + a.id, conn: j1.id });
    } finally { delete store[plant.id]; done(); }
  });
  test('nest: a system can’t hold one that holds it, and the tree lists systems with their systems and harnesses', () => {
    const { Y, store, pump, top, done } = nestFixture();
    const h = harness('Pump power', { pn: '2200300-001' });
    try {
      ok(Y.places(top, pump.id) && !Y.places(pump, top.id), 'the machine places the pump, not the other way');
      eq(Y.parentsOf(pump.id).map(s => s.id), [top.id]);
      pump.cables.push({ id: 'k1', kind: 'harness', harness: h.id, ends: {} });
      const t = Y.tree();
      const root = t.roots.find(n => n.id === top.id);
      ok(root && !t.roots.some(n => n.id === pump.id), 'only the machine is at the top');
      eq(root.kids.map(n => [n.id, n.path]), [[pump.id, top.id + '>' + pump.id]], 'the pump sits under it, keyed by its path');
      eq(root.kids[0].harnesses, [h.id], 'its harness sits under the pump');
      ok(t.used.has(h.id), 'and leaves the project list');
      // A file with a loop doesn't hang: both still show.
      const back = Y.addSystem(pump, top, { x: 400, y: 0 });
      ok(Y.checks(pump, () => null).some(x => x.sev === 'error' && /a loop/.test(x.text)), 'a loop is an error');
      ok(Y.tree().roots.length >= 1, 'the tree still builds');
      pump.blocks = pump.blocks.filter(b => b !== back);
    } finally { done(); }
  });
  test('nest: a system placed in another, placed in a third, passes a connector up when its tab is made external', () => {
    const { Y, store, pump, top, a, j1, sb, done } = nestFixture();
    const plant = Y.blank('Gizmo'); plant.title = 'Plant';
    store[plant.id] = plant;
    try {
      const s2 = Y.addSystem(plant, top, { x: 0, y: 0 });
      eq(s2.conns.length, 0, 'the machine shares nothing yet');
      sb.tabs[sb.conns[0].id] = { external: true }; Y.resolve();
      eq(s2.conns.map(c => c.id), [sb.id + '/' + a.id + '/' + j1.id], 'one more step in the path per level');
      eq(s2.conns[0].ref, 'S1 A1 J1');
      eq(s2.conns[0].inside, 'Gizmo machine › Pump module › A1 J1', 'it says where it really is');
      eq(s2.conns[0].leaf.ref, 'J1', 'and looks through to the board connector');
      eq(s2.conns[0].pins.map(p => p.label), ['VIN', 'GND'], 'with its pins and nets');
    } finally { delete store[plant.id]; done(); }
  });
  test('nest: an external connector passed up a level counts as plugged when a system further up plugs it', () => {
    const { Y, store, pump, top, a, j1, sb, done } = nestFixture();
    const plant = Y.blank('Gizmo'); plant.title = 'Plant';
    store[plant.id] = plant;
    const h = harness('Plant power', { pn: '2200302-001' }), get = id => (id === h.id ? h : null), ends = h.nodes.filter(M.isConn);
    try {
      const s2 = Y.addSystem(plant, top, { x: 0, y: 0 }), mains = Y.addDrawn(plant, 'device', { x: -120, y: 0 });
      sb.tabs[sb.conns[0].id] = { external: true }; Y.resolve();
      const warned = () => Y.checks(pump, get).some(x => /A1 J1 is external, but nothing plugs into it/.test(x.text));
      ok(warned(), 'passed up, but nothing plugs it yet');
      plant.cables.push({ id: 'k1', kind: 'harness', harness: h.id, ends: { [ends[0].id]: { block: s2.id, conn: s2.conns[0].id }, [ends[1].id]: { block: mains.id, conn: mains.conns[0].id } } });
      ok(!warned(), 'plugged two levels up');
      ok(!Y.checks(top, get).some(x => /is external, but nothing plugs/.test(x.text)), 'and the machine, which passed it up, doesn’t warn either');
    } finally { delete store[plant.id]; done(); }
  });
  test('nest: checks look through a system block, and flag an external connector nothing plugs into, a gone end, and a missing system', () => {
    const { Y, store, pump, top, a, j1, psu, sb, done } = nestFixture();
    const h = harness('Pump power', { pn: '2200300-001' }), get = id => (id === h.id ? h : null), ends = h.nodes.filter(M.isConn);
    try {
      let t = Y.checks(pump, get).map(x => x.text);
      ok(t.some(x => /A1 J1 \(Power in\) is external|A1 J1 is external, but nothing plugs into it where Pump module is placed \(Gizmo machine\)/.test(x)), 'nothing plugs into it in the machine');
      ok(!t.some(x => /A1 J1.*is used, but nothing is plugged/.test(x)), 'an external connector is plugged from outside, not here');
      const tab = sb.conns[0];
      top.cables.push({ id: 'k1', kind: 'harness', harness: h.id, ends: { [ends[0].id]: { block: sb.id, conn: tab.id }, [ends[1].id]: { block: psu.id, conn: psu.conns[0].id } } });
      t = Y.checks(pump, get).map(x => x.text);
      ok(!t.some(x => /A1 J1 is external, but nothing/.test(x)), 'plugged in the machine now');
      const pins = Y.checks(top, get).filter(x => /S1 A1 J1/.test(x.text) && /pins, the connector 2/.test(x.text));
      eq(pins.length > 0, M.pinList(ends[0]).length !== 2, 'pin counts compared with the board connector inside');
      j1.external = false; Y.resolve();
      ok(Y.checks(top, get).some(x => x.sev === 'error' && /plugged into a connector that's gone from S1 \(is it still external in Pump module\?\)/.test(x.text)), 'a connector no longer external is a gone end');
      delete store[pump.id]; Y.resolve();
      ok(Y.checks(top, get).some(x => x.sev === 'error' && /S1 places a system that isn't here any more/.test(x.text)), 'a missing system');
    } finally { done(); }
  });
  test('system: a label on a cable from above steps clear of what it would cover, nearest first', () => {
    const Y = LM.system, g = { ex: 400, ey: 400, dx: 0, dy: -1 }, d = [0, -1], lines = ['○ MicroD · End', 'RA-1'];
    eq(Y.clearUp(g, d, lines, []), { dx: 0, dy: 0 }, 'nothing in the way: where it always went');
    const at = Y.upLabel({ x: 400, y: 400 - 140 }, d, lines).hit;
    const box = { x0: at.x0 + 10, y0: at.y0 + 10, x1: at.x1 - 10, y1: at.y1 - 10 };
    const off = Y.clearUp(g, d, lines, [box]);
    ok(off.dx || off.dy, 'a box where its label goes moves it');
    const E = { x: 400 + off.dx * 4, y: 260 + off.dy * 4 }, h = Y.upLabel(E, d, lines).hit;
    ok(!(h.x0 < box.x1 && box.x0 < h.x1 && h.y0 < box.y1 && box.y0 < h.y1), 'clear of it now');
    ok(Math.abs(off.dx) * 4 <= (at.x1 - at.x0) + 12, 'by about its own width, no further');
    const moved = Y.clearUp(g, d, lines, [box], { dx: 0, dy: -30 });
    eq(moved, { dx: 0, dy: 0 }, 'a break put somewhere clear by hand stays there');
    const back = Y.clearUp(g, d, lines, [box], { dx: 1, dy: 1 });
    ok(back.dx || back.dy, 'one put onto a box by hand steps off it too');
  });
  test('system: a harness end marked as its device isn’t asked for in a system', () => {
    const { Y, s, a, c, h, get } = sysFixture();
    const ends = h.nodes.filter(M.isConn);
    ends[1].atDevice = true; ends[1].name = 'Fan motor';
    s.cables.push({ id: 'k1', kind: 'harness', harness: h.id, ends: { [ends[0].id]: { block: a.id, conn: c.id } }, lengthMm: null });
    eq(Y.endsOf(s.cables[0], h).map(n => n.id), [ends[0].id], 'only the end that plugs in');
    ok(!Y.checks(s, get).some(x => /isn't plugged in/.test(x.text)), 'no open-end warning for the device');
  });

  test('system: a harness built onto its device is drawn as itself, its far ends boxes or flying leads, and drags', () => {
    const { Y, s, a, c, h, d } = sysFixture();
    d.x = 300; // the fixture's device block, past where the drawing goes
    const [p1, p2] = h.nodes.filter(M.isConn);
    p2.atDevice = true; p2.name = 'Fan motor';
    const leads = M.addConnector(h, 640, 400, { family: 'flying', pins: 2, name: 'Thermistor' });
    leads.atDevice = true;
    M.addWire(h, { node: p1.id, pin: '1' }, { node: p2.id, pin: '1' }, { color: 'RD' });
    M.addWire(h, { node: p1.id, pin: '2' }, { node: p2.id, pin: '2' }, { color: 'BK' });
    M.addWire(h, { node: p1.id, pin: '3' }, { node: leads.id, pin: '1' }, { color: 'WH/BU' });
    s.cables.push({ id: 'k1', kind: 'harness', harness: h.id, ends: { [p1.id]: { block: a.id, conn: c.id } }, lengthMm: null });
    const get = id => (id === h.id ? h : null), D = Y.devLayout(s, get).get('k1');
    ok(D, 'the cable has a drawing');
    eq(D.paths.length, 3, 'a line per wire');
    eq(D.paths.map(p => p.color), ['#d8281c', '#1d1d1f', '#f4f4f4'], 'in their colors, the motor’s wires first');
    eq(D.paths[2].stripe, '#2563c9', 'a striped wire keeps its stripe');
    eq(D.boxes.filter(x => !x.leads).map(x => [x.label, x.lines]), [['Fan motor', ['Fan motor']]], 'the motor is a box with its name');
    eq(D.boxes.filter(x => x.leads).map(x => [x.label, x.dots.length]), [['Thermistor', 1]], 'flying leads are a box too, a dot per wire at it');
    ok(D.boxes[0].x > (a.x + a.w) * 4, 'out past the board, the way J1 leaves');
    const x0 = D.boxes[0].x;
    s.cables[0].devAt = { dx: 10, dy: -5 };
    const D2 = Y.devLayout(s, get).get('k1');
    eq([D2.boxes[0].x - x0, D2.boxes[0].y - D.boxes[0].y], [40, -20], 'dragged 10 mm right and 5 mm up');
    ok(Y.drawnExtent(s).x + Y.drawnExtent(s).w > a.x + a.w + 10, 'the drawing counts in the system’s extent');
    ok(!/"conns"|"mini"/.test(JSON.stringify(s.cables[0])), 'nothing derived is stored');
    // Through a splice: the board's wire meets a junction, and the devices beyond it are still reached.
    const sp = M.addNode(h, 'splice', 400, 300), m2 = M.addConnector(h, 640, 500, { family: 'generic-rect', pins: 2, name: 'Pump motor' });
    m2.atDevice = true;
    M.addWire(h, { node: p1.id, pin: '4' }, { node: sp.id }, { color: 'GN' });
    M.addWire(h, { node: sp.id }, { node: m2.id, pin: '1' }, { color: 'GN' });
    const D3 = Y.devLayout(s, get).get('k1');
    eq(D3.juncs.length, 1, 'the splice is a junction');
    ok(D3.boxes.some(b => b.label === 'Pump motor'), 'the motor past the splice is drawn');
    eq(D3.paths.length, 5, 'both halves of the spliced wire are drawn');
  });
  test('system: a device harness drawing steps clear of a block or another drawing where its boxes would go', () => {
    const { Y, s, a, c, h, d } = sysFixture();
    d.x = 300; // the fixture's device block, past where the drawing goes
    const [p1, p2] = h.nodes.filter(M.isConn);
    p2.atDevice = true; p2.name = 'Fan motor';
    M.addWire(h, { node: p1.id, pin: '1' }, { node: p2.id, pin: '1' }, { color: 'RD' });
    s.cables.push({ id: 'k1', kind: 'harness', harness: h.id, ends: { [p1.id]: { block: a.id, conn: c.id } }, lengthMm: null });
    const get = id => (id === h.id ? h : null), D = Y.devLayout(s, get).get('k1'), b0 = D.boxes[0];
    eq(D.at, { dx: 0, dy: 0 }, 'nothing in the way: where it always went');
    const blk = Y.addDrawn(s, 'device', { x: b0.x / 4 + 2, y: b0.y / 4 + 2 });
    blk.w = 20; blk.h = 10;
    const D2 = Y.devLayout(s, get).get('k1'), b1 = D2.boxes[0], z = { x0: blk.x * 4, y0: blk.y * 4, x1: (blk.x + 20) * 4, y1: (blk.y + 10) * 4 };
    ok(D2.at.dx || D2.at.dy, 'a block where its far end goes moves the drawing');
    ok(!(b1.x < z.x1 && z.x0 < b1.x + b1.w && b1.y < z.y1 && z.y0 < b1.y + b1.h), 'its box is clear of the block now');
    ok(!s.cables[0].devAt, 'and nothing is stored');
  });
  test('system: a device harness plugged into two connectors of one board goes round the board, not across it', () => {
    const { Y, s, a, c, h } = sysFixture();
    c.exit = 'right';
    const c2 = { id: 'c2', ref: 'J2', pins: [{ pin: '1' }, { pin: '2' }], x: 2, y: Math.max(4, a.h / 2), exit: 'left', used: true, placed: 'hand' };
    a.conns.push(c2);
    const [p1, p2] = h.nodes.filter(M.isConn);
    p2.atDevice = true; p2.name = 'Fan motor';
    const p3 = M.addConnector(h, 0, 300, { family: 'generic-rect', pins: 2 });
    M.addWire(h, { node: p1.id, pin: '1' }, { node: p2.id, pin: '1' }, { color: 'RD' });
    M.addWire(h, { node: p3.id, pin: '1' }, { node: p2.id, pin: '2' }, { color: 'YE' });
    M.addWire(h, { node: p3.id, pin: '2' }, { node: p2.id, pin: '3' }, { color: 'BK' });
    s.cables.push({ id: 'k1', kind: 'harness', harness: h.id, ends: { [p1.id]: { block: a.id, conn: c.id }, [p3.id]: { block: a.id, conn: c2.id } }, lengthMm: null });
    const get = id => (id === h.id ? h : null), D = Y.devLayout(s, get).get('k1');
    ok(D && D.boxes[0].x > (a.x + a.w) * 4, 'the motor is laid out off J1, past the board’s right side');
    const R = { x0: a.x * 4, y0: a.y * 4, x1: (a.x + a.w) * 4, y1: (a.y + a.h) * 4 };
    const inside = d => { const n = d.match(/-?\d+(\.\d+)?/g).map(Number); for (let i = 2; i + 1 < n.length; i += 2) if (n[i] > R.x0 + 1 && n[i] < R.x1 - 1 && n[i + 1] > R.y0 + 1 && n[i + 1] < R.y1 - 1) return true; return false; };
    const nums = d => d.match(/-?\d+(\.\d+)?/g).map(Number), fromJ2 = D.paths.filter(p => nums(p.d)[0] < (R.x0 + R.x1) / 2);
    eq(fromJ2.length, 2, 'J2’s two wires');
    ok(fromJ2.every(p => { const n = nums(p.d); for (let i = 1; i < n.length; i += 2) if (n[i] < R.y0 || n[i] > R.y1) return true; return false; }), 'go round the board, above or below it');
    ok(D.paths.every(p => !/C/.test(p.d)), 'at right angles, no wide curves');
    ok(!D.paths.some(p => inside(p.d)), 'no wire has a point inside the board');
  });
  test('system: turning the whole system 90° turns every block about the middle, and back', () => {
    const { Y, s, a, d } = sysFixture();
    s.cables.push({ id: 'k9', kind: 'link', ends: {}, routes: { x: { v: [1] } }, labelOff: { dx: 10, dy: 0 } });
    const right = d.x > a.x;
    Y.turnAll(s, 90);
    eq([a.rot, d.rot], [90, 90], 'each block turns as R turns it');
    ok(right && d.y > a.y + 10, 'the block that was to the right is now below');
    ok(!s.cables[0].routes, 'cables re-route');
    eq(s.cables[0].labelOff, { dx: -0, dy: 10 }, 'a dragged label turns with it');
    Y.turnAll(s, -90);
    eq([a.rot, d.rot], [0, 0], 'turned back');
    ok(d.x > a.x + 10, 'and the device is right of the board again');
  });
  test('nest: a mini view whose drawing changed since it resolved gets a fresh frame before a draw', () => {
    const { Y, top, a, sb, done } = nestFixture();
    try {
      const w0 = sb.mini.E.w;
      a.w += 200;
      eq(sb.mini.E.w, w0, 'stale until something resolves it');
      Y.freshMinis(top);
      ok(sb.mini.E.w > w0 + 150, 'the frame fits the wider drawing');
      const hd = Math.min(46, sb.h * 4 / 2) / 4;
      ok(sb.mini.oy >= hd, 'and stays under the header');
      eq([sb.w, sb.h], [150, 150], 'every placed system is the one fixed size, whatever its drawing');
      ok(sb.mini.ox >= 2 - 1e-6 && sb.mini.ox + sb.mini.E.w * sb.mini.f <= sb.w - 2 + 1e-6 && sb.mini.oy + sb.mini.E.h * sb.mini.f <= sb.h - 2 + 1e-6, 'and its drawing fits inside it');
      // Turned 270°, the header is on the block's own right side.
      sb.rot = 270; Y.freshMinis(top);
      const m = sb.mini, hd2 = Math.min(46, sb.w * 4 / 2) / 4;
      ok(m.ox + m.E.w * m.f <= sb.w - hd2 + 1e-6, 'a turned block keeps its drawing off the side its header is on');
    } finally { done(); }
  });
  test('system: a block’s name keeps its size, shrinks to half to fit, then ends in an ellipsis', () => {
    const Y = LM.system, F = Y.NAME_FS, room = 560;
    const short = Y.fitName('Fan', room);
    eq([short.text, short.fs], ['Fan', F], 'a short name at full size');
    const mid = 'Blower (L)', m = Y.fitName(mid, room);
    ok(m.text === mid && m.fs < F && m.fs >= F / 2, 'a longer one smaller, whole');
    const long = 'Humidifier Control Board (L), with a very long name indeed', l = Y.fitName(long, room);
    ok(l.fs === F / 2 && l.text.endsWith('…') && l.text.length < long.length, 'past half size it is cut with an ellipsis');
  });
  test('nest: a placed system’s connectors sit on its block’s edge, level with where they are in its mini view, and follow it', () => {
    const { Y, pump, a, j1, j2, sb, done } = nestFixture();
    try {
      ok(sb.mini && sb.mini.f > 0, 'the block has a mini view');
      const c0 = sb.conns[0], m = sb.mini, cx = m.ox + (a.x + j1.x + Y.TAB.w / 2 - m.E.x) * m.f, cy = m.oy + (a.y + j1.y + Y.TAB.h / 2 - m.E.y) * m.f;
      ok(Math.abs(c0.inner.x - cx) < 0.05 && Math.abs(c0.inner.y - cy) < 0.05, 'its lead runs in to the connector in the mini view');
      eq(c0.x, -c0.tw, 'the tab sits just outside the left edge, the way it leaves inside');
      ok(Math.abs(c0.y + Y.TAB.h / 2 - cy) < 0.05, 'level with the connector');
      const y0 = c0.y; j1.y += 30; Y.resolve();
      ok(sb.conns[0].y > y0, 'moved down in the child, it moves down the edge');
      // Dragged round to the top edge, it stays there, kept with the parent's block.
      sb.tabs[c0.id] = { edge: { side: 'top', t: 0.5 } }; Y.resolve();
      const c1 = sb.conns[0];
      eq([c1.y, Math.round(c1.x + c1.tw / 2), c1.exit0], [-Y.TAB.h, 75, 'top'], 'on the top edge, in the middle, leaving up');
      j1.y += 10; Y.resolve();
      eq(Math.round(sb.conns[0].x + sb.conns[0].tw / 2), 75, 'and stays put when the child changes');
      // An exit picked before (or set by a run drag) doesn't swing an edge tab's cable sideways.
      sb.tabs[c0.id].exit = 'right'; Y.resolve();
      eq([sb.conns[0].exit, Y.exitSide(sb, sb.conns[0])], [undefined, 'top'], 'an edge tab ignores an old exit and leaves straight up');
      ok(!/"mini"|"exit0"|"inner"/.test(JSON.stringify(sb)), 'the stored block keeps no mini view');
      void pump; void j2;
    } finally { done(); }
  });
  // ── The part library (parts.js) ──
  const P = LM.parts;
  P.setNamespace(NSP);
  const motor = (extra) => P.normalize(Object.assign({ id: 'pt-motor', kind: 'device', name: 'Gearmotor, 12 V', maker: 'Acme Motion', mpn: 'GM-12', mate: '', notes: '',
    pins: [{ id: '1', label: 'M+', color: 'RD', gauge: '22' }, { id: '2', label: 'M-', color: 'BK', gauge: '22' }, { id: '3', label: 'ENC_A', color: 'YE', gauge: '' }],
    updated: 1000, updatedBy: 'alice' }, extra || {}));
  test('parts: a device part places flying leads with its pins, net names, leads, and a link', () => {
    const h = harness('Parts'), n = P.apply(M.addConnector(h, 0, 0, { family: 'jst-ph', pins: 4 }), motor());
    eq([n.family, n.pins, n.pinNames, n.pinLabels, n.atDevice], ['flying', 3, ['1', '2', '3'], { 1: 'M+', 2: 'M-', 3: 'ENC_A' }, true]);
    eq(n.leads, { 1: { color: 'RD', gauge: '22' }, 2: { color: 'BK', gauge: '22' }, 3: { color: 'YE' } });
    eq([n.name, n.mate, n.mpn, n.part], ['Gearmotor, 12 V', 'Acme Motion GM-12', '', { id: 'pt-motor', name: 'Gearmotor, 12 V', stamp: '1000|alice' }]);
    eq(P.leadOf(n, '2'), { color: 'BK', gauge: '22' });
    eq(P.leadOf(Object.assign({}, n, { part: undefined }), '2'), null, 'an unlinked end gives no lead');
  });
  test('parts: a connector part places the mating housing, marked as its device', () => {
    const h = harness('Parts'), p = motor({ id: 'pt-mod', kind: 'connector', name: 'Sensor module', mpn: 'SM-4', mate: 'PHR-4', pins: [{ id: '1', label: 'VCC' }, { id: '2', label: 'GND' }, { id: '3' }, { id: '4' }] });
    const n = P.apply(M.addConnector(h, 0, 0), p);
    eq([n.family, n.pins, n.mpn, n.mate, n.atDevice, n.leads], ['jst-ph', 4, 'PHR-4', 'Acme Motion SM-4', true, undefined]);
    eq([P.housingFamily('43025-0400'), P.housingFamily('39-01-2040'), P.housingFamily('JST GHR-03'), P.housingFamily('S7.556')], ['molex-microfit', 'molex-minifit', 'jst-gh', 'generic-rect']);
  });
  test('parts: a newer library part is offered, says what changes, and Refresh keeps the end’s own fields', () => {
    clearNs();
    const h = harness('Parts'), n = P.apply(M.addConnector(h, 0, 0), motor());
    n.ref = 'M1';
    localStorage.setItem(NSP + 'parts', JSON.stringify({ 'parts/pt-motor.json': { sha: 'a', part: motor() } }));
    eq(P.stale(n), null, 'the same version is up to date');
    const v2 = motor({ updated: 2000, pins: [{ id: '1', label: 'MOTOR+', color: 'RD', gauge: '20' }, { id: '2', label: 'M-', color: 'BK', gauge: '20' }, { id: '3', label: 'ENC_A', color: 'YE' }] });
    localStorage.setItem(NSP + 'parts', JSON.stringify({ 'parts/pt-motor.json': { sha: 'b', part: v2 } }));
    const p = P.stale(n);
    ok(p && p.updated === 2000, 'the newer version is offered');
    eq(P.changes(n, p), ['net names', 'lead colors or gauges']);
    P.apply(n, p);
    eq([n.ref, n.pinLabels['1'], n.leads['1'].gauge, n.part.stamp], ['M1', 'MOTOR+', '20', '2000|alice']);
    eq(P.stale(n), null);
    clearNs();
  });
  test('parts: wires that differ from a linked end’s leads are listed', () => {
    const h = harness('Parts'), a = M.addConnector(h, 0, 0, { pins: 3 }), n = P.apply(M.addConnector(h, 300, 0), motor());
    M.addWire(h, { node: a.id, pin: '1' }, { node: n.id, pin: '1' }, { color: 'RD', gauge: '22' });
    const w2 = M.addWire(h, { node: a.id, pin: '2' }, { node: n.id, pin: '2' }, { color: 'WH', gauge: '24' });
    const off = P.mismatches(h, n);
    eq(off.map(m => [m.wire.id, m.pin, m.want]), [[w2.id, '2', { color: 'BK', gauge: '22' }]]);
  });
  test('parts: color names map to IEC codes, and unknown ones to nothing', () => {
    eq(['White', 'grey', 'White/Black', 'red-white', 'Purple', 'Natural', ''].map(c => P.colorCode(c, M.COLORS)), ['WH', 'GY', 'WH/BK', 'RD/WH', 'VT', '', '']);
  });
  test('parts: the library is read from parts/ only, and unchanged files aren’t read again', async () => {
    const hub = setup();
    const doc = p => stable({ schema: 1, id: p.id, part: p });
    hub.push(OWNER + '/loom_data', Object.assign(hub.files(OWNER + '/loom_data'), { 'parts/pt-motor.json': doc(motor()), 'parts/pt-fan.json': doc(motor({ id: 'pt-fan', name: 'Fan' })), 'parts/sub/x.json': doc(motor({ id: 'x' })), 'projects/nope.json': '{}' }));
    try {
      const r1 = await P.syncLib(opts(hub));
      eq([r1.count, r1.changed], [2, 2]);
      eq(P.all().map(p => p.name), ['Fan', 'Gearmotor, 12 V']);
      const n0 = hub.calls.length;
      const r2 = await P.syncLib(opts(hub));
      eq(r2.changed, 0);
      ok(!hub.calls.slice(n0).some(c => /\/git\/blobs\//.test(c)), 'no blob read when nothing changed');
      const files = hub.files(OWNER + '/loom_data'); delete files['parts/pt-fan.json'];
      hub.push(OWNER + '/loom_data', files);
      await P.syncLib(opts(hub));
      eq(P.all().map(p => p.id), ['pt-motor'], 'a part deleted from the repo leaves the library');
    } finally { clearNs(); }
  });
  (async () => {
    let failed = 0;
    for (const t of tests) {
      try { await t.fn(); results.push(`<div class="pass">✓ ${t.name}</div>`); }
      catch (e) { failed++; results.push(`<div class="fail">✗ ${t.name}\n  ${String(e && e.stack || e).replace(/</g, '&lt;')}</div>`); }
    }
    clearNs();
    out.innerHTML = `<p><b>${tests.length - failed} of ${tests.length} passed</b></p>` + results.join('');
    document.title = failed ? 'FAIL' : 'PASS';
  })().catch(e => { document.title = 'ERROR'; out.textContent = String(e && e.stack || e); });
})();
