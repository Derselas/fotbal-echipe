// Generator pseudo-aleator cu seed (rezultate repetabile în teste)
export function seededRng(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function player(id, atk, def, pwr, spd, dri, pas, defaultGk = false) {
  return { id, name: id, atk, def, pwr, spd, dri, pas, defaultGk };
}

// 24 de jucători, aceiași ca „demo” din aplicație (ultimele două sunt portari)
export const PLAYERS = [
  player('d1', 7, 2, 5, 6, 7, 7), player('d2', 8, 5, 7, 8, 8, 7), player('d3', 4, 8, 8, 6, 5, 6),
  player('d4', 6, 7, 7, 7, 7, 8), player('d5', 3, 9, 9, 5, 4, 6), player('d6', 7, 6, 6, 8, 8, 8),
  player('d7', 5, 7, 8, 6, 6, 7), player('d8', 6, 6, 7, 7, 8, 8), player('d9', 4, 8, 7, 6, 5, 6),
  player('d10', 6, 6, 8, 5, 6, 7), player('d11', 8, 4, 7, 8, 7, 6), player('d12', 5, 8, 7, 7, 6, 7),
  player('d13', 4, 6, 7, 5, 4, 7, true), player('d14', 3, 5, 8, 6, 4, 6, true),
  player('d15', 6, 7, 8, 6, 6, 7), player('d16', 9, 3, 6, 9, 8, 7), player('d17', 4, 9, 8, 6, 5, 6),
  player('d18', 7, 6, 7, 7, 7, 8), player('d19', 6, 7, 6, 8, 7, 7), player('d20', 3, 8, 9, 5, 4, 5),
  player('d21', 8, 5, 6, 8, 9, 8), player('d22', 5, 7, 7, 7, 6, 7), player('d23', 7, 5, 6, 7, 6, 7),
  player('d24', 6, 6, 7, 6, 7, 7),
];

export const WEIGHTS = {
  ATT: { atk: 40, def: 5, pwr: 10, spd: 15, dri: 15, pas: 15 },
  MID: { atk: 15, def: 15, pwr: 10, spd: 15, dri: 20, pas: 25 },
  DEF: { atk: 5, def: 45, pwr: 20, spd: 10, dri: 5, pas: 15 },
};
