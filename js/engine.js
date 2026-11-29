// =====================================================================
// MOTOR PUR DE CALCUL (fără DOM, fără Firebase) — testabil cu `npm test`
// Conține notele jucătorilor și algoritmul de echilibrare a echipelor.
// =====================================================================

export const DEFAULT_WEIGHTS = {
  ATT: { atk: 40, def: 5, pwr: 10, spd: 15, dri: 15, pas: 15 },
  MID: { atk: 15, def: 15, pwr: 10, spd: 15, dri: 20, pas: 25 },
  DEF: { atk: 5, def: 45, pwr: 20, spd: 10, dri: 5, pas: 15 },
};

export const FORMATS = [5, 6, 7, 8, 9, 10, 11, 12];

export function clampRating(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 5;
  return Math.max(1, Math.min(10, Math.round(n)));
}

export function getGeneralOvr(p) {
  const pas = p.pas != null ? p.pas : 5;
  return (p.atk + p.def + p.pwr + p.spd + p.dri + pas) / 6;
}

// Nota unui jucător pe un post (ATT / MID / DEF / GK), după ponderile date.
export function getPosRating(p, pos, weights) {
  if (pos === 'GK') return getGeneralOvr(p);
  const w = weights && weights[pos];
  if (!w) return getGeneralOvr(p);
  const pas = p.pas != null ? p.pas : 5;
  const totalW = (w.atk || 0) + (w.def || 0) + (w.pwr || 0) + (w.spd || 0) + (w.dri || 0) + (w.pas || 0);
  if (totalW <= 0) return getGeneralOvr(p);
  const raw =
    p.atk * (w.atk || 0) +
    p.def * (w.def || 0) +
    p.pwr * (w.pwr || 0) +
    p.spd * (w.spd || 0) +
    p.dri * (w.dri || 0) +
    pas   * (w.pas || 0);
  return raw / totalW;
}

export function getBestOutfieldPos(p, weights) {
  const rA = getPosRating(p, 'ATT', weights);
  const rM = getPosRating(p, 'MID', weights);
  const rD = getPosRating(p, 'DEF', weights);
  if (rA >= rM && rA >= rD) return { pos: 'ATT', val: rA };
  if (rD >= rM && rD >= rA) return { pos: 'DEF', val: rD };
  return { pos: 'MID', val: rM };
}

export function shuffleArray(arr, rng = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = a[i]; a[i] = a[j]; a[j] = tmp;
  }
  return a;
}

// Alocă jucătorii unui grup pe posturile din tactică (schimburi de 2 și de 3).
// rMap: Map(id -> { ATT, MID, DEF, GK })
export function optimizeOutfieldAssignment(group, tactic, rMap) {
  const slots = [];
  for (let i = 0; i < tactic.def; i++) slots.push('DEF');
  for (let i = 0; i < tactic.mid; i++) slots.push('MID');
  for (let i = 0; i < tactic.att; i++) slots.push('ATT');

  const n = group.length;
  const posArr = slots.slice();
  const val = (i, pos) => rMap.get(group[i].id)[pos];

  let improved = true;
  let guard = 0;
  while (improved && guard < 40) {
    improved = false;
    guard++;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const pi = posArr[i], pj = posArr[j];
        if (pi === pj) continue;
        if (val(i, pj) + val(j, pi) > val(i, pi) + val(j, pj) + 1e-9) {
          posArr[i] = pj;
          posArr[j] = pi;
          improved = true;
        }
      }
    }
    if (!improved && n >= 3) {
      for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
          for (let k = j + 1; k < n; k++) {
            const a = posArr[i], b = posArr[j], c = posArr[k];
            if (a === b || b === c || a === c) continue;
            const cur = val(i, a) + val(j, b) + val(k, c);
            const r1 = val(i, b) + val(j, c) + val(k, a);
            const r2 = val(i, c) + val(j, a) + val(k, b);
            if (r1 > cur + 1e-9 && r1 >= r2) {
              posArr[i] = b; posArr[j] = c; posArr[k] = a;
              improved = true;
            } else if (r2 > cur + 1e-9) {
              posArr[i] = c; posArr[j] = a; posArr[k] = b;
              improved = true;
            }
          }
        }
      }
    }
  }

  let sum = 0;
  const entries = [];
  for (let i = 0; i < n; i++) {
    const eff = val(i, posArr[i]);
    sum += eff;
    entries.push({ player: group[i], pos: posArr[i], eff: eff });
  }
  return { entries, sum };
}

// Generează echipele echilibrate prin încercări aleatoare (implicit 2.500).
//   attending   : jucătorii prezenți (obiecte cu id, atk, def, ...)
//   fixedGkIds  : Set cu id-urile portarilor fixi (0, 1 sau 2)
//   matchFormat : N pentru N vs N
//   slotsA/B    : locurile de câmp ale echipelor (după scăderea portarilor fixi)
//   tacticA/B   : { def, mid, att } — suma trebuie să fie egală cu slotsA/B
//   weights     : ponderile pe posturi
// Returnează { teamA, teamB, hasGkA, hasGkB } sau null dacă nu există încercări.
export function buildBalancedTeams(opts) {
  const {
    attending, fixedGkIds, matchFormat, slotsA, slotsB,
    tacticA, tacticB, weights,
    rng = Math.random, iterations = 2500,
  } = opts;

  const gks = attending.filter(p => fixedGkIds.has(p.id));
  const outfield = attending.filter(p => !fixedGkIds.has(p.id));

  const rMap = new Map();
  attending.forEach(p => {
    rMap.set(p.id, {
      ATT: getPosRating(p, 'ATT', weights),
      MID: getPosRating(p, 'MID', weights),
      DEF: getPosRating(p, 'DEF', weights),
      GK:  getPosRating(p, 'GK', weights),
    });
  });

  const sortedOut = outfield.slice().sort((a, b) => getGeneralOvr(b) - getGeneralOvr(a));
  const star1 = sortedOut[0] ? sortedOut[0].id : null;
  const star2 = sortedOut[1] ? sortedOut[1].id : null;

  let bestObj = Infinity;
  let bestRes = null;
  const pool = outfield.slice();

  for (let iter = 0; iter < iterations; iter++) {
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = pool[i]; pool[i] = pool[j]; pool[j] = tmp;
    }

    const gA = pool.slice(0, slotsA);
    const gB = pool.slice(slotsA, slotsA + slotsB);

    const resA = optimizeOutfieldAssignment(gA, tacticA, rMap);
    const resB = optimizeOutfieldAssignment(gB, tacticB, rMap);

    let gkA = null, gkB = null;
    if (gks.length === 2) {
      if (rng() < 0.5) { gkA = gks[0]; gkB = gks[1]; }
      else { gkA = gks[1]; gkB = gks[0]; }
    } else if (gks.length === 1) {
      gkA = gks[0];
    }

    const sumA = resA.sum + (gkA ? rMap.get(gkA.id).GK : 0);
    const sumB = resB.sum + (gkB ? rMap.get(gkB.id).GK : 0);
    const ovrA = sumA / matchFormat;
    const ovrB = sumB / matchFormat;

    const diff = Math.abs(ovrA - ovrB);
    const quality = ovrA + ovrB;

    // Cei mai buni 2 jucători de câmp nu trebuie să ajungă în aceeași echipă
    let starPenalty = 0;
    if (star1 && star2) {
      const has1A = gA.some(x => x.id === star1);
      const has2A = gA.some(x => x.id === star2);
      if (has1A === has2A) starPenalty = 0.35;
    }

    const obj = diff * 5.0 - quality * 0.22 + starPenalty;

    if (obj < bestObj) {
      bestObj = obj;
      bestRes = {
        teamA: gkA ? [{ player: gkA, pos: 'GK', eff: rMap.get(gkA.id).GK }].concat(resA.entries) : resA.entries,
        teamB: gkB ? [{ player: gkB, pos: 'GK', eff: rMap.get(gkB.id).GK }].concat(resB.entries) : resB.entries,
        hasGkA: Boolean(gkA),
        hasGkB: Boolean(gkB),
      };
    }
  }

  if (!bestRes) return null;

  const order = { GK: 0, DEF: 1, MID: 2, ATT: 3 };
  bestRes.teamA.sort((a, b) => order[a.pos] - order[b.pos] || b.eff - a.eff);
  bestRes.teamB.sort((a, b) => order[a.pos] - order[b.pos] || b.eff - a.eff);
  return bestRes;
}
