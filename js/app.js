import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import { getFirestore, doc, getDoc, onSnapshot, setDoc, runTransaction } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  DEFAULT_WEIGHTS, FORMATS, clampRating, getGeneralOvr, shuffleArray,
  getPosRating as enginePosRating,
  getBestOutfieldPos as engineBestOutfieldPos,
  buildBalancedTeams,
} from './engine.js';
import { computeUpdates } from './merge.js';

// =====================================================================
// 1. CONFIGURAȚIE FIREBASE, MULTI-GRUP & SAFE LOCALSTORAGE
// =====================================================================
const firebaseConfig = {
  apiKey: "AIzaSyCtN_iuVZhBeujLfown3YgqI9Rnv0pjpD8",
  authDomain: "fotbal-app-a5600.firebaseapp.com",
  projectId: "fotbal-app-a5600",
  storageBucket: "fotbal-app-a5600.firebasestorage.app",
  messagingSenderId: "898850231053",
  appId: "1:898850231053:web:b8b8749aaef82abbc0d644",
  measurementId: "G-CYJ7ZK984R"
};

const STORAGE_KEY_BASE = 'fotbal_manager_cloud_v1';
const FIRESTORE_COLLECTION = 'fotbal_app';
const DEFAULT_GROUP_DOC_ID = 'main_state';
const DEFAULT_GROUP_CODE = 'miuta-in-ardeal';
const DEFAULT_GROUP_NAME = 'Miuta in Ardeal';
const DEFAULT_GROUP_ALIASES = new Set(['miuta-in-ardeal', 'admin', 'main_state']);

const activeGroup = {
  docId: DEFAULT_GROUP_DOC_ID,
  code: DEFAULT_GROUP_CODE,
  name: DEFAULT_GROUP_NAME,
  passHash: null,
};

let firebaseApp = null;
let memoryFallback = null;
let db = null;
let mainDocRef = null;
let unsubscribeSnapshot = null;
let isCloudConnected = false;
let cloudSaveTimer = null;
let retryTimer = null;
let retryDelay = 5000;
let syncBase = null;          // ultima stare văzută din cloud (baza îmbinării)
let dirty = false;            // există modificări locale încă nesalvate în cloud
let changeSeq = 0;            // crește la fiecare modificare locală
let pushChain = Promise.resolve();

function ensureFirebaseDb() {
  if (db) return db;
  firebaseApp = initializeApp(firebaseConfig);
  db = getFirestore(firebaseApp);
  return db;
}

function getGroupStorageKey() {
  return activeGroup.docId === DEFAULT_GROUP_DOC_ID
    ? STORAGE_KEY_BASE
    : STORAGE_KEY_BASE + '_' + activeGroup.code;
}

function safeLoadLocal() {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(getGroupStorageKey());
      if (raw) return JSON.parse(raw);
    }
  } catch (e) {
    // Fallback silențios
  }
  return memoryFallback;
}

function safeSaveLocal(payload) {
  memoryFallback = payload;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(getGroupStorageKey(), JSON.stringify(payload));
    }
  } catch (e) {
    // Păstrat în memorie pe durata sesiunii
  }
}

function setSyncStatus(live) {
  isCloudConnected = live;
  const badge = document.getElementById('syncBadge');
  if (!badge) return;
  if (live) {
    badge.className = 'sync-badge live';
    badge.textContent = '🟢 Cloud Live';
  } else {
    badge.className = 'sync-badge offline';
    badge.textContent = '🟡 Local (Offline)';
  }
}

// =====================================================================
// 2. CONSTANTE & 24 JUCĂTORI DEMO
// =====================================================================
const DEMO_PLAYERS = [
  { id: 'd1',  name: 'Dănuț',        atk: 7, def: 2, pwr: 5, spd: 6, dri: 7, pas: 7, defaultGk: false },
  { id: 'd2',  name: 'Andrei M.',    atk: 8, def: 5, pwr: 7, spd: 8, dri: 8, pas: 7, defaultGk: false },
  { id: 'd3',  name: 'Mihai R.',     atk: 4, def: 8, pwr: 8, spd: 6, dri: 5, pas: 6, defaultGk: false },
  { id: 'd4',  name: 'Vlad C.',      atk: 6, def: 7, pwr: 7, spd: 7, dri: 7, pas: 8, defaultGk: false },
  { id: 'd5',  name: 'Radu P.',      atk: 3, def: 9, pwr: 9, spd: 5, dri: 4, pas: 6, defaultGk: false },
  { id: 'd6',  name: 'Bogdan T.',    atk: 7, def: 6, pwr: 6, spd: 8, dri: 8, pas: 8, defaultGk: false },
  { id: 'd7',  name: 'Ionuț D.',     atk: 5, def: 7, pwr: 8, spd: 6, dri: 6, pas: 7, defaultGk: false },
  { id: 'd8',  name: 'Alex B.',      atk: 6, def: 6, pwr: 7, spd: 7, dri: 8, pas: 8, defaultGk: false },
  { id: 'd9',  name: 'Florin N.',    atk: 4, def: 8, pwr: 7, spd: 6, dri: 5, pas: 6, defaultGk: false },
  { id: 'd10', name: 'Ștefan G.',    atk: 6, def: 6, pwr: 8, spd: 5, dri: 6, pas: 7, defaultGk: false },
  { id: 'd11', name: 'Sorin L.',     atk: 8, def: 4, pwr: 7, spd: 8, dri: 7, pas: 6, defaultGk: false },
  { id: 'd12', name: 'Răzvan K.',    atk: 5, def: 8, pwr: 7, spd: 7, dri: 6, pas: 7, defaultGk: false },
  { id: 'd13', name: 'Marius (GK)',  atk: 4, def: 6, pwr: 7, spd: 5, dri: 4, pas: 7, defaultGk: true  },
  { id: 'd14', name: 'Cristi (GK)',  atk: 3, def: 5, pwr: 8, spd: 6, dri: 4, pas: 6, defaultGk: true  },
  { id: 'd15', name: 'Cătălin H.',   atk: 6, def: 7, pwr: 8, spd: 6, dri: 6, pas: 7, defaultGk: false },
  { id: 'd16', name: 'Dragoș F.',    atk: 9, def: 3, pwr: 6, spd: 9, dri: 8, pas: 7, defaultGk: false },
  { id: 'd17', name: 'Tudor E.',     atk: 4, def: 9, pwr: 8, spd: 6, dri: 5, pas: 6, defaultGk: false },
  { id: 'd18', name: 'Paul O.',      atk: 7, def: 6, pwr: 7, spd: 7, dri: 7, pas: 8, defaultGk: false },
  { id: 'd19', name: 'Lucian I.',    atk: 6, def: 7, pwr: 6, spd: 8, dri: 7, pas: 7, defaultGk: false },
  { id: 'd20', name: 'Mircea Z.',    atk: 3, def: 8, pwr: 9, spd: 5, dri: 4, pas: 5, defaultGk: false },
  { id: 'd21', name: 'Eduard A.',    atk: 8, def: 5, pwr: 6, spd: 8, dri: 9, pas: 8, defaultGk: false },
  { id: 'd22', name: 'Valentin U.',  atk: 5, def: 7, pwr: 7, spd: 7, dri: 6, pas: 7, defaultGk: false },
  { id: 'd23', name: 'Cosmin S.',    atk: 7, def: 5, pwr: 6, spd: 7, dri: 6, pas: 7, defaultGk: false },
  { id: 'd24', name: 'Gabi V.',      atk: 6, def: 6, pwr: 7, spd: 6, dri: 7, pas: 7, defaultGk: false },
];

const TACTIC_PRESETS = {
  4:  [ { l: '2-1-1', d: 2, m: 1, a: 1 }, { l: '1-2-1', d: 1, m: 2, a: 1 }, { l: '2-2-0', d: 2, m: 2, a: 0 } ],
  5:  [ { l: '2-2-1', d: 2, m: 2, a: 1 }, { l: '2-1-2', d: 2, m: 1, a: 2 }, { l: '3-1-1', d: 3, m: 1, a: 1 } ],
  6:  [ { l: '3-2-1', d: 3, m: 2, a: 1 }, { l: '2-3-1', d: 2, m: 3, a: 1 }, { l: '2-2-2', d: 2, m: 2, a: 2 } ],
  7:  [ { l: '3-2-2', d: 3, m: 2, a: 2 }, { l: '3-3-1', d: 3, m: 3, a: 1 }, { l: '2-3-2', d: 2, m: 3, a: 2 } ],
  8:  [ { l: '3-3-2', d: 3, m: 3, a: 2 }, { l: '3-4-1', d: 3, m: 4, a: 1 }, { l: '4-2-2', d: 4, m: 2, a: 2 } ],
  9:  [ { l: '3-4-2', d: 3, m: 4, a: 2 }, { l: '4-3-2', d: 4, m: 3, a: 2 }, { l: '4-4-1', d: 4, m: 4, a: 1 } ],
  10: [ { l: '4-4-2', d: 4, m: 4, a: 2 }, { l: '4-3-3', d: 4, m: 3, a: 3 }, { l: '3-5-2', d: 3, m: 5, a: 2 }, { l: '4-2-4', d: 4, m: 2, a: 4 } ],
  11: [ { l: '4-4-3', d: 4, m: 4, a: 3 }, { l: '4-5-2', d: 4, m: 5, a: 2 }, { l: '5-3-3', d: 5, m: 3, a: 3 } ],
  12: [ { l: '4-4-4', d: 4, m: 4, a: 4 }, { l: '4-5-3', d: 4, m: 5, a: 3 }, { l: '5-4-3', d: 5, m: 4, a: 3 } ],
};

const ATTR_META = [
  { k: 'atk', label: 'Atac (ATK)',     color: 'var(--rose)' },
  { k: 'def', label: 'Apărare (DEF)',  color: 'var(--sky)' },
  { k: 'pwr', label: 'Putere (PWR)',   color: 'var(--amber)' },
  { k: 'spd', label: 'Viteză (SPD)',   color: 'var(--emerald-hover)' },
  { k: 'dri', label: 'Dribling (DRI)', color: 'var(--purple)' },
  { k: 'pas', label: 'Pase (PAS)',     color: 'var(--yellow)' },
];

// =====================================================================
// 3. STAREA APLICAȚIEI
// =====================================================================
const state = {
  players: [],
  weights: cloneObj(DEFAULT_WEIGHTS),
  activeTab: 'squad',
  matchFormat: 6,
  presentIds: new Set(),
  fixedGkIds: new Set(),
  tacticA: { def: 3, mid: 2, att: 1 },
  tacticB: { def: 3, mid: 2, att: 1 },
  lastMatch: null,
  swapSel: null,
};

// Variante legate de ponderile curente din state (motorul pur primește ponderile explicit)
function getPosRating(p, pos) {
  return enginePosRating(p, pos, state.weights);
}

function getBestOutfieldPos(p) {
  return engineBestOutfieldPos(p, state.weights);
}

// =====================================================================
// 4. UTILITARE, SERIALIZARE & SINCRONIZARE FIRESTORE
// =====================================================================
function cloneObj(o) {
  return JSON.parse(JSON.stringify(o));
}

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Construiește payload-ul exact pentru Firestore & localStorage
function buildSerializableState() {
  const payload = {
    groupName: activeGroup.name || DEFAULT_GROUP_NAME,
    groupCode: activeGroup.code || DEFAULT_GROUP_CODE,
    players: state.players,
    presentIds: Array.from(state.presentIds),
    fixedGkIds: Array.from(state.fixedGkIds),
    matchConfig: {
      format: state.matchFormat,
      tacticA: { def: state.tacticA.def, mid: state.tacticA.mid, att: state.tacticA.att },
      tacticB: { def: state.tacticB.def, mid: state.tacticB.mid, att: state.tacticB.att },
    },
    weights: cloneObj(state.weights),
    lastMatch: state.lastMatch ? cloneObj(state.lastMatch) : null,
    updatedAt: Date.now(),
  };
  if (activeGroup.passHash) {
    payload.passHash = activeGroup.passHash;
  }
  return payload;
}

// Aplică starea primită din Firestore sau localStorage
function applySerializedState(data) {
  if (!data || typeof data !== 'object') return false;

  if (typeof data.groupName === 'string' && data.groupName.trim()) {
    activeGroup.name = data.groupName.trim();
    updateGroupHeaderUI();
  }
  if (typeof data.passHash === 'string' && data.passHash) {
    activeGroup.passHash = data.passHash;
  }

  if (Array.isArray(data.players)) {
    state.players = data.players.map((p, i) => ({
      id: String(p.id || ('p-' + i)),
      name: String(p.name || ('Jucător ' + (i + 1))),
      atk: clampRating(p.atk),
      def: clampRating(p.def),
      pwr: clampRating(p.pwr),
      spd: clampRating(p.spd),
      dri: clampRating(p.dri),
      pas: clampRating(p.pas != null ? p.pas : 5),
      defaultGk: Boolean(p.defaultGk),
    }));
  }

  if (data.weights && data.weights.ATT && data.weights.MID && data.weights.DEF) {
    const w = cloneObj(data.weights);
    ['ATT', 'MID', 'DEF'].forEach(pos => {
      if (w[pos].pas == null) {
        w[pos] = cloneObj(DEFAULT_WEIGHTS[pos]);
      }
    });
    state.weights = w;
  }

  if (Array.isArray(data.presentIds)) {
    const validIds = new Set(state.players.map(p => p.id));
    state.presentIds = new Set(data.presentIds.filter(id => validIds.has(id)));
  }

  if (Array.isArray(data.fixedGkIds)) {
    state.fixedGkIds = new Set(data.fixedGkIds.filter(id => state.presentIds.has(id)));
  }

  if (data.matchConfig) {
    const fmt = Number(data.matchConfig.format);
    if (FORMATS.includes(fmt)) state.matchFormat = fmt;
    if (data.matchConfig.tacticA) {
      state.tacticA = {
        def: Number(data.matchConfig.tacticA.def) || 0,
        mid: Number(data.matchConfig.tacticA.mid) || 0,
        att: Number(data.matchConfig.tacticA.att) || 0,
      };
    }
    if (data.matchConfig.tacticB) {
      state.tacticB = {
        def: Number(data.matchConfig.tacticB.def) || 0,
        mid: Number(data.matchConfig.tacticB.mid) || 0,
        att: Number(data.matchConfig.tacticB.att) || 0,
      };
    }
  }

  if (data.lastMatch !== undefined) {
    state.lastMatch = data.lastMatch ? cloneObj(data.lastMatch) : null;
  }

  return true;
}

// Salvează imediat în localStorage și sincronizează în Cloud (cu debounce opțional)
function persistState(debounceMs = 0) {
  const payload = buildSerializableState();
  safeSaveLocal(payload);
  updateHeaderStats();

  if (!mainDocRef) return;

  changeSeq++;
  dirty = true;
  clearTimeout(cloudSaveTimer);
  clearTimeout(retryTimer);
  cloudSaveTimer = null;

  if (debounceMs > 0) {
    cloudSaveTimer = setTimeout(() => { cloudSaveTimer = null; queuePush(); }, debounceMs);
  } else {
    queuePush();
  }
}

// Scrierile se fac una după alta (niciodată două în paralel)
function queuePush() {
  pushChain = pushChain.then(runPush);
}

// Scrie în cloud DOAR ce ai schimbat tu, într-o tranzacție: citește starea curentă din cloud,
// îmbină modificările tale peste ea și scrie rezultatul. Modificările altora nu se mai pierd.
async function runPush() {
  const ref = mainDocRef;
  if (!ref) return;
  const seqAtStart = changeSeq;
  const local = buildSerializableState();
  const baseAtStart = syncBase;

  try {
    const merged = await runTransaction(ensureFirebaseDb(), async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        tx.set(ref, local);
        return local;
      }
      const cloud = snap.data();
      const updates = computeUpdates(baseAtStart, local, cloud);
      tx.update(ref, updates);
      return Object.assign({}, cloud, updates);
    });

    if (ref !== mainDocRef) return;   // între timp ai schimbat grupul
    retryDelay = 5000;
    setSyncStatus(true);

    if (seqAtStart === changeSeq) {
      // Nicio modificare nouă cât a durat scrierea: preluăm și ce au schimbat ceilalți
      applySerializedState(merged);
      safeSaveLocal(buildSerializableState());
      syncBase = cloneObj(buildSerializableState());
      dirty = false;
      renderActiveTab();
    } else {
      // Ai mai editat între timp: următoarea scriere (deja programată) le trimite pe acelea
      syncBase = cloneObj(local);
    }
  } catch (err) {
    setSyncStatus(false);
    if (ref !== mainDocRef) return;
    // Reîncearcă (ex.: ai pierdut conexiunea), cu pauză tot mai mare
    clearTimeout(retryTimer);
    retryTimer = setTimeout(queuePush, retryDelay);
    retryDelay = Math.min(retryDelay * 2, 60000);
  }
}

function updateHeaderStats() {
  const el = document.getElementById('headerStats');
  if (!el) return;
  const gks = state.players.filter(p => p.defaultGk).length;
  el.innerHTML = 'Lot: <strong style="color:var(--text-strong);">' + state.players.length + '</strong> &nbsp;•&nbsp; Portari: <strong style="color:var(--yellow);">' + gks + '</strong>';
}

function renderActiveTab() {
  updateHeaderStats();
  if (state.activeTab === 'squad') renderSquad();
  if (state.activeTab === 'match') renderMatchTab();
  if (state.activeTab === 'teams') renderTeamsTab();
  if (state.activeTab === 'settings') renderSettingsTab();
}

function showToast(msg, type) {
  const cont = document.getElementById('toastContainer');
  if (!cont) return;
  const el = document.createElement('div');
  el.className = 'toast' + (type === 'warn' ? ' warn' : type === 'err' ? ' err' : '');
  const ico = type === 'err' ? '⚠️' : type === 'warn' ? 'ℹ️' : '✅';
  el.innerHTML = '<span>' + ico + '</span><span>' + esc(msg) + '</span>';
  cont.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s ease';
    setTimeout(() => el.remove(), 260);
  }, 3000);
}

// Modal confirmare personalizat
let confirmCb = null;
function openConfirm(title, message, onOk, okLabel) {
  document.getElementById('confirmTitle').textContent = title;
  document.getElementById('confirmMsg').textContent = message;
  const btn = document.getElementById('confirmOkBtn');
  btn.textContent = okLabel || 'Confirmă';
  confirmCb = onOk;
  btn.onclick = () => {
    const cb = confirmCb;
    closeConfirm();
    if (cb) cb();
  };
  document.getElementById('confirmModal').classList.remove('hidden');
}

function closeConfirm() {
  document.getElementById('confirmModal').classList.add('hidden');
  confirmCb = null;
}

// =====================================================================
// 5. CONECTARE REAL-TIME LA CLOUD FIRESTORE
// =====================================================================
function stopFirebaseSync() {
  if (cloudSaveTimer) {
    clearTimeout(cloudSaveTimer);
    cloudSaveTimer = null;
  }
  if (typeof unsubscribeSnapshot === 'function') {
    try { unsubscribeSnapshot(); } catch (e) {}
    unsubscribeSnapshot = null;
  }
  clearTimeout(retryTimer);
  retryTimer = null;
  retryDelay = 5000;
  syncBase = null;
  dirty = false;
  mainDocRef = null;
  setSyncStatus(false);
}

function initFirebaseSync() {
  stopFirebaseSync();
  try {
    const firestore = ensureFirebaseDb();
    mainDocRef = doc(firestore, FIRESTORE_COLLECTION, activeGroup.docId);

    unsubscribeSnapshot = onSnapshot(
      mainDocRef,
      (snap) => {
        setSyncStatus(true);
        if (snap.exists()) {
          // Ai modificări locale nesalvate: nu le suprascrie, se îmbină la următoarea scriere
          if (dirty) return;
          const cloudData = snap.data();
          applySerializedState(cloudData);
          safeSaveLocal(buildSerializableState());
          syncBase = cloneObj(buildSerializableState());
          renderActiveTab();
        } else if (activeGroup.docId === DEFAULT_GROUP_DOC_ID) {
          // Doar dacă documentul principal nu există deloc încă în Firestore
          const initialPayload = buildSerializableState();
          setDoc(mainDocRef, initialPayload).catch(() => setSyncStatus(false));
          syncBase = cloneObj(initialPayload);
        }
      },
      () => {
        setSyncStatus(false);
      }
    );
  } catch (err) {
    setSyncStatus(false);
  }
}

// =====================================================================
// 6. NAVIGARE TAB-URI
// =====================================================================
function switchTab(tab) {
  state.activeTab = tab;
  ['squad', 'match', 'teams', 'settings'].forEach(t => {
    document.getElementById('tab-' + t).classList.toggle('hidden', t !== tab);
    document.getElementById('tab-btn-' + t).classList.toggle('active', t === tab);
  });
  renderActiveTab();
}

// =====================================================================
// 7. TAB 1: LOT JUCĂTORI (CRUD + BACKUP)
// =====================================================================
function renderSquad() {
  const q = (document.getElementById('squadSearch').value || '').trim().toLowerCase();
  const grid = document.getElementById('squadGrid');
  const list = state.players
    .filter(p => p.name.toLowerCase().includes(q))
    .sort((a, b) => getGeneralOvr(b) - getGeneralOvr(a));

  if (list.length === 0) {
    grid.innerHTML = '<div class="card" style="grid-column:1/-1; text-align:center; color:var(--text-muted);">Nu a fost găsit niciun jucător. Apasă pe <strong>＋ Adaugă Jucător</strong>.</div>';
    return;
  }

  grid.innerHTML = list.map(p => {
    const ovr = getGeneralOvr(p);
    const best = getBestOutfieldPos(p);
    const mainPos = p.defaultGk ? 'GK' : best.pos;
    return (
      '<div class="player-card">' +
        '<div class="player-card-head">' +
          '<div style="min-width:0;">' +
            '<div class="player-name-row">' +
              '<span class="player-name">' + esc(p.name) + '</span>' +
              '<span class="badge badge-' + mainPos + '">' + (p.defaultGk ? '🧤 GK' : mainPos) + '</span>' +
            '</div>' +
            '<div class="player-meta">' +
              'Overall: <strong>' + ovr.toFixed(1) + '</strong> &nbsp;•&nbsp; ' +
              (p.defaultGk
                ? '<strong style="color:var(--yellow);">Portar dedicat</strong>'
                : 'Pe ' + best.pos + ': <strong>' + best.val.toFixed(1) + '</strong>') +
            '</div>' +
          '</div>' +
          '<div style="display:flex; gap:6px; flex-shrink:0;">' +
            '<button type="button" class="icon-btn" title="Editează" onclick="openPlayerModal(\'' + esc(p.id) + '\')">✏️</button>' +
            '<button type="button" class="icon-btn del" title="Șterge" onclick="confirmDeletePlayer(\'' + esc(p.id) + '\')">🗑️</button>' +
          '</div>' +
        '</div>' +
        '<div class="attr-mini-grid">' +
          '<div class="attr-mini"><span style="color:var(--rose);">ATK</span><strong>' + p.atk + '</strong></div>' +
          '<div class="attr-mini"><span style="color:var(--sky);">DEF</span><strong>' + p.def + '</strong></div>' +
          '<div class="attr-mini"><span style="color:var(--amber);">PWR</span><strong>' + p.pwr + '</strong></div>' +
          '<div class="attr-mini"><span style="color:var(--emerald-hover);">SPD</span><strong>' + p.spd + '</strong></div>' +
          '<div class="attr-mini"><span style="color:var(--purple);">DRI</span><strong>' + p.dri + '</strong></div>' +
          '<div class="attr-mini"><span style="color:var(--yellow);">PAS</span><strong style="color:var(--yellow);">' + p.pas + '</strong></div>' +
        '</div>' +
      '</div>'
    );
  }).join('');
}

function openPlayerModal(id) {
  const modal = document.getElementById('playerModal');
  const title = document.getElementById('playerModalTitle');
  if (id) {
    const p = state.players.find(x => x.id === id);
    if (!p) return;
    title.textContent = 'Editează Jucător';
    document.getElementById('editPlayerId').value = p.id;
    document.getElementById('fName').value = p.name;
    ['atk', 'def', 'pwr', 'spd', 'dri', 'pas'].forEach(k => {
      document.getElementById('in-' + k).value = p[k];
    });
    document.getElementById('in-defaultGk').checked = Boolean(p.defaultGk);
  } else {
    title.textContent = 'Adaugă Jucător Nou';
    document.getElementById('editPlayerId').value = '';
    document.getElementById('fName').value = '';
    ['atk', 'def', 'pwr', 'spd', 'dri', 'pas'].forEach(k => (document.getElementById('in-' + k).value = 6));
    document.getElementById('in-defaultGk').checked = false;
  }
  updateModalPreview();
  modal.classList.remove('hidden');
  setTimeout(() => document.getElementById('fName').focus(), 40);
}

function closePlayerModal() {
  document.getElementById('playerModal').classList.add('hidden');
}

function updateModalPreview() {
  const tmp = {
    atk: clampRating(document.getElementById('in-atk').value),
    def: clampRating(document.getElementById('in-def').value),
    pwr: clampRating(document.getElementById('in-pwr').value),
    spd: clampRating(document.getElementById('in-spd').value),
    dri: clampRating(document.getElementById('in-dri').value),
    pas: clampRating(document.getElementById('in-pas').value),
    defaultGk: document.getElementById('in-defaultGk').checked,
  };
  ['atk', 'def', 'pwr', 'spd', 'dri', 'pas'].forEach(k => {
    document.getElementById('out-' + k).textContent = tmp[k];
  });
  document.getElementById('previewOvr').textContent = getGeneralOvr(tmp).toFixed(1);
  const badge = document.getElementById('previewBestPos');
  if (tmp.defaultGk) {
    badge.className = 'badge badge-GK';
    badge.textContent = '🧤 GK (' + getGeneralOvr(tmp).toFixed(1) + ')';
  } else {
    const best = getBestOutfieldPos(tmp);
    badge.className = 'badge badge-' + best.pos;
    badge.textContent = best.pos + ' (' + best.val.toFixed(1) + ')';
  }
}

function savePlayer(e) {
  e.preventDefault();
  const id = document.getElementById('editPlayerId').value;
  const name = (document.getElementById('fName').value || '').trim();
  if (!name) return;

  const obj = {
    id: id || ('p-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6)),
    name: name,
    atk: clampRating(document.getElementById('in-atk').value),
    def: clampRating(document.getElementById('in-def').value),
    pwr: clampRating(document.getElementById('in-pwr').value),
    spd: clampRating(document.getElementById('in-spd').value),
    dri: clampRating(document.getElementById('in-dri').value),
    pas: clampRating(document.getElementById('in-pas').value),
    defaultGk: document.getElementById('in-defaultGk').checked,
  };

  if (id) {
    const idx = state.players.findIndex(x => x.id === id);
    if (idx !== -1) state.players[idx] = obj;
    showToast(name + ' a fost actualizat.');
  } else {
    state.players.push(obj);
    showToast(name + ' a fost adăugat în lot.');
  }

  persistState();
  closePlayerModal();
  renderSquad();
}

function confirmDeletePlayer(id) {
  const p = state.players.find(x => x.id === id);
  if (!p) return;
  openConfirm('Șterge jucător', 'Sigur vrei să îl ștergi pe "' + p.name + '" din lot?', () => {
    state.players = state.players.filter(x => x.id !== id);
    state.presentIds.delete(id);
    state.fixedGkIds.delete(id);
    persistState();
    renderSquad();
    showToast(p.name + ' a fost șters.', 'warn');
  }, 'Șterge');
}

function confirmResetDemo() {
  openConfirm(
    'Resetare Lot Demo',
    'Vrei să încarci din nou cei 24 de jucători demo (inclusiv Dănuț, Marius GK și Cristi GK)? Lista curentă va fi înlocuită și sincronizată în Cloud.',
    () => {
      state.players = cloneObj(DEMO_PLAYERS);
      state.presentIds.clear();
      state.fixedGkIds.clear();
      selectFirstNInternal(12);
      persistState();
      renderSquad();
      showToast('Lotul demo (24 jucători) a fost restaurat.');
    },
    'Resetează Lotul'
  );
}

function exportBackup() {
  try {
    const payload = { version: 4, exportedAt: new Date().toISOString(), ...buildSerializableState() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'fotbal-manager-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    showToast('Backup JSON descărcat!');
  } catch (err) {
    showToast('Nu s-a putut exporta fișierul JSON.', 'err');
  }
}

function importBackup(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const parsed = JSON.parse(ev.target.result);
      const arr = Array.isArray(parsed) ? parsed : parsed.players;
      if (!Array.isArray(arr) || arr.length === 0) throw new Error('Invalid');
      state.players = arr.map((p, i) => ({
        id: String(p.id || ('imp-' + Date.now() + '-' + i)),
        name: String(p.name || 'Jucător ' + (i + 1)),
        atk: clampRating(p.atk),
        def: clampRating(p.def),
        pwr: clampRating(p.pwr),
        spd: clampRating(p.spd),
        dri: clampRating(p.dri),
        pas: clampRating(p.pas != null ? p.pas : 5),
        defaultGk: Boolean(p.defaultGk),
      }));
      if (parsed.weights && parsed.weights.ATT && parsed.weights.MID && parsed.weights.DEF) {
        const w = cloneObj(parsed.weights);
        ['ATT', 'MID', 'DEF'].forEach(pos => {
          if (w[pos].pas == null) w[pos] = cloneObj(DEFAULT_WEIGHTS[pos]);
        });
        state.weights = w;
      }
      state.presentIds.clear();
      state.fixedGkIds.clear();
      persistState();
      renderSquad();
      showToast('Au fost importați ' + state.players.length + ' jucători!');
    } catch (e) {
      showToast('Fișierul JSON nu este valid.', 'err');
    } finally {
      event.target.value = '';
    }
  };
  reader.readAsText(file);
}

// =====================================================================
// 8. TAB 2: CONFIGURARE MECI
// =====================================================================
function getSlotRequirements() {
  const gkCount = state.fixedGkIds.size;
  if (gkCount === 0) return { slotsA: state.matchFormat, slotsB: state.matchFormat, separate: false };
  if (gkCount === 2) return { slotsA: state.matchFormat - 1, slotsB: state.matchFormat - 1, separate: false };
  return { slotsA: state.matchFormat - 1, slotsB: state.matchFormat, separate: true };
}

function syncTacticsToSlots() {
  const req = getSlotRequirements();
  if (state.tacticA.def + state.tacticA.mid + state.tacticA.att !== req.slotsA) {
    const pA = (TACTIC_PRESETS[req.slotsA] && TACTIC_PRESETS[req.slotsA][0]) || { d: Math.floor(req.slotsA / 2), m: Math.ceil(req.slotsA / 2) - 1, a: 1 };
    state.tacticA = { def: pA.d, mid: pA.m, att: pA.a };
  }
  if (state.tacticB.def + state.tacticB.mid + state.tacticB.att !== req.slotsB) {
    const pB = (TACTIC_PRESETS[req.slotsB] && TACTIC_PRESETS[req.slotsB][0]) || { d: Math.floor(req.slotsB / 2), m: Math.ceil(req.slotsB / 2) - 1, a: 1 };
    state.tacticB = { def: pB.d, mid: pB.m, att: pB.a };
  }
}

function renderMatchTab() {
  const valid = new Set(state.players.map(p => p.id));
  state.presentIds.forEach(id => { if (!valid.has(id)) state.presentIds.delete(id); });
  state.fixedGkIds.forEach(id => { if (!state.presentIds.has(id)) state.fixedGkIds.delete(id); });

  const needed = state.matchFormat * 2;
  const cur = state.presentIds.size;

  const badge = document.getElementById('selectedCountBadge');
  badge.textContent = 'Selectați: ' + cur + ' / ' + needed + ' jucători';
  badge.className = 'counter-pill' + (cur === needed ? '' : ' warn');

  document.getElementById('btnSelectFirstN').textContent = 'Selectează primii ' + needed;

  const listEl = document.getElementById('attendanceList');
  const sorted = state.players.slice().sort((a, b) => a.name.localeCompare(b.name, 'ro'));

  if (sorted.length === 0) {
    listEl.innerHTML = '<div style="text-align:center; padding:20px; color:var(--text-muted);">Nu există jucători în lot.</div>';
  } else {
    listEl.innerHTML = sorted.map(p => {
      const isSel = state.presentIds.has(p.id);
      const isGk = state.fixedGkIds.has(p.id);
      const best = getBestOutfieldPos(p);
      const posTag = p.defaultGk ? 'GK' : best.pos;
      return (
        '<div class="attendance-row' + (isSel ? ' checked' : '') + '">' +
          '<label class="attendance-label">' +
            '<input type="checkbox" ' + (isSel ? 'checked' : '') + ' onchange="toggleAttend(\'' + esc(p.id) + '\')" />' +
            '<div style="min-width:0;">' +
              '<div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">' +
                '<strong style="font-size:0.88rem; color:' + (isSel ? 'var(--text-strong)' : 'var(--text-muted)') + ';">' + esc(p.name) + '</strong>' +
                '<span class="badge badge-' + posTag + '">' + posTag + '</span>' +
              '</div>' +
              '<div style="font-size:0.72rem; color:var(--text-dim);">Ovr: ' + getGeneralOvr(p).toFixed(1) + ' • PAS: ' + p.pas + '</div>' +
            '</div>' +
          '</label>' +
          (isSel
            ? '<button type="button" class="gk-toggle-btn' + (isGk ? ' active' : '') + '" onclick="toggleGkToday(\'' + esc(p.id) + '\')">🧤 ' + (isGk ? 'Portar fix azi' : 'Portar azi') + '</button>'
            : '') +
        '</div>'
      );
    }).join('');
  }

  document.getElementById('formatsGrid').innerHTML = FORMATS.map(f => {
    const act = state.matchFormat === f ? ' active' : '';
    return '<button type="button" class="fmt-btn' + act + '" onclick="setFormat(' + f + ')">' + f + ' vs ' + f + '<span>' + (f * 2) + ' juc.</span></button>';
  }).join('');

  const valBox = document.getElementById('matchValidationBox');
  if (cur === needed) {
    valBox.className = 'status-box ok';
    valBox.innerHTML = '✅ Perfect! Ai selectat exact <strong>' + cur + ' jucători</strong> pentru <strong>' + state.matchFormat + ' vs ' + state.matchFormat + '</strong>.';
  } else {
    const diff = needed - cur;
    valBox.className = 'status-box warn';
    valBox.innerHTML = diff > 0
      ? '⚠️ Mai selectează <strong>' + diff + '</strong> ' + (diff === 1 ? 'jucător' : 'jucători') + ' pentru ' + state.matchFormat + ' vs ' + state.matchFormat + '.'
      : '⚠️ Ai selectat cu <strong>' + Math.abs(diff) + '</strong> ' + (Math.abs(diff) === 1 ? 'jucător' : 'jucători') + ' prea mult.';
  }

  const gkCount = state.fixedGkIds.size;
  const gkBox = document.getElementById('gkModeBox');
  if (gkCount === 0) {
    gkBox.innerHTML = '🧤 <strong>0 portari ficși:</strong> Ambele echipe joacă prin rotație (câte 10 min), iar toți cei ' + state.matchFormat + ' jucători/echipă intră pe posturi de câmp.';
  } else if (gkCount === 2) {
    gkBox.innerHTML = '🧤 <strong>2 portari ficși:</strong> Câte 1 portar fix în fiecare echipă + ' + (state.matchFormat - 1) + ' jucători de câmp.';
  } else {
    gkBox.innerHTML = '🧤 <strong>1 portar fix:</strong> Echipa A primește portarul fix + ' + (state.matchFormat - 1) + ' câmp, iar Echipa B joacă cu ' + state.matchFormat + ' câmp și rotație la poartă.';
  }

  syncTacticsToSlots();
  renderTacticsSection();
}

function renderTacticsSection() {
  const req = getSlotRequirements();
  const gkCount = state.fixedGkIds.size;

  document.getElementById('tacticALabel').textContent = req.separate
    ? 'Tactică Echipa A (Albastru — 1 GK + câmp)'
    : gkCount === 2
    ? 'Tactică Echipe (1 GK + câmp)'
    : 'Tactică Echipe (toți pe câmp)';

  document.getElementById('tacticASlotInfo').textContent = req.slotsA + ' locuri câmp';
  document.getElementById('val-tA-def').textContent = state.tacticA.def;
  document.getElementById('val-tA-mid').textContent = state.tacticA.mid;
  document.getElementById('val-tA-att').textContent = state.tacticA.att;

  const presetsA = TACTIC_PRESETS[req.slotsA] || [];
  document.getElementById('tacticAPresets').innerHTML = presetsA.map(pr => {
    const act = state.tacticA.def === pr.d && state.tacticA.mid === pr.m && state.tacticA.att === pr.a;
    return '<button type="button" class="preset-btn' + (act ? ' active' : '') + '" onclick="applyPreset(\'A\',' + pr.d + ',' + pr.m + ',' + pr.a + ')">' + (gkCount >= 1 ? '1 + ' : '') + pr.l + '</button>';
  }).join('');

  const sumA = state.tacticA.def + state.tacticA.mid + state.tacticA.att;
  const errA = document.getElementById('tacticAErr');
  if (sumA !== req.slotsA) {
    errA.classList.remove('hidden');
    errA.textContent = 'Suma DEF+MID+ATT este ' + sumA + ', trebuie să fie ' + req.slotsA + '.';
  } else {
    errA.classList.add('hidden');
  }

  const wrapB = document.getElementById('tacticBWrap');
  if (req.separate) {
    wrapB.classList.remove('hidden');
    document.getElementById('tacticBSlotInfo').textContent = req.slotsB + ' locuri câmp';
    document.getElementById('val-tB-def').textContent = state.tacticB.def;
    document.getElementById('val-tB-mid').textContent = state.tacticB.mid;
    document.getElementById('val-tB-att').textContent = state.tacticB.att;

    const presetsB = TACTIC_PRESETS[req.slotsB] || [];
    document.getElementById('tacticBPresets').innerHTML = presetsB.map(pr => {
      const act = state.tacticB.def === pr.d && state.tacticB.mid === pr.m && state.tacticB.att === pr.a;
      return '<button type="button" class="preset-btn' + (act ? ' active-b' : '') + '" onclick="applyPreset(\'B\',' + pr.d + ',' + pr.m + ',' + pr.a + ')">' + pr.l + '</button>';
    }).join('');

    const sumB = state.tacticB.def + state.tacticB.mid + state.tacticB.att;
    const errB = document.getElementById('tacticBErr');
    if (sumB !== req.slotsB) {
      errB.classList.remove('hidden');
      errB.textContent = 'Suma DEF+MID+ATT este ' + sumB + ', trebuie să fie ' + req.slotsB + '.';
    } else {
      errB.classList.add('hidden');
    }
  } else {
    wrapB.classList.add('hidden');
  }
}

function toggleAttend(id) {
  if (state.presentIds.has(id)) {
    state.presentIds.delete(id);
    state.fixedGkIds.delete(id);
  } else {
    state.presentIds.add(id);
    const p = state.players.find(x => x.id === id);
    if (p && p.defaultGk && state.fixedGkIds.size < 2) {
      state.fixedGkIds.add(id);
    }
  }
  const cnt = state.presentIds.size;
  if (cnt >= 10 && cnt <= 24 && cnt % 2 === 0) {
    state.matchFormat = cnt / 2;
  }
  syncTacticsToSlots();
  persistState();
  renderMatchTab();
}

function toggleGkToday(id) {
  if (state.fixedGkIds.has(id)) {
    state.fixedGkIds.delete(id);
  } else {
    if (state.fixedGkIds.size >= 2) {
      showToast('Poți alege maxim 2 portari ficși (câte 1 pe echipă).', 'warn');
      return;
    }
    state.fixedGkIds.add(id);
  }
  syncTacticsToSlots();
  persistState();
  renderMatchTab();
}

function selectFirstNInternal(n) {
  state.presentIds.clear();
  state.fixedGkIds.clear();
  const limit = Math.min(n, state.players.length);
  for (let i = 0; i < limit; i++) {
    const p = state.players[i];
    state.presentIds.add(p.id);
    if (p.defaultGk && state.fixedGkIds.size < 2) {
      state.fixedGkIds.add(p.id);
    }
  }
}

function selectFirstN() {
  selectFirstNInternal(state.matchFormat * 2);
  syncTacticsToSlots();
  persistState();
  renderMatchTab();
}

function deselectAll() {
  state.presentIds.clear();
  state.fixedGkIds.clear();
  persistState();
  renderMatchTab();
}

function setFormat(f) {
  state.matchFormat = f;
  syncTacticsToSlots();
  persistState();
  renderMatchTab();
}

function applyPreset(team, d, m, a) {
  if (team === 'A') state.tacticA = { def: d, mid: m, att: a };
  else state.tacticB = { def: d, mid: m, att: a };
  persistState();
  renderTacticsSection();
}

function stepTactic(team, role, delta) {
  const req = getSlotRequirements();
  const target = team === 'A' ? req.slotsA : req.slotsB;
  const t = team === 'A' ? state.tacticA : state.tacticB;
  const nextVal = t[role] + delta;
  if (nextVal < 0 || nextVal > target) return;
  t[role] = nextVal;
  persistState();
  renderTacticsSection();
}

// =====================================================================
// 9. MOTORUL DE ECHILIBRARE (2.500 ITERAȚII)
// =====================================================================
function generateTeams() {
  const needed = state.matchFormat * 2;
  if (state.presentIds.size !== needed) {
    showToast('Selectează exact ' + needed + ' jucători pentru ' + state.matchFormat + ' vs ' + state.matchFormat + '!', 'err');
    return;
  }

  const req = getSlotRequirements();
  const tA = { def: state.tacticA.def, mid: state.tacticA.mid, att: state.tacticA.att };
  const tB = req.separate
    ? { def: state.tacticB.def, mid: state.tacticB.mid, att: state.tacticB.att }
    : { def: state.tacticA.def, mid: state.tacticA.mid, att: state.tacticA.att };

  if (tA.def + tA.mid + tA.att !== req.slotsA) {
    showToast('Tactica Echipei A trebuie să însumeze ' + req.slotsA + ' locuri de câmp.', 'err');
    return;
  }
  if (tB.def + tB.mid + tB.att !== req.slotsB) {
    showToast('Tactica Echipei B trebuie să însumeze ' + req.slotsB + ' locuri de câmp.', 'err');
    return;
  }

  const attending = state.players.filter(p => state.presentIds.has(p.id));

  const bestRes = buildBalancedTeams({
    attending,
    fixedGkIds: state.fixedGkIds,
    matchFormat: state.matchFormat,
    slotsA: req.slotsA,
    slotsB: req.slotsB,
    tacticA: tA,
    tacticB: tB,
    weights: state.weights,
  });

  state.lastMatch = {
    format: state.matchFormat,
    teamA: bestRes.teamA,
    teamB: bestRes.teamB,
    tacticA: { def: tA.def, mid: tA.mid, att: tA.att, hasGk: bestRes.hasGkA },
    tacticB: { def: tB.def, mid: tB.mid, att: tB.att, hasGk: bestRes.hasGkB },
    rotA: shuffleArray(bestRes.teamA.map(e => e.player.name)),
    rotB: shuffleArray(bestRes.teamB.map(e => e.player.name)),
  };

  state.swapSel = null;
  persistState();
  switchTab('teams');
  showToast('Echipele echilibrate au fost generate și salvate!');
}

// =====================================================================
// 10. TAB 3: ECHIPE, TEREN, SWAP, ROTAȚIE GK & WHATSAPP
// =====================================================================
function teamAvg(entries) {
  if (!entries || !entries.length) return 0;
  return entries.reduce((s, e) => s + e.eff, 0) / entries.length;
}

function tacticStr(t) {
  return (t.hasGk ? '1 + ' : '') + t.def + '-' + t.mid + '-' + t.att;
}

function renderTeamsTab() {
  const empty = document.getElementById('teamsEmpty');
  const content = document.getElementById('teamsContent');
  if (!state.lastMatch) {
    empty.classList.remove('hidden');
    content.classList.add('hidden');
    return;
  }
  empty.classList.add('hidden');
  content.classList.remove('hidden');

  const g = state.lastMatch;
  const ovrA = teamAvg(g.teamA);
  const ovrB = teamAvg(g.teamB);
  const diff = Math.abs(ovrA - ovrB);

  document.getElementById('sumOvrA').textContent = ovrA.toFixed(2);
  document.getElementById('sumOvrB').textContent = ovrB.toFixed(2);

  const diffEl = document.getElementById('sumDiff');
  diffEl.textContent = 'Dif: ' + diff.toFixed(2);
  diffEl.className = 'diff-pill' + (diff > 0.35 ? ' high' : diff > 0.15 ? ' med' : '');

  document.getElementById('teamATacticPill').textContent = tacticStr(g.tacticA);
  document.getElementById('teamBTacticPill').textContent = tacticStr(g.tacticB);
  document.getElementById('teamAOvrHead').textContent = 'Ovr: ' + ovrA.toFixed(2);
  document.getElementById('teamBOvrHead').textContent = 'Ovr: ' + ovrB.toFixed(2);

  document.getElementById('btnCancelSwap').classList.toggle('hidden', !state.swapSel);

  renderTeamList('A', 'teamAList');
  renderTeamList('B', 'teamBList');
  renderPitch();
  renderGkSchedules();
}

function renderTeamList(teamKey, elId) {
  const list = teamKey === 'A' ? state.lastMatch.teamA : state.lastMatch.teamB;
  document.getElementById(elId).innerHTML = list.map((e, idx) => {
    const sel = state.swapSel && state.swapSel.team === teamKey && state.swapSel.idx === idx;
    const gen = getGeneralOvr(e.player);
    const diff = e.eff - gen;
    const arrow = e.pos === 'GK' ? '' : diff >= 0.2 ? '<span style="color:var(--emerald-hover); font-size:0.7rem;">▲</span>' : diff <= -0.2 ? '<span style="color:var(--rose); font-size:0.7rem;">▼</span>' : '';
    return (
      '<button type="button" class="slot-item' + (sel ? ' swap-selected' : '') + '" onclick="onSwapClick(\'' + teamKey + '\',' + idx + ')">' +
        '<div style="display:flex; align-items:center; gap:9px; min-width:0;">' +
          '<span class="badge badge-' + e.pos + '" style="min-width:42px;">' + e.pos + '</span>' +
          '<div style="min-width:0;">' +
            '<strong style="display:block; font-size:0.9rem; color:var(--text-strong); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">' + esc(e.player.name) + '</strong>' +
            '<small style="color:var(--text-dim); font-size:0.72rem;">General: ' + gen.toFixed(1) + '</small>' +
          '</div>' +
        '</div>' +
        '<div style="text-align:right; flex-shrink:0;">' +
          '<div style="display:flex; align-items:center; justify-content:flex-end; gap:4px;">' +
            arrow + '<strong style="font-size:1rem; color:var(--text-strong);">' + e.eff.toFixed(1) + '</strong>' +
          '</div>' +
          '<small style="color:var(--text-muted); font-size:0.68rem;">pe ' + e.pos + '</small>' +
        '</div>' +
      '</button>'
    );
  }).join('');
}

function onSwapClick(teamKey, idx) {
  if (!state.lastMatch) return;
  if (!state.swapSel) {
    state.swapSel = { team: teamKey, idx: idx };
    renderTeamsTab();
    return;
  }
  if (state.swapSel.team === teamKey && state.swapSel.idx === idx) {
    state.swapSel = null;
    renderTeamsTab();
    return;
  }

  const list1 = state.swapSel.team === 'A' ? state.lastMatch.teamA : state.lastMatch.teamB;
  const list2 = teamKey === 'A' ? state.lastMatch.teamA : state.lastMatch.teamB;
  const e1 = list1[state.swapSel.idx];
  const e2 = list2[idx];

  const p1 = e1.player;
  const p2 = e2.player;

  e1.player = p2;
  e1.eff = getPosRating(p2, e1.pos);

  e2.player = p1;
  e2.eff = getPosRating(p1, e2.pos);

  if (state.swapSel.team !== teamKey) {
    state.lastMatch.rotA = state.lastMatch.rotA.map(n => (n === p1.name ? p2.name : n === p2.name ? p1.name : n));
    state.lastMatch.rotB = state.lastMatch.rotB.map(n => (n === p1.name ? p2.name : n === p2.name ? p1.name : n));
  }

  state.swapSel = null;
  persistState();
  renderTeamsTab();
  showToast(p1.name + ' ↔ ' + p2.name + ' schimbați!');
}

function cancelSwap() {
  state.swapSel = null;
  renderTeamsTab();
}

function renderPitch() {
  const g = state.lastMatch;
  const fmt = g.format || state.matchFormat;
  const compactBase = fmt >= 9;

  function buildHalf(teamKey, entries, lineOrder) {
    const cls = teamKey === 'A' ? 'team-a' : 'team-b';
    return lineOrder.map(pos => {
      const line = entries.map((e, i) => ({ e, i })).filter(x => x.e.pos === pos);
      if (!line.length) return '';
      const dense = compactBase || line.length >= 5;
      return '<div class="pitch-row">' + line.map(x => {
        const sel = state.swapSel && state.swapSel.team === teamKey && state.swapSel.idx === x.i;
        const circleCls = x.e.pos === 'GK' ? 'gk' : cls;
        return (
          '<button type="button" class="pitch-node' + (dense ? ' compact' : '') + (sel ? ' swap-selected' : '') + '" onclick="onSwapClick(\'' + teamKey + '\',' + x.i + ')">' +
            '<div class="pitch-circle ' + circleCls + '">' + x.e.eff.toFixed(1) + '</div>' +
            '<span class="pitch-name">' + esc(x.e.player.name) + '</span>' +
          '</button>'
        );
      }).join('') + '</div>';
    }).join('');
  }

  document.getElementById('pitchTeamA').innerHTML = buildHalf('A', g.teamA, ['GK', 'DEF', 'MID', 'ATT']);
  document.getElementById('pitchTeamB').innerHTML = buildHalf('B', g.teamB, ['ATT', 'MID', 'DEF', 'GK']);
}

function renderGkSchedules() {
  const g = state.lastMatch;
  function renderOne(teamKey, entries, tactic, rot) {
    const el = document.getElementById('gkSchedule' + teamKey);
    const btn = document.getElementById('btnShuffleGk' + teamKey);
    if (tactic.hasGk) {
      btn.classList.add('hidden');
      const gk = entries.find(e => e.pos === 'GK');
      el.innerHTML = '<div class="gk-slot-row" style="border-color:rgba(250,204,21,0.4); background:rgba(250,204,21,0.1);"><span>🧤 Portar fix tot meciul: <strong style="color:var(--text-strong);">' + esc(gk ? gk.player.name : '-') + '</strong></span><strong style="color:var(--yellow);">Ovr ' + (gk ? getGeneralOvr(gk.player).toFixed(1) : '-') + '</strong></div>';
    } else {
      btn.classList.remove('hidden');
      const rows = [];
      for (let i = 0; i < 6; i++) {
        const s = String(i * 10).padStart(2, '0');
        const e = String((i + 1) * 10).padStart(2, '0');
        const name = rot[i % rot.length] || '-';
        rows.push('<div class="gk-slot-row"><span style="color:var(--text-muted); font-family:monospace;">' + s + '–' + e + ' min</span><strong style="color:var(--text-strong);">' + esc(name) + '</strong></div>');
      }
      el.innerHTML = rows.join('');
    }
  }
  renderOne('A', g.teamA, g.tacticA, g.rotA);
  renderOne('B', g.teamB, g.tacticB, g.rotB);
}

function shuffleGk(teamKey) {
  if (!state.lastMatch) return;
  if (teamKey === 'A') {
    state.lastMatch.rotA = shuffleArray(state.lastMatch.teamA.map(e => e.player.name));
  } else {
    state.lastMatch.rotB = shuffleArray(state.lastMatch.teamB.map(e => e.player.name));
  }
  persistState();
  renderGkSchedules();
  showToast('Ordinea la poartă a fost amestecată!');
}

function copyWhatsApp() {
  if (!state.lastMatch) return;
  const g = state.lastMatch;
  const fmt = g.format || state.matchFormat;
  const ovrA = teamAvg(g.teamA).toFixed(2);
  const ovrB = teamAvg(g.teamB).toFixed(2);

  function fmtTeam(title, emoji, entries, tactic) {
    const lines = entries.map(e => '• ' + e.player.name + ' — ' + e.pos + ' — ' + e.eff.toFixed(1));
    return emoji + ' *' + title + '* (' + tacticStr(tactic) + ' | Ovr: ' + teamAvg(entries).toFixed(2) + ')\n' + lines.join('\n');
  }

  function fmtGk(label, entries, tactic, rot) {
    if (tactic.hasGk) {
      const gk = entries.find(e => e.pos === 'GK');
      return '• ' + label + ': Portar fix — ' + (gk ? gk.player.name : '-');
    }
    const lines = [];
    for (let i = 0; i < 6; i++) {
      const s = String(i * 10).padStart(2, '0');
      const e = String((i + 1) * 10).padStart(2, '0');
      lines.push('  ' + s + '-' + e + '\': ' + rot[i % rot.length]);
    }
    return '• ' + label + ' (rotație 10 min):\n' + lines.join('\n');
  }

  const text = [
    '⚽ *MECI FOTBAL (' + fmt + ' vs ' + fmt + ')*',
    '',
    fmtTeam('ECHIPA A (ALBASTRU)', '🔵', g.teamA, g.tacticA),
    '',
    fmtTeam('ECHIPA B (ROȘU)', '🔴', g.teamB, g.tacticB),
    '',
    '⚖️ Diferență Overall: ' + Math.abs(Number(ovrA) - Number(ovrB)).toFixed(2),
    '',
    '🧤 *ROTAȚIE PORTARI*',
    fmtGk('Echipa A', g.teamA, g.tacticA, g.rotA),
    fmtGk('Echipa B', g.teamB, g.tacticB, g.rotB),
  ].join('\n');

  let copied = false;
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    copied = document.execCommand('copy');
    document.body.removeChild(ta);
  } catch (e) {
    copied = false;
  }

  if (copied) {
    showToast('Copiat! Poți lipi direct pe WhatsApp.');
  } else {
    showToast('Copierea automată a fost blocată de browser.', 'warn');
  }
}

// =====================================================================
// 11. TAB 4: SETĂRI PONDERI (NORMALIZARE AUTOMATĂ + CLOUD SAVE)
// =====================================================================
function renderSettingsTab() {
  const grid = document.getElementById('weightsGrid');
  const positions = [
    { key: 'ATT', title: 'Atacant (ATT)' },
    { key: 'MID', title: 'Mijlocaș (MID)' },
    { key: 'DEF', title: 'Fundaș (DEF)' },
  ];

  grid.innerHTML = positions.map(pos => {
    const w = state.weights[pos.key];
    const sum = (w.atk || 0) + (w.def || 0) + (w.pwr || 0) + (w.spd || 0) + (w.dri || 0) + (w.pas || 0);
    const sumColor = sum === 100 ? 'var(--emerald-hover)' : 'var(--amber)';
    return (
      '<div class="card">' +
        '<div style="display:flex; justify-content:space-between; align-items:center; padding-bottom:10px; border-bottom:1px solid var(--border);">' +
          '<span class="badge badge-' + pos.key + '" style="font-size:0.78rem; padding:4px 10px;">' + pos.title + '</span>' +
          '<span id="wsum-' + pos.key + '" style="font-size:0.78rem; font-weight:800; color:' + sumColor + ';">Suma: ' + sum + '%' + (sum !== 100 ? ' (norm. 100%)' : '') + '</span>' +
        '</div>' +
        ATTR_META.map(a => (
          '<div class="weight-row">' +
            '<div class="weight-head">' +
              '<span style="color:' + a.color + ';">' + a.label + '</span>' +
              '<strong id="wval-' + pos.key + '-' + a.k + '">' + (w[a.k] || 0) + '%</strong>' +
            '</div>' +
            '<input type="range" min="0" max="100" step="5" value="' + (w[a.k] || 0) + '" oninput="onWeightChange(\'' + pos.key + '\',\'' + a.k + '\',this.value)" />' +
          '</div>'
        )).join('') +
      '</div>'
    );
  }).join('');
}

function onWeightChange(posKey, attrKey, rawVal) {
  const val = Math.max(0, Math.min(100, Number(rawVal) || 0));
  state.weights[posKey][attrKey] = val;
  document.getElementById('wval-' + posKey + '-' + attrKey).textContent = val + '%';

  const w = state.weights[posKey];
  const sum = (w.atk || 0) + (w.def || 0) + (w.pwr || 0) + (w.spd || 0) + (w.dri || 0) + (w.pas || 0);
  const sumEl = document.getElementById('wsum-' + posKey);
  sumEl.textContent = 'Suma: ' + sum + '%' + (sum !== 100 ? ' (norm. 100%)' : '');
  sumEl.style.color = sum === 100 ? 'var(--emerald-hover)' : 'var(--amber)';

  if (state.lastMatch) {
    state.lastMatch.teamA.forEach(e => (e.eff = getPosRating(e.player, e.pos)));
    state.lastMatch.teamB.forEach(e => (e.eff = getPosRating(e.player, e.pos)));
  }
  persistState(300);
}

function confirmResetWeights() {
  openConfirm(
    'Resetează ponderile',
    'Vrei să revii la ponderile implicite (ATT 40/5/10/15/15/15, MID 15/15/10/15/20/25, DEF 5/45/20/10/5/15)?',
    () => {
      state.weights = cloneObj(DEFAULT_WEIGHTS);
      if (state.lastMatch) {
        state.lastMatch.teamA.forEach(e => (e.eff = getPosRating(e.player, e.pos)));
        state.lastMatch.teamB.forEach(e => (e.eff = getPosRating(e.player, e.pos)));
      }
      persistState();
      renderSettingsTab();
      showToast('Ponderile implicite au fost restaurate.');
    },
    'Resetează'
  );
}

// =====================================================================
// 12. AUTENTIFICARE MULTI-GRUP (INTRĂ ÎN GRUP / CREEAZĂ GRUP NOU)
// =====================================================================
const AUTH_LEGACY_KEY = 'fotbal_manager_auth_v1';
const AUTH_LEGACY_HASH = 'aa8ffe70549fd24b419efe6d46d6833efc55ef090632427c80183040e2f257cb';
const AUTH_SESSION_KEY = 'fotbal_manager_session_v2';
// SHA-256 pentru parola implicită a grupului principal ("fotbal2026")
const DEFAULT_GROUP_PASS_HASH = '232b0e016145c173a9338aaa1371e819da09a3a7437fbaffba52650849cf2cae';
let createCodeTouched = false;

function sha256Fallback(str) {
  const K = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
  ];
  const bytes = Array.from(new TextEncoder().encode(str));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while ((bytes.length % 64) !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push((bitLen / Math.pow(2, i * 8)) & 0xff);
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  const rrot = (x, n) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < bytes.length; i += 64) {
    const w = new Array(64);
    for (let j = 0; j < 16; j++) {
      w[j] = (bytes[i + j * 4] << 24) | (bytes[i + j * 4 + 1] << 16) | (bytes[i + j * 4 + 2] << 8) | bytes[i + j * 4 + 3];
    }
    for (let j = 16; j < 64; j++) {
      const s0 = rrot(w[j - 15], 7) ^ rrot(w[j - 15], 18) ^ (w[j - 15] >>> 3);
      const s1 = rrot(w[j - 2], 17) ^ rrot(w[j - 2], 19) ^ (w[j - 2] >>> 10);
      w[j] = (w[j - 16] + s0 + w[j - 7] + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let j = 0; j < 64; j++) {
      const S1 = rrot(e, 6) ^ rrot(e, 11) ^ rrot(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[j] + w[j]) | 0;
      const S0 = rrot(a, 2) ^ rrot(a, 13) ^ rrot(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return [h0, h1, h2, h3, h4, h5, h6, h7].map(x => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

async function sha256Hex(str) {
  try {
    if (window.crypto && window.crypto.subtle) {
      const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) {}
  return sha256Fallback(str);
}

function slugifyGroupCode(raw) {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 32);
}

function resolveGroupTarget(rawCode) {
  const slug = slugifyGroupCode(rawCode);
  if (!slug) return null;
  if (DEFAULT_GROUP_ALIASES.has(slug)) {
    return { isDefault: true, code: DEFAULT_GROUP_CODE, docId: DEFAULT_GROUP_DOC_ID };
  }
  return { isDefault: false, code: slug, docId: 'group_' + slug };
}

function getUrlGroupParam() {
  try {
    const params = new URLSearchParams(window.location.search);
    return slugifyGroupCode(params.get('grup') || '');
  } catch (e) {
    return '';
  }
}

function updateUrlGroupParam(code) {
  try {
    if (window.location.protocol === 'http:' || window.location.protocol === 'https:') {
      const url = new URL(window.location.href);
      if (code) url.searchParams.set('grup', code);
      else url.searchParams.delete('grup');
      window.history.replaceState(null, '', url.toString());
    }
  } catch (e) {}
}

function updateGroupHeaderUI() {
  const titleEl = document.getElementById('appBrandTitle');
  const name = activeGroup.name || DEFAULT_GROUP_NAME;
  if (titleEl) titleEl.textContent = name;
  document.title = name + ' — Echilibrare Echipe (Cloud)';
}

function saveSession(sessionObj, remember) {
  try {
    const raw = JSON.stringify(sessionObj);
    if (remember) {
      window.localStorage.setItem(AUTH_SESSION_KEY, raw);
      window.sessionStorage.removeItem(AUTH_SESSION_KEY);
    } else {
      window.sessionStorage.setItem(AUTH_SESSION_KEY, raw);
      window.localStorage.removeItem(AUTH_SESSION_KEY);
    }
    window.localStorage.removeItem(AUTH_LEGACY_KEY);
    window.sessionStorage.removeItem(AUTH_LEGACY_KEY);
  } catch (e) {}
}

function loadSavedSession() {
  try {
    const raw = window.localStorage.getItem(AUTH_SESSION_KEY) || window.sessionStorage.getItem(AUTH_SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.docId && parsed.code) return parsed;
    }
    // Migrare automată din sesiunea veche (v1) către grupul principal fără delogare
    const legacy = window.localStorage.getItem(AUTH_LEGACY_KEY) || window.sessionStorage.getItem(AUTH_LEGACY_KEY);
    if (legacy === AUTH_LEGACY_HASH) {
      const migrated = {
        docId: DEFAULT_GROUP_DOC_ID,
        code: DEFAULT_GROUP_CODE,
        name: DEFAULT_GROUP_NAME,
        passHash: DEFAULT_GROUP_PASS_HASH,
      };
      saveSession(migrated, Boolean(window.localStorage.getItem(AUTH_LEGACY_KEY)));
      return migrated;
    }
  } catch (e) {}
  return null;
}

function clearSavedSession() {
  try {
    window.localStorage.removeItem(AUTH_SESSION_KEY);
    window.sessionStorage.removeItem(AUTH_SESSION_KEY);
    window.localStorage.removeItem(AUTH_LEGACY_KEY);
    window.sessionStorage.removeItem(AUTH_LEGACY_KEY);
  } catch (e) {}
}

function switchAuthMode(mode) {
  const isCreate = mode === 'create';
  document.getElementById('authTabJoin').classList.toggle('active', !isCreate);
  document.getElementById('authTabCreate').classList.toggle('active', isCreate);
  document.getElementById('loginForm').classList.toggle('hidden', isCreate);
  document.getElementById('createGroupForm').classList.toggle('hidden', !isCreate);
  document.getElementById('loginError').classList.add('hidden');
  document.getElementById('createError').classList.add('hidden');
  if (isCreate) {
    createCodeTouched = false;
    setTimeout(() => document.getElementById('createGroupName').focus(), 40);
  } else {
    setTimeout(() => document.getElementById('loginGroup').focus(), 40);
  }
}

function onCreateNameInput() {
  if (createCodeTouched) return;
  const slug = slugifyGroupCode(document.getElementById('createGroupName').value);
  document.getElementById('createGroupCode').value = slug;
  updateCreateLinkPreview(slug);
}

function onCreateCodeInput() {
  createCodeTouched = true;
  const slug = slugifyGroupCode(document.getElementById('createGroupCode').value);
  updateCreateLinkPreview(slug);
}

function updateCreateLinkPreview(slug) {
  const el = document.getElementById('createLinkPreview');
  if (!el) return;
  el.innerHTML = 'Link invitație: <strong>?grup=' + esc(slug || 'codul-tau') + '</strong>';
}

function togglePasswordField(inputId, btnId) {
  const inp = document.getElementById(inputId);
  const btn = document.getElementById(btnId);
  if (!inp || !btn) return;
  const isHidden = inp.type === 'password';
  inp.type = isHidden ? 'text' : 'password';
  btn.textContent = isHidden ? '🙈' : '👁️';
}

function enterGroup(groupInfo, initialCloudData) {
  activeGroup.docId = groupInfo.docId;
  activeGroup.code = groupInfo.code;
  activeGroup.name = groupInfo.name || DEFAULT_GROUP_NAME;
  activeGroup.passHash = groupInfo.passHash || null;

  updateGroupHeaderUI();
  updateUrlGroupParam(activeGroup.code);

  document.getElementById('loginScreen').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  initApp(initialCloudData);
}

function showLoginScreen(prefillCode) {
  stopFirebaseSync();
  document.getElementById('appShell').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('hidden');
  switchAuthMode('join');
  document.getElementById('loginPass').value = '';

  const code = prefillCode || getUrlGroupParam() || '';
  const groupInput = document.getElementById('loginGroup');
  groupInput.value = code;
  setTimeout(() => {
    if (code) document.getElementById('loginPass').focus();
    else groupInput.focus();
  }, 40);
}

async function handleLogin(e) {
  e.preventDefault();
  const rawCode = document.getElementById('loginGroup').value || '';
  const pass = document.getElementById('loginPass').value || '';
  const remember = document.getElementById('loginRemember').checked;
  const errEl = document.getElementById('loginError');
  const btn = document.getElementById('btnLoginSubmit');

  const target = resolveGroupTarget(rawCode);
  if (!target) {
    errEl.textContent = 'Introdu un cod de grup valid.';
    errEl.classList.remove('hidden');
    return;
  }

  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Se verifică...';

  try {
    const passHash = await sha256Hex(pass);
    let cloudData = null;
    let docExists = false;

    try {
      const firestore = ensureFirebaseDb();
      const snap = await getDoc(doc(firestore, FIRESTORE_COLLECTION, target.docId));
      if (snap.exists()) {
        docExists = true;
        cloudData = snap.data();
      }
    } catch (netErr) {
      // Dacă e offline, permitem accesul în grupul principal cu parola implicită
      if (!target.isDefault) {
        throw new Error('Nu s-a putut contacta serverul. Verifică conexiunea la internet.');
      }
    }

    if (target.isDefault) {
      const expectedHash = (cloudData && cloudData.passHash) ? cloudData.passHash : DEFAULT_GROUP_PASS_HASH;
      if (passHash !== expectedHash) {
        errEl.textContent = 'Parolă incorectă.';
        errEl.classList.remove('hidden');
        document.getElementById('loginPass').select();
        return;
      }
      const groupInfo = {
        docId: target.docId,
        code: target.code,
        name: (cloudData && cloudData.groupName) ? cloudData.groupName : DEFAULT_GROUP_NAME,
        passHash: expectedHash,
      };
      saveSession(groupInfo, remember);
      enterGroup(groupInfo, cloudData);
      showToast('Bine ai venit în ' + groupInfo.name + '!');
    } else {
      if (!docExists || !cloudData) {
        errEl.textContent = 'Grupul „' + target.code + '” nu există. Verifică codul sau creează-l din tab-ul Creează grup.';
        errEl.classList.remove('hidden');
        return;
      }
      if (cloudData.passHash !== passHash) {
        errEl.textContent = 'Parolă incorectă pentru acest grup.';
        errEl.classList.remove('hidden');
        document.getElementById('loginPass').select();
        return;
      }
      const groupInfo = {
        docId: target.docId,
        code: target.code,
        name: cloudData.groupName || target.code,
        passHash: cloudData.passHash,
      };
      saveSession(groupInfo, remember);
      enterGroup(groupInfo, cloudData);
      showToast('Bine ai venit în ' + groupInfo.name + '!');
    }
  } catch (err) {
    errEl.textContent = err && err.message ? err.message : 'Eroare la autentificare.';
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = '🔐 Intră în grup';
  }
}

async function handleCreateGroup(e) {
  e.preventDefault();
  const name = (document.getElementById('createGroupName').value || '').trim();
  const slug = slugifyGroupCode(document.getElementById('createGroupCode').value || name);
  const pass = document.getElementById('createGroupPass').value || '';
  const withDemo = document.getElementById('createWithDemo').checked;
  const errEl = document.getElementById('createError');
  const btn = document.getElementById('btnCreateSubmit');

  if (name.length < 2) {
    errEl.textContent = 'Numele grupului trebuie să aibă minim 2 caractere.';
    errEl.classList.remove('hidden');
    return;
  }
  if (slug.length < 3) {
    errEl.textContent = 'Codul grupului trebuie să aibă minim 3 litere/cifre.';
    errEl.classList.remove('hidden');
    return;
  }
  if (DEFAULT_GROUP_ALIASES.has(slug)) {
    errEl.textContent = 'Acest cod este rezervat. Alege alt cod pentru grupul tău.';
    errEl.classList.remove('hidden');
    return;
  }
  if (pass.length < 4) {
    errEl.textContent = 'Parola grupului trebuie să aibă minim 4 caractere.';
    errEl.classList.remove('hidden');
    return;
  }

  errEl.classList.add('hidden');
  btn.disabled = true;
  btn.textContent = 'Se creează grupul...';

  try {
    const firestore = ensureFirebaseDb();
    const docId = 'group_' + slug;
    const ref = doc(firestore, FIRESTORE_COLLECTION, docId);
    const passHash = await sha256Hex(pass);
    const initialPlayers = withDemo ? cloneObj(DEMO_PLAYERS) : [];
    const initialPresent = withDemo
      ? initialPlayers.filter(p => !p.defaultGk).slice(0, 12).map(p => p.id)
      : [];

    const initialPayload = {
      groupName: name,
      groupCode: slug,
      passHash: passHash,
      players: initialPlayers,
      presentIds: initialPresent,
      fixedGkIds: [],
      matchConfig: {
        format: 6,
        tacticA: { def: 3, mid: 2, att: 1 },
        tacticB: { def: 3, mid: 2, att: 1 },
      },
      weights: cloneObj(DEFAULT_WEIGHTS),
      lastMatch: null,
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    // Tranzacție: dacă între timp altcineva a creat același cod, nu îl suprascriem
    await runTransaction(firestore, async (tx) => {
      const existing = await tx.get(ref);
      if (existing.exists()) throw new Error('GROUP_EXISTS');
      tx.set(ref, initialPayload);
    });

    const groupInfo = { docId, code: slug, name, passHash };
    saveSession(groupInfo, true);
    enterGroup(groupInfo, initialPayload);
    showToast('Grupul „' + name + '” a fost creat! Poți trimite link-ul prietenilor.');
  } catch (err) {
    errEl.textContent = err && err.message === 'GROUP_EXISTS'
      ? 'Există deja un grup cu codul „' + slug + '”. Alege alt cod.'
      : 'Nu s-a putut crea grupul. Verifică conexiunea la internet.';
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
    btn.textContent = '✨ Creează grupul';
  }
}

function copyGroupLink() {
  const base = (window.location.protocol === 'http:' || window.location.protocol === 'https:')
    ? (window.location.origin + window.location.pathname)
    : window.location.href.split('?')[0];
  const url = base + '?grup=' + encodeURIComponent(activeGroup.code || DEFAULT_GROUP_CODE);

  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(url)
      .then(() => showToast('Link-ul grupului a fost copiat! Trimite-l prietenilor.'))
      .catch(() => fallbackCopyText(url));
  } else {
    fallbackCopyText(url);
  }
}

function fallbackCopyText(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    showToast('Link-ul grupului a fost copiat!');
  } catch (e) {
    showToast('Link: ' + text, 'warn');
  }
}

function handleLogout() {
  const lastCode = activeGroup.code;
  clearSavedSession();
  stopFirebaseSync();
  state.players = [];
  state.presentIds = new Set();
  state.fixedGkIds = new Set();
  state.lastMatch = null;
  state.swapSel = null;
  memoryFallback = null;
  showLoginScreen(lastCode);
  showToast('Te-ai deconectat.', 'warn');
}

// =====================================================================
// 13. INIȚIALIZARE GRUP ACTIV & SINCRONIZARE
// =====================================================================
function initApp(initialCloudData) {
  state.players = [];
  state.weights = cloneObj(DEFAULT_WEIGHTS);
  state.presentIds = new Set();
  state.fixedGkIds = new Set();
  state.tacticA = { def: 3, mid: 2, att: 1 };
  state.tacticB = { def: 3, mid: 2, att: 1 };
  state.lastMatch = null;
  state.swapSel = null;
  memoryFallback = null;

  try {
    if (initialCloudData && typeof initialCloudData === 'object') {
      applySerializedState(initialCloudData);
      safeSaveLocal(buildSerializableState());
    } else {
      const localData = safeLoadLocal();
      if (localData && Array.isArray(localData.players)) {
        applySerializedState(localData);
      } else if (activeGroup.docId === DEFAULT_GROUP_DOC_ID) {
        state.players = cloneObj(DEMO_PLAYERS);
        state.weights = cloneObj(DEFAULT_WEIGHTS);
        const nonGk = state.players.filter(p => !p.defaultGk).slice(0, 12);
        const initPick = nonGk.length === 12 ? nonGk : state.players.slice(0, 12);
        initPick.forEach(p => {
          state.presentIds.add(p.id);
          if (p.defaultGk && state.fixedGkIds.size < 2) state.fixedGkIds.add(p.id);
        });
      }
    }
  } catch (err) {
    state.weights = cloneObj(DEFAULT_WEIGHTS);
  }

  switchTab('squad');
  initFirebaseSync();
}

// =====================================================================
// 14. TEMĂ LIGHT / DARK (CU SALVARE ÎN LOCALSTORAGE)
// =====================================================================
const THEME_STORAGE_KEY = 'fotbal_manager_theme_v1';

function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  document.querySelectorAll('[data-theme-toggle]').forEach(btn => {
    btn.textContent = t === 'light' ? '🌙 Dark' : '☀️ Light';
  });
}

function initTheme() {
  let saved = 'dark';
  try {
    saved = window.localStorage.getItem(THEME_STORAGE_KEY) || 'dark';
  } catch (e) {}
  applyTheme(saved);
}

function toggleTheme() {
  const cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  const next = cur === 'light' ? 'dark' : 'light';
  applyTheme(next);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch (e) {}
}

function bootApp() {
  initTheme();
  const urlCode = getUrlGroupParam();
  const saved = loadSavedSession();
  if (saved) {
    const urlTarget = urlCode ? resolveGroupTarget(urlCode) : null;
    if (urlTarget && urlTarget.docId !== saved.docId) {
      // Utilizatorul a deschis link-ul altui grup -> afișăm ecranul de login pre-completat
      showLoginScreen(urlTarget.code);
      return;
    }
    enterGroup(saved, null);
  } else {
    showLoginScreen(urlCode);
  }
}

// Expunere pe window pentru handlerele inline din HTML (necesar în <script type="module">)
window.toggleTheme = toggleTheme;
window.switchAuthMode = switchAuthMode;
window.onCreateNameInput = onCreateNameInput;
window.onCreateCodeInput = onCreateCodeInput;
window.togglePasswordField = togglePasswordField;
window.handleLogin = handleLogin;
window.handleCreateGroup = handleCreateGroup;
window.copyGroupLink = copyGroupLink;
window.handleLogout = handleLogout;
window.switchTab = switchTab;
window.renderSquad = renderSquad;
window.openPlayerModal = openPlayerModal;
window.closePlayerModal = closePlayerModal;
window.updateModalPreview = updateModalPreview;
window.savePlayer = savePlayer;
window.confirmDeletePlayer = confirmDeletePlayer;
window.exportBackup = exportBackup;
window.importBackup = importBackup;
window.toggleAttend = toggleAttend;
window.toggleGkToday = toggleGkToday;
window.selectFirstN = selectFirstN;
window.deselectAll = deselectAll;
window.setFormat = setFormat;
window.applyPreset = applyPreset;
window.stepTactic = stepTactic;
window.generateTeams = generateTeams;
window.onSwapClick = onSwapClick;
window.cancelSwap = cancelSwap;
window.shuffleGk = shuffleGk;
window.copyWhatsApp = copyWhatsApp;
window.onWeightChange = onWeightChange;
window.confirmResetWeights = confirmResetWeights;
window.closeConfirm = closeConfirm;

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootApp);
} else {
  bootApp();
}
