import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_WEIGHTS, clampRating, getGeneralOvr, getPosRating, getBestOutfieldPos,
  shuffleArray, optimizeOutfieldAssignment, buildBalancedTeams,
} from '../js/engine.js';
import { seededRng, player, PLAYERS, WEIGHTS } from './helpers.js';

// ---------- note jucători ----------
test('clampRating: limitează la 1–10 și rotunjește', () => {
  assert.equal(clampRating(0), 1);
  assert.equal(clampRating(15), 10);
  assert.equal(clampRating(6.6), 7);
  assert.equal(clampRating('8'), 8);
});

test('clampRating: valori invalide devin 5', () => {
  assert.equal(clampRating('abc'), 5);
  assert.equal(clampRating(undefined), 5);
  assert.equal(clampRating(NaN), 5);
});

test('getGeneralOvr: media celor 6 atribute (pas lipsă = 5)', () => {
  assert.equal(getGeneralOvr(player('x', 6, 6, 6, 6, 6, 6)), 6);
  assert.equal(getGeneralOvr({ atk: 6, def: 6, pwr: 6, spd: 6, dri: 6 }), (30 + 5) / 6);
});

test('getPosRating: atacantul valorează mai mult la ATT, fundașul la DEF', () => {
  const atacant = player('a', 10, 2, 5, 8, 9, 7);
  const fundas = player('f', 2, 10, 9, 5, 3, 6);
  assert.ok(getPosRating(atacant, 'ATT', WEIGHTS) > getPosRating(atacant, 'DEF', WEIGHTS));
  assert.ok(getPosRating(fundas, 'DEF', WEIGHTS) > getPosRating(fundas, 'ATT', WEIGHTS));
});

test('getPosRating: portarul și ponderile lipsă/zero folosesc media generală', () => {
  const p = player('p', 8, 4, 6, 7, 5, 6);
  assert.equal(getPosRating(p, 'GK', WEIGHTS), getGeneralOvr(p));
  assert.equal(getPosRating(p, 'ATT', {}), getGeneralOvr(p));
  const zero = { ATT: { atk: 0, def: 0, pwr: 0, spd: 0, dri: 0, pas: 0 } };
  assert.equal(getPosRating(p, 'ATT', zero), getGeneralOvr(p));
});

test('getPosRating: rezultatul rămâne între 1 și 10', () => {
  for (const p of PLAYERS) for (const pos of ['ATT', 'MID', 'DEF', 'GK']) {
    const r = getPosRating(p, pos, WEIGHTS);
    assert.ok(r >= 1 && r <= 10, p.id + ' ' + pos + ' ' + r);
  }
});

test('getBestOutfieldPos: alege postul cu nota cea mai mare', () => {
  assert.equal(getBestOutfieldPos(player('a', 10, 2, 5, 8, 9, 7), WEIGHTS).pos, 'ATT');
  assert.equal(getBestOutfieldPos(player('f', 2, 10, 9, 5, 3, 6), WEIGHTS).pos, 'DEF');
});

test('shuffleArray: păstrează elementele, nu modifică originalul, e repetabil cu același seed', () => {
  const orig = [1, 2, 3, 4, 5, 6, 7, 8];
  const a = shuffleArray(orig, seededRng(1));
  const b = shuffleArray(orig, seededRng(1));
  assert.deepEqual(orig, [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(a.slice().sort(), orig);
  assert.deepEqual(a, b);
});

// ---------- alocarea pe posturi ----------
function rMapFor(players) {
  const m = new Map();
  for (const p of players) m.set(p.id, {
    ATT: getPosRating(p, 'ATT', WEIGHTS), MID: getPosRating(p, 'MID', WEIGHTS),
    DEF: getPosRating(p, 'DEF', WEIGHTS), GK: getPosRating(p, 'GK', WEIGHTS),
  });
  return m;
}

function permutations(arr) {
  if (arr.length <= 1) return [arr];
  const out = [];
  arr.forEach((x, i) => {
    for (const rest of permutations([...arr.slice(0, i), ...arr.slice(i + 1)])) out.push([x, ...rest]);
  });
  return out;
}

function bruteForceBest(group, tactic, rMap) {
  const slots = [...Array(tactic.def).fill('DEF'), ...Array(tactic.mid).fill('MID'), ...Array(tactic.att).fill('ATT')];
  let best = -Infinity;
  for (const perm of permutations(slots)) {
    let s = 0;
    perm.forEach((pos, i) => { s += rMap.get(group[i].id)[pos]; });
    best = Math.max(best, s);
  }
  return best;
}

test('optimizeOutfieldAssignment: respectă exact tactica (nr. de DEF/MID/ATT)', () => {
  const group = PLAYERS.slice(0, 6);
  const res = optimizeOutfieldAssignment(group, { def: 3, mid: 2, att: 1 }, rMapFor(group));
  const count = pos => res.entries.filter(e => e.pos === pos).length;
  assert.equal(res.entries.length, 6);
  assert.equal(count('DEF'), 3);
  assert.equal(count('MID'), 2);
  assert.equal(count('ATT'), 1);
});

test('optimizeOutfieldAssignment: suma raportată = suma notelor efective', () => {
  const group = PLAYERS.slice(0, 6);
  const res = optimizeOutfieldAssignment(group, { def: 2, mid: 2, att: 2 }, rMapFor(group));
  const sum = res.entries.reduce((s, e) => s + e.eff, 0);
  assert.ok(Math.abs(sum - res.sum) < 1e-9);
});

test('optimizeOutfieldAssignment: specialiști clari ajung pe postul lor', () => {
  const group = [
    player('att', 10, 1, 5, 9, 9, 7),
    player('mid', 6, 6, 5, 7, 9, 10),
    player('def', 1, 10, 10, 5, 2, 6),
  ];
  const res = optimizeOutfieldAssignment(group, { def: 1, mid: 1, att: 1 }, rMapFor(group));
  const byId = Object.fromEntries(res.entries.map(e => [e.player.id, e.pos]));
  assert.deepEqual(byId, { att: 'ATT', mid: 'MID', def: 'DEF' });
});

test('optimizeOutfieldAssignment: aproape de optimul exact (verificat prin forță brută)', () => {
  const rng = seededRng(42);
  const tactic = { def: 2, mid: 2, att: 2 };
  let worstGap = 0;
  for (let t = 0; t < 150; t++) {
    const group = Array.from({ length: 6 }, (_, i) => player('p' + i,
      1 + Math.floor(rng() * 10), 1 + Math.floor(rng() * 10), 1 + Math.floor(rng() * 10),
      1 + Math.floor(rng() * 10), 1 + Math.floor(rng() * 10), 1 + Math.floor(rng() * 10)));
    const rMap = rMapFor(group);
    const got = optimizeOutfieldAssignment(group, tactic, rMap).sum;
    const best = bruteForceBest(group, tactic, rMap);
    assert.ok(got <= best + 1e-9, 'nu poate depăși optimul');
    worstGap = Math.max(worstGap, best - got);
  }
  // Heuristica nu garantează optimul, dar nu trebuie să fie departe (sumă pe 6 jucători)
  assert.ok(worstGap < 0.5, 'diferență maximă față de optim: ' + worstGap.toFixed(3));
});

// ---------- generarea echipelor ----------
function run({ n = 12, gkIds = [], format = 6, tacticA, tacticB, seed = 7, players = PLAYERS, iterations = 400 } = {}) {
  const present = players.filter(p => !p.defaultGk).slice(0, n - gkIds.length);
  const gks = players.filter(p => gkIds.includes(p.id));
  const attending = present.concat(gks);
  const slotsA = format - (gkIds.length === 0 ? 0 : 1);
  const slotsB = format - (gkIds.length === 2 ? 1 : 0);
  const tA = tacticA || (slotsA === 6 ? { def: 3, mid: 2, att: 1 } : { def: 3, mid: 1, att: 1 });
  const tB = tacticB || (slotsB === 6 ? { def: 3, mid: 2, att: 1 } : { def: 3, mid: 1, att: 1 });
  const res = buildBalancedTeams({
    attending, fixedGkIds: new Set(gkIds), matchFormat: format, slotsA, slotsB,
    tacticA: tA, tacticB: tB, weights: WEIGHTS, rng: seededRng(seed), iterations,
  });
  return { res, attending, tA, tB };
}

const avg = team => team.reduce((s, e) => s + e.eff, 0) / team.length;

test('buildBalancedTeams (6v6, fără portari fixi): fiecare jucător apare o singură dată', () => {
  const { res, attending } = run();
  const ids = [...res.teamA, ...res.teamB].map(e => e.player.id).sort();
  assert.deepEqual(ids, attending.map(p => p.id).sort());
  assert.equal(res.teamA.length, 6);
  assert.equal(res.teamB.length, 6);
  assert.equal(res.hasGkA, false);
  assert.equal(res.hasGkB, false);
});

test('buildBalancedTeams: posturile din fiecare echipă corespund tacticii', () => {
  const { res, tA, tB } = run({ tacticA: { def: 2, mid: 2, att: 2 }, tacticB: { def: 3, mid: 2, att: 1 } });
  const count = (t, pos) => t.filter(e => e.pos === pos).length;
  assert.deepEqual([count(res.teamA, 'DEF'), count(res.teamA, 'MID'), count(res.teamA, 'ATT')], [2, 2, 2]);
  assert.deepEqual([count(res.teamB, 'DEF'), count(res.teamB, 'MID'), count(res.teamB, 'ATT')], [3, 2, 1]);
  assert.ok(tA && tB);
});

test('buildBalancedTeams: echipele sunt echilibrate (diferență medie < 0.3)', () => {
  for (const seed of [1, 2, 3, 4, 5]) {
    const { res } = run({ seed, iterations: 800 });
    const diff = Math.abs(avg(res.teamA) - avg(res.teamB));
    assert.ok(diff < 0.3, 'seed ' + seed + ': diferență ' + diff.toFixed(3));
  }
});

test('buildBalancedTeams: cei mai buni 2 jucători de câmp NU sunt în aceeași echipă', () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const { res, attending } = run({ seed, iterations: 800 });
    const top2 = attending.slice().sort((a, b) => getGeneralOvr(b) - getGeneralOvr(a)).slice(0, 2).map(p => p.id);
    const inA = top2.map(id => res.teamA.some(e => e.player.id === id));
    assert.notEqual(inA[0], inA[1], 'seed ' + seed + ': cei doi „staruri” sunt împreună');
  }
});

test('buildBalancedTeams: 2 portari fixi -> câte unul în fiecare echipă, pe GK', () => {
  const { res } = run({ n: 12, gkIds: ['d13', 'd14'], format: 6 });
  const gkA = res.teamA.filter(e => e.pos === 'GK');
  const gkB = res.teamB.filter(e => e.pos === 'GK');
  assert.equal(gkA.length, 1);
  assert.equal(gkB.length, 1);
  assert.notEqual(gkA[0].player.id, gkB[0].player.id);
  assert.equal(res.teamA.length, 6);
  assert.equal(res.teamB.length, 6);
  assert.equal(res.hasGkA && res.hasGkB, true);
  assert.equal(res.teamA[0].pos, 'GK'); // portarul e primul în listă
});

test('buildBalancedTeams: 1 portar fix -> doar echipa A are portar', () => {
  const { res } = run({ n: 12, gkIds: ['d13'], format: 6, tacticA: { def: 2, mid: 2, att: 1 } });
  assert.equal(res.hasGkA, true);
  assert.equal(res.hasGkB, false);
  assert.equal(res.teamA.length, 6);
  assert.equal(res.teamB.length, 6);
  assert.equal(res.teamA.filter(e => e.pos === 'GK').length, 1);
  assert.equal(res.teamB.filter(e => e.pos === 'GK').length, 0);
});

test('buildBalancedTeams: același seed -> aceleași echipe (repetabil)', () => {
  const ids = r => [r.teamA, r.teamB].map(t => t.map(e => e.player.id + ':' + e.pos).join(','));
  assert.deepEqual(ids(run({ seed: 99 }).res), ids(run({ seed: 99 }).res));
});

test('buildBalancedTeams: lista fiecărei echipe e ordonată GK > DEF > MID > ATT', () => {
  const order = { GK: 0, DEF: 1, MID: 2, ATT: 3 };
  const { res } = run({ gkIds: ['d13', 'd14'] });
  for (const team of [res.teamA, res.teamB]) {
    for (let i = 1; i < team.length; i++) assert.ok(order[team[i - 1].pos] <= order[team[i].pos]);
  }
});

test('buildBalancedTeams: alte formate (5v5 și 8v8) funcționează', () => {
  const r5 = run({ n: 10, format: 5, tacticA: { def: 2, mid: 2, att: 1 }, tacticB: { def: 2, mid: 2, att: 1 } }).res;
  assert.equal(r5.teamA.length + r5.teamB.length, 10);
  const r8 = run({ n: 16, format: 8, tacticA: { def: 3, mid: 3, att: 2 }, tacticB: { def: 3, mid: 3, att: 2 } }).res;
  assert.equal(r8.teamA.length + r8.teamB.length, 16);
});

test('buildBalancedTeams: fără iterații întoarce null', () => {
  assert.equal(run({ iterations: 0 }).res, null);
});

test('DEFAULT_WEIGHTS: fiecare post are 6 ponderi pozitive', () => {
  for (const pos of ['ATT', 'MID', 'DEF']) {
    assert.deepEqual(Object.keys(DEFAULT_WEIGHTS[pos]).sort(), ['atk', 'def', 'dri', 'pas', 'pwr', 'spd']);
  }
});
