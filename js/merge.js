// =====================================================================
// ÎMBINARE „TREI CĂI” PENTRU SINCRONIZARE (fără DOM, fără Firebase)
//
//   base  = ultima stare văzută din cloud (ce știa aplicația când ai început să editezi)
//   local = starea de pe telefonul tău acum
//   cloud = starea din cloud chiar acum (poate conține modificările altora)
//
// Se trimit în cloud doar câmpurile pe care le-ai schimbat TU față de `base`.
// Listele (jucători, prezenți, portari) se îmbină element cu element, ca două
// persoane care modifică jucători diferiți în același timp să nu se șteargă reciproc.
// =====================================================================

// Câmpurile sincronizate. passHash și createdAt NU sunt aici: nu se rescriu niciodată.
export const SYNC_FIELDS = [
  'groupName', 'players', 'presentIds', 'fixedGkIds', 'matchConfig', 'weights', 'lastMatch',
];

export function sameValue(a, b) {
  return JSON.stringify(a === undefined ? null : a) === JSON.stringify(b === undefined ? null : b);
}

// Îmbină liste de obiecte cu `id` (jucători).
export function mergeById(base, local, cloud) {
  const baseMap = new Map((base || []).map(x => [x.id, x]));
  const localMap = new Map((local || []).map(x => [x.id, x]));
  const result = [];
  const seen = new Set();

  for (const c of (cloud || [])) {
    seen.add(c.id);
    const b = baseMap.get(c.id);
    const l = localMap.get(c.id);
    if (!l) {
      // Lipsește local: dacă exista în base, l-ai șters tu -> rămâne șters.
      // Dacă nu exista în base, l-a adăugat altcineva -> se păstrează.
      if (!b) result.push(c);
    } else if (b && sameValue(l, b)) {
      result.push(c);   // tu nu l-ai modificat -> câștigă cloud
    } else {
      result.push(l);   // tu l-ai modificat (sau e nou și la tine) -> câștigă varianta ta
    }
  }
  // Adăugați local și absenți din cloud (inclusiv cei șterși de altcineva, dar modificați de tine)
  for (const l of (local || [])) {
    if (seen.has(l.id)) continue;
    const b = baseMap.get(l.id);
    if (!b || !sameValue(l, b)) result.push(l);
  }
  return result;
}

// Îmbină liste de id-uri (prezenți / portari fixi): (cloud + adăugate de tine) − eliminate de tine
export function mergeIdSet(base, local, cloud) {
  const b = new Set(base || []);
  const l = new Set(local || []);
  const out = new Set(cloud || []);
  for (const id of l) if (!b.has(id)) out.add(id);       // adăugate de tine
  for (const id of b) if (!l.has(id)) out.delete(id);    // eliminate de tine
  return Array.from(out);
}

// Calculează ce câmpuri se scriu în cloud. Returnează obiectul pentru `update`,
// mereu cu `updatedAt`. Dacă `base` e null (nu am primit încă nimic din cloud),
// se trimit toate câmpurile din local, ca la comportamentul vechi.
export function computeUpdates(base, local, cloud, now = Date.now()) {
  const updates = {};
  for (const f of SYNC_FIELDS) {
    if (local[f] === undefined) continue;
    const changed = !base || !sameValue(base[f], local[f]);
    if (!changed) continue;

    if (f === 'players' && base && Array.isArray(cloud && cloud.players)) {
      updates.players = mergeById(base.players, local.players, cloud.players);
    } else if ((f === 'presentIds' || f === 'fixedGkIds') && base && Array.isArray(cloud && cloud[f])) {
      updates[f] = mergeIdSet(base[f], local[f], cloud[f]);
    } else {
      updates[f] = local[f];
    }
  }
  updates.updatedAt = now;
  return updates;
}
