import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeById, mergeIdSet, computeUpdates, sameValue, SYNC_FIELDS } from '../js/merge.js';

const P = (id, atk = 5) => ({ id, name: id, atk, def: 5, pwr: 5, spd: 5, dri: 5, pas: 5, defaultGk: false });
const ids = list => list.map(x => x.id);

test('mergeById: doi oameni editează jucători DIFERIȚI -> ambele modificări rămân', () => {
  const base = [P('a'), P('b'), P('c')];
  const local = [P('a', 9), P('b'), P('c')];      // eu schimb a
  const cloud = [P('a'), P('b', 2), P('c')];      // altcineva a schimbat b
  const out = mergeById(base, local, cloud);
  assert.equal(out.find(p => p.id === 'a').atk, 9);
  assert.equal(out.find(p => p.id === 'b').atk, 2);
});

test('mergeById: același jucător editat de amândoi -> câștigă varianta mea (ultimul care salvează)', () => {
  const base = [P('a')];
  const out = mergeById(base, [P('a', 9)], [P('a', 3)]);
  assert.equal(out[0].atk, 9);
});

test('mergeById: jucătorul adăugat de altcineva NU dispare când salvez eu', () => {
  const base = [P('a')];
  const out = mergeById(base, [P('a', 8)], [P('a'), P('nou')]);
  assert.deepEqual(ids(out), ['a', 'nou']);
  assert.equal(out[0].atk, 8);
});

test('mergeById: jucătorul adăugat de mine apare, fără să-i șterg pe ai altora', () => {
  const base = [P('a')];
  const out = mergeById(base, [P('a'), P('eu')], [P('a'), P('altul')]);
  assert.deepEqual(ids(out).sort(), ['a', 'altul', 'eu']);
});

test('mergeById: jucătorul șters de mine dispare, ceilalți rămân', () => {
  const base = [P('a'), P('b')];
  const out = mergeById(base, [P('b')], [P('a'), P('b'), P('c')]);
  assert.deepEqual(ids(out), ['b', 'c']);
});

test('mergeById: jucătorul șters de altcineva și nemodificat de mine rămâne șters', () => {
  const base = [P('a'), P('b')];
  const out = mergeById(base, [P('a'), P('b')], [P('b')]);
  assert.deepEqual(ids(out), ['b']);
});

test('mergeById: șters de altcineva dar modificat de mine -> se păstrează modificarea mea', () => {
  const base = [P('a'), P('b')];
  const out = mergeById(base, [P('a', 9), P('b')], [P('b')]);
  assert.deepEqual(ids(out).sort(), ['a', 'b']);
});

test('mergeById: nu produce duplicate', () => {
  const base = [P('a')];
  const out = mergeById(base, [P('a', 7), P('x')], [P('a', 4), P('x')]);
  assert.equal(new Set(ids(out)).size, out.length);
});

test('mergeIdSet: prezențe bifate de oameni diferiți se adună', () => {
  assert.deepEqual(mergeIdSet(['a'], ['a', 'b'], ['a', 'c']).sort(), ['a', 'b', 'c']);
});

test('mergeIdSet: debifarea mea se aplică, bifările altora rămân', () => {
  assert.deepEqual(mergeIdSet(['a', 'b'], ['a'], ['a', 'b', 'c']).sort(), ['a', 'c']);
});

test('computeUpdates: trimite doar câmpurile schimbate de mine (+ updatedAt)', () => {
  const base = { groupName: 'G', players: [P('a')], presentIds: ['a'], fixedGkIds: [], matchConfig: { format: 6 }, weights: { w: 1 }, lastMatch: null };
  const local = { ...base, matchConfig: { format: 7 } };
  const u = computeUpdates(base, local, base, 123);
  assert.deepEqual(Object.keys(u).sort(), ['matchConfig', 'updatedAt']);
  assert.equal(u.updatedAt, 123);
  assert.deepEqual(u.matchConfig, { format: 7 });
});

test('computeUpdates: nu atinge niciodată passHash / createdAt', () => {
  const base = { players: [], presentIds: [], fixedGkIds: [], matchConfig: {}, weights: {}, lastMatch: null, groupName: 'G' };
  const local = { ...base, passHash: 'x', createdAt: 1, groupCode: 'c', players: [P('a')] };
  const u = computeUpdates(base, local, { ...base, passHash: 'y' });
  for (const k of Object.keys(u)) assert.ok(SYNC_FIELDS.includes(k) || k === 'updatedAt', k);
  assert.ok(!('passHash' in u));
  assert.ok(!('createdAt' in u));
});

test('computeUpdates: scenariu real — Ana adaugă un jucător, Bogdan schimbă prezența, în același timp', () => {
  const base = { groupName: 'G', players: [P('a'), P('b')], presentIds: ['a'], fixedGkIds: [], matchConfig: { format: 6 }, weights: {}, lastMatch: null };
  // Bogdan a scris deja în cloud: a bifat și pe b
  const cloud = { ...base, presentIds: ['a', 'b'] };
  // Ana (încă cu starea veche) adaugă un jucător nou
  const ana = { ...base, players: [P('a'), P('b'), P('nou')] };
  const u = computeUpdates(base, ana, cloud);
  assert.deepEqual(Object.keys(u).sort(), ['players', 'updatedAt']);  // Ana NU atinge presentIds
  assert.deepEqual(ids(u.players), ['a', 'b', 'nou']);
  const rezultat = { ...cloud, ...u };
  assert.deepEqual(rezultat.presentIds, ['a', 'b']);                  // bifarea lui Bogdan a rămas
});

test('computeUpdates: nicio schimbare -> doar updatedAt', () => {
  const s = { groupName: 'G', players: [P('a')], presentIds: [], fixedGkIds: [], matchConfig: {}, weights: {}, lastMatch: null };
  assert.deepEqual(Object.keys(computeUpdates(s, { ...s }, s)), ['updatedAt']);
});

test('computeUpdates: fără bază (prima scriere) trimite tot ce are local', () => {
  const local = { groupName: 'G', players: [P('a')], presentIds: ['a'], fixedGkIds: [], matchConfig: {}, weights: {}, lastMatch: null };
  const u = computeUpdates(null, local, {});
  for (const f of SYNC_FIELDS) assert.ok(f in u, f);
});

test('sameValue: tratează undefined ca null', () => {
  assert.equal(sameValue(undefined, null), true);
  assert.equal(sameValue({ a: 1 }, { a: 1 }), true);
  assert.equal(sameValue({ a: 1 }, { a: 2 }), false);
});
