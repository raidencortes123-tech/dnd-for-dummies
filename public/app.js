import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getFirestore, doc, getDoc, getDocs, setDoc, deleteDoc, updateDoc, collection, addDoc,
  onSnapshot, query, orderBy, limit, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyB6tVqaJXL4wQBnH8gJEIHtqmrgv5LBZCI",
  authDomain: "d-n-d-for-dummies.firebaseapp.com",
  projectId: "d-n-d-for-dummies",
  storageBucket: "d-n-d-for-dummies.firebasestorage.app",
  messagingSenderId: "92650763150",
  appId: "1:92650763150:web:e40c4baeb27ae801472adf"
};
const db = getFirestore(initializeApp(firebaseConfig));

/* ---------- Utilidades ---------- */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ent = (v, d) => { const n = parseInt(v, 10); return Number.isNaN(n) ? d : n; };
const rango = (n, a, b) => Math.min(b, Math.max(a, n));
const modTxt = (m) => (m ? (m > 0 ? "+" : "−") + Math.abs(m) : "");
const azar = (n) => { const b = new Uint32Array(1); crypto.getRandomValues(b); return b[0] % n; };
const rid = () => Math.random().toString(36).slice(2, 10);
const plano = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
// Cada nombre (de personaje, de jugador o de criatura) identifica a uno solo en la mesa.
function choqueNombre(yo, jugs, mons) {
  const nom = plano(yo.nombre);
  if (!nom) return "Escribe un nombre para tu personaje.";
  const usados = new Set();
  jugs.filter((j) => j.id !== yo.id).forEach((j) => plano(j.nombre) && usados.add(plano(j.nombre)));
  mons.forEach((m) => usados.add(plano(m.nombre)));
  return usados.has(nom) ? `El nombre "${yo.nombre}" ya está en uso en esta mesa. Elige otro para evitar confusiones.` : null;
}
const normCodigo = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
const codigoAzar = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return Array.from({ length: 5 }, () => a[azar(a.length)]).join(""); };

// Sin negativos: bloquea "-", "+", "e" y corrige al salir del campo
document.addEventListener("keydown", (e) => { if (e.target.type === "number" && ["-", "+", "e", "E"].includes(e.key)) e.preventDefault(); });
document.addEventListener("change", (e) => {
  const t = e.target; if (t.type !== "number") return;
  const min = t.min === "" ? 0 : +t.min;
  if (t.value === "") t.value = t.dataset.def ?? min;
  else if (+t.value < min) t.value = min;
  else if (t.max !== "" && +t.value > +t.max) t.value = t.max;
  if (t.step === "5") t.value = Math.max(min, Math.round(+t.value / 5) * 5);
}, true);

const LS = { pers: "dnd_personajes", ult: "dnd_ultimo", dm: "dnd_mesas_dm", entrada: "dnd_entradas" };
const leer = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

const S = {
  codigo: null, mesa: null, yo: null, unsubs: [], dado: 20, cargado: false,
  escenaUrl: "", monstruos: [], fichas: [], jugadores: [], tiradas: [], nuevasTiradas: new Set(),
  filas: 11, arrastre: false,
  listo: { mesa: false, jugadores: false, monstruos: false }
};
const RETRASO = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1000;
const refJug = (id) => doc(db, "mesas", S.codigo, "jugadores", id);
const PIES_POR_CASILLA = 5;
function parseVelocidad(v) {
  if (v === "" || v === null || v === undefined) return 30;
  const s = String(v).trim();
  if (!s) return 30;
  const n = parseInt(s, 10);
  if (Number.isNaN(n)) return 30;
  return Math.max(5, Math.round(n / 5) * 5);
}
const velocidadDe = (p) => parseVelocidad(p?.speedFt ?? p?.vel);
function calcularCostoMovimiento(x1, y1, x2, y2, diagonalStepsUsed = 0) {
  const dx = Math.abs(x2 - x1);
  const dy = Math.abs(y2 - y1);
  const diag = Math.min(dx, dy);
  const ortho = Math.abs(dx - dy);
  const prevDiag = Math.max(0, ent(diagonalStepsUsed, 0));
  const costDiag = diag === 0 ? 0 : (prevDiag === 0 ? 5 + (diag - 1) * 10 : diag * 10);
  return { dx, dy, diag, ortho, costDiag, costo: ortho * PIES_POR_CASILLA + costDiag };
}
function calcularSaldoTrasCambioVelocidad(entidad, newSpeed, combatActive) {
  const prevSpeed = velocidadDe(entidad);
  const prevMov = Math.max(0, ent(entidad?.movementRemainingFt, prevSpeed));
  if (!combatActive) return newSpeed;
  if (newSpeed < prevSpeed) return Math.min(prevMov, newSpeed);
  return prevMov >= prevSpeed ? newSpeed : prevMov;
}
const distanciaChebyshev = (x1, y1, x2, y2) => Math.max(Math.abs(x2 - x1), Math.abs(y2 - y1));
const sonAdyacentes = (x1, y1, x2, y2) => distanciaChebyshev(x1, y1, x2, y2) <= 1;

// Detecta oponentes vivos que pasan de estar adyacentes (<= 1 casilla) a quedar fuera de alcance.
function detectarProvocacionesOportunidad({
  moverId, esCriatura, moverNombre, moverVisible = true, origX, origY, destX, destY,
  jugadores, monstruos, fichas, cols = COLS, filas = S.filas
}) {
  if (origX === destX && origY === destY) return [];
  if (esCriatura && !moverVisible) return [];
  const fichaPorId = new Map((fichas || []).map((f) => [f.id, f]));
  const oponentes = esCriatura
    ? (jugadores || []).filter((j) => j.rol !== "dm" && ent(j.vida, 1) > 0)
    : (monstruos || []).filter((m) => m.visible !== false && ent(m.hp, 1) > 0);
  const pos = (f) => ({
    x: rango(ent(f?.x, 0), 0, cols - 1),
    y: rango(ent(f?.y, 0), 0, filas - 1)
  });
  const alertas = [];
  for (const opp of oponentes) {
    if (opp.id === moverId) continue;
    const f = fichaPorId.get(opp.id);
    if (!f) continue;
    const p = pos(f);
    if (sonAdyacentes(origX, origY, p.x, p.y) && !sonAdyacentes(destX, destY, p.x, p.y)) {
      alertas.push({
        id: rid(),
        attackerId: opp.id,
        attackerName: opp.nombre || (esCriatura ? "Aventurero" : "Criatura"),
        attackerRole: esCriatura ? "jugador" : "criatura",
        targetId: moverId,
        targetName: moverNombre || (esCriatura ? "Criatura" : "Aventurero"),
        reactionUsedAtTrigger: Boolean(opp.reactionUsed),
        ts: Date.now()
      });
    }
  }
  return alertas;
}
const LIGHT_MODES = ["bright", "dim", "darkness"];
const LIGHT_LABELS = {
  bright: "☀️ Escena iluminada (luz brillante)",
  dim: "🌆 Penumbra (luz tenue)",
  darkness: "🌑 Oscuridad total"
};
const PENUMBRA_NORMAL_FT = 20;
const VISION_RANGES = [0, 30, 60, 120];
const VISION_MODES = {
  normal: "Visión normal",
  darkvision: "Visión en la oscuridad",
  blindsight: "Vista ciega",
  tremorsense: "Sentir vibraciones",
  truesight: "Visión verdadera"
};
const RAZAS_VISION = [
  ["elfo oscuro", 120, "darkvision"],
  ["drow", 120, "darkvision"],
  ["duergar", 120, "darkvision"],
  ["gnomo de las profundidades", 120, "darkvision"],
  ["svirfneblin", 120, "darkvision"],
  ["demonio", 120, "darkvision"],
  ["diablo", 120, "darkvision"],
  ["murcielago", 60, "blindsight"],
  ["arana gigante", 60, "blindsight"],
  ["semielfo", 60, "darkvision"],
  ["semielfa", 60, "darkvision"],
  ["semiorco", 60, "darkvision"],
  ["semiorca", 60, "darkvision"],
  ["elfo", 60, "darkvision"],
  ["elfa", 60, "darkvision"],
  ["enano", 60, "darkvision"],
  ["enana", 60, "darkvision"],
  ["tiefling", 60, "darkvision"],
  ["gnomo", 60, "darkvision"],
  ["gnoma", 60, "darkvision"],
  ["aasimar", 60, "darkvision"],
  ["hobgoblin", 60, "darkvision"],
  ["goblin", 60, "darkvision"],
  ["kobold", 60, "darkvision"],
  ["osgo", 60, "darkvision"],
  ["bugbear", 60, "darkvision"],
  ["orco", 60, "darkvision"],
  ["orca", 60, "darkvision"],
  ["tabaxi", 60, "darkvision"],
  ["genasi", 60, "darkvision"],
  ["esqueleto", 60, "darkvision"],
  ["zombi", 60, "darkvision"],
  ["humano", 0, "normal"],
  ["humana", 0, "normal"],
  ["mediano", 0, "normal"],
  ["mediana", 0, "normal"],
  ["draconido", 0, "normal"],
  ["goliat", 0, "normal"],
  ["bandido", 0, "normal"],
  ["guardia", 0, "normal"],
  ["cultista", 0, "normal"],
  ["bestia", 0, "normal"]
];
function parseVisionRange(v) {
  if (v === "" || v === null || v === undefined) return 0;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  if (n <= 45) return 30;
  if (n <= 90) return 60;
  return 120;
}
function parseVisionMode(mode, rangeFt = 0) {
  const m = String(mode ?? "").trim();
  if (Object.hasOwn(VISION_MODES, m)) return m;
  return rangeFt > 0 ? "darkvision" : "normal";
}
function sugerirVisionPorRaza(raza) {
  const txt = plano(raza);
  if (!txt) return null;
  for (const [clave, rangeFt, mode] of RAZAS_VISION) {
    if (txt === clave || txt.includes(clave)) return { rangeFt, mode, clave };
  }
  return null;
}
function emparejarSentidos({ changed, raza, rangeFt, mode }) {
  let vr = parseVisionRange(rangeFt);
  let vm = parseVisionMode(mode, vr);
  let suggested = false;
  if (changed === "raza") {
    const sug = sugerirVisionPorRaza(raza);
    if (sug) {
      vr = sug.rangeFt;
      vm = sug.mode;
      suggested = true;
    }
  } else if (changed === "range") {
    if (vr > 0 && vm === "normal") vm = "darkvision";
    if (vr === 0 && vm !== "normal") vm = "normal";
  } else if (changed === "mode") {
    if (vm === "normal") vr = 0;
    else if (vr === 0) vr = (vm === "blindsight" || vm === "tremorsense") ? 30 : 60;
  }
  return { rangeFt: vr, mode: vm, suggested };
}
function sentidosDe(entidad) {
  const rangeFt = parseVisionRange(entidad?.visionRangeFt);
  const mode = parseVisionMode(entidad?.visionMode, rangeFt);
  const label = VISION_MODES[mode] || VISION_MODES.normal;
  const texto = mode === "normal" && rangeFt === 0 ? `${label} (0 ft)` : `${label} (${rangeFt} ft)`;
  return { rangeFt, mode, label, texto };
}
const distanciaPiesEntre = (posA, posB) => distanciaChebyshev(posA.x, posA.y, posB.x, posB.y) * PIES_POR_CASILLA;
function posicionFicha(id, fichas = S.fichas) {
  const f = (fichas || []).find((k) => k.id === id);
  if (!f) return null;
  return { x: rango(ent(f.x, 0), 0, COLS - 1), y: rango(ent(f.y, 0), 0, S.filas - 1) };
}
function puedeObservadorVerPorSentidos(obs, posObs, posObj, mesa = S.mesa) {
  if (mesa?.unrestrictedVision) return true;
  const sceneLight = LIGHT_MODES.includes(mesa?.sceneLight) ? mesa.sceneLight : "bright";
  const rangeFt = parseVisionRange(obs?.visionRangeFt);
  const mode = parseVisionMode(obs?.visionMode, rangeFt);

  if (mode === "blindsight" || mode === "tremorsense") {
    if (!posObs || !posObj || rangeFt <= 0) return false;
    return distanciaPiesEntre(posObs, posObj) <= rangeFt;
  }
  if (sceneLight === "bright") return true;
  if (!posObs || !posObj) return false;
  const distFt = distanciaPiesEntre(posObs, posObj);
  if (sceneLight === "dim") {
    if (mode === "normal" || rangeFt <= 0) return distFt <= PENUMBRA_NORMAL_FT;
    return distFt <= Math.max(PENUMBRA_NORMAL_FT, rangeFt);
  }
  // Oscuridad total
  if (mode === "normal" || rangeFt <= 0) return false;
  return distFt <= rangeFt;
}
function esCriaturaVisibleParaJugador(monstruo, jugador = S.yo, { mesa = S.mesa, fichas = S.fichas } = {}) {
  if (!monstruo || monstruo.visible === false) return false;
  if (!jugador || jugador.rol === "dm") return true;
  if (mesa?.unrestrictedVision) return true;
  return puedeObservadorVerPorSentidos(jugador, posicionFicha(jugador.id, fichas), posicionFicha(monstruo.id, fichas), mesa);
}
function resumenVisibilidadCriaturaDM(monstruo) {
  const jugs = S.jugadores.filter((j) => j.rol !== "dm");
  let badgeCls = "todos";
  let badgeTxt = "Visible";
  if (monstruo.visible === false) {
    badgeCls = "oculto";
    badgeTxt = "Oculta por el DM";
  } else if (!jugs.length) {
    badgeCls = "todos";
    badgeTxt = S.mesa?.unrestrictedVision ? "Visible (sin restricción)" : "Visible (sin jugadores aún)";
  } else if (S.mesa?.unrestrictedVision) {
    badgeCls = "todos";
    badgeTxt = `Visible para todos (${jugs.length}/${jugs.length})`;
  } else {
    const visibles = jugs.filter((j) => esCriaturaVisibleParaJugador(monstruo, j));
    if (visibles.length === jugs.length) {
      badgeCls = "todos";
      badgeTxt = `Visible para todos (${jugs.length}/${jugs.length})`;
    } else if (visibles.length > 0) {
      badgeCls = "parcial";
      badgeTxt = `Solo para: ${visibles.map((j) => j.nombre).join(", ")}`;
    } else {
      badgeCls = "sin-alcance";
      badgeTxt = `Fuera de alcance visual (0/${jugs.length})`;
    }
  }

  let detectTxt = sentidosDe(monstruo).texto;
  if (jugs.length) {
    if (S.mesa?.unrestrictedVision) {
      detectTxt = `Detecta a todos (${jugs.length})`;
    } else {
      const posM = posicionFicha(monstruo.id);
      const det = jugs.filter((j) => puedeObservadorVerPorSentidos(monstruo, posM, posicionFicha(j.id), S.mesa));
      if (det.length === jugs.length) detectTxt = `Detecta a todos (${jugs.length})`;
      else if (det.length > 0) detectTxt = `Detecta a: ${det.map((j) => j.nombre).join(", ")}`;
      else detectTxt = `No detecta jugadores (${sentidosDe(monstruo).texto})`;
    }
  }
  return { badgeCls, badgeTxt, detectTxt };
}

function normalizarMesa(data) {
  const d = data && typeof data === "object" ? data : {};
  return {
    ...d,
    combatActive: Boolean(d.combatActive),
    turnOrder: Array.isArray(d.turnOrder) ? d.turnOrder.map(String).filter(Boolean) : [],
    activeTurnId: typeof d.activeTurnId === "string" && d.activeTurnId ? d.activeTurnId : null,
    opportunityAlerts: Array.isArray(d.opportunityAlerts) ? d.opportunityAlerts.filter((a) => a && typeof a === "object" && a.id) : [],
    sceneLight: LIGHT_MODES.includes(d.sceneLight) ? d.sceneLight : "bright",
    unrestrictedVision: Boolean(d.unrestrictedVision)
  };
}

function vista(n) {
  $$("[data-vista]").forEach((e) => { e.hidden = e.dataset.vista !== n; });
  scrollTo(0, 0);
}
function setFlujo(f) {
  document.body.dataset.flujo = f;
  $$("[data-flujo-btn]").forEach((b) => b.setAttribute("aria-pressed", b.dataset.flujoBtn === f));
}
function aviso(t, ms = 3000) {
  const e = $("#aviso");
  e.textContent = t; e.classList.add("ver");
  clearTimeout(aviso.t); aviso.t = setTimeout(() => e.classList.remove("ver"), ms);
}
function errorRed(err) {
  console.error(err);
  aviso(err?.code === "permission-denied"
    ? "Firestore bloqueó la acción. Revisa las reglas de seguridad de tu base de datos."
    : "No se pudo conectar con la mesa. Revisa tu conexión e inténtalo de nuevo.");
}

// Errores del flujo de jugador: imprime el error real y lo muestra en el aviso.
function errorJugador(err, paso) {
  console.error(`[Jugador] Error al ${paso}:`, err);
  if (err?.code === "permission-denied") {
    aviso("Firestore bloqueó la acción. Revisa las reglas de seguridad de tu base de datos.", 5500);
    return;
  }
  const detalle = [err?.code, err?.message].filter(Boolean).join(": ");
  aviso(`No se pudo ${paso}${detalle ? ` (${detalle})` : ""}.`, 5500);
}

/* ---------- Reglas de la hoja de personaje ---------- */
const ATRIBUTOS = ["fue", "des", "con", "int", "sab", "car"];
const MONEDAS = ["pc", "pp", "pe", "po", "ppt"];
const modDe = (v) => Math.floor((v - 10) / 2);
const signo = (n) => (n < 0 ? "−" : "+") + Math.abs(n);

// Salvaciones contra muerte: 5 casillas (0 vacía, 1 éxito, 2 fallo). Convierte los contadores antiguos.
const muertePrevia = (p) => {
  const m = Array.isArray(p?.muerte) ? p.muerte.map((v) => rango(ent(v, 0), 0, 2))
    : [...Array(rango(ent(p?.exitos, 0), 0, 3)).fill(1), ...Array(rango(ent(p?.fallos, 0), 0, 3)).fill(2)];
  return Array.from({ length: 5 }, (_, i) => m[i] ?? 0);
};
// Completa y sanea los campos del jugador para compatibilidad entre versiones y Firestore.
function normalizar(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const attrSrc = p.attr && typeof p.attr === "object" ? p.attr : { des: 10 + 2 * ent(p.mod, 0), int: ent(p.intel, 10) };
  const attr = Object.fromEntries(ATRIBUTOS.map((k) => [k, rango(ent(attrSrc[k], 10), 1, 30)]));
  const monSrc = p.mon && typeof p.mon === "object" ? p.mon : {};
  const mon = Object.fromEntries(MONEDAS.map((k) => [k, Math.max(0, ent(monSrc[k], 0))]));
  const muerte = muertePrevia(p);
  const vidaMax = Math.max(1, ent(p.vidaMax, 10));
  const vida = rango(ent(p.vida, vidaMax), 0, vidaMax);
  const id = typeof p.id === "string" && p.id.trim() ? p.id.trim().replace(/\//g, "_") : rid();
  const nombre = String(p.nombre || p.jugador || "").trim();
  const raza = String(p.raza ?? "");
  const sugRaza = sugerirVisionPorRaza(raza);
  const tieneVisionExplicita = p.visionRangeFt !== undefined || p.visionMode !== undefined;
  const visionRangeFt = tieneVisionExplicita ? parseVisionRange(p.visionRangeFt) : (sugRaza ? sugRaza.rangeFt : 0);
  const visionMode = tieneVisionExplicita ? parseVisionMode(p.visionMode, visionRangeFt) : (sugRaza ? sugRaza.mode : "normal");
  const speedFt = parseVelocidad(p.speedFt ?? p.vel);
  const { jugador: _omit, ...resto } = p;
  return {
    ...resto,
    id,
    rol: p.rol === "dm" ? "dm" : "jugador",
    nombre,
    clase: String(p.clase ?? ""),
    raza,
    visionRangeFt,
    visionMode,
    trasfondo: String(p.trasfondo ?? ""),
    alineamiento: String(p.alineamiento ?? ""),
    px: Math.max(0, ent(p.px, 0)),
    comp: rango(ent(p.comp, 2), 0, 9),
    ca: Math.max(0, ent(p.ca, 10)),
    speedFt,
    vel: speedFt,
    diagonalStepsUsed: Math.max(0, ent(p.diagonalStepsUsed, 0)),
    reactionUsed: Boolean(p.reactionUsed),
    vidaMax,
    vida,
    temp: Math.max(0, ent(p.temp, 0)),
    dg: String(p.dg ?? ""),
    dgUsados: Math.max(0, ent(p.dgUsados, 0)),
    muerte,
    exitos: muerte.filter((v) => v === 1).length,
    fallos: muerte.filter((v) => v === 2).length,
    inventario: String(p.inventario ?? ""),
    capacidades: String(p.capacidades ?? ""),
    nota: String(p.nota ?? ""),
    attr,
    mod: modDe(attr.des),
    intel: attr.int,
    mon,
    salv: Array.isArray(p.salv) ? p.salv.map(String).filter(Boolean) : [],
    hab: Array.isArray(p.hab) ? p.hab.map(String).filter(Boolean) : [],
    inspiracion: Math.max(0, ent(p.inspiracion, 0))
  };
}
const CAMPOS_HOJA = ["raza", "visionRangeFt", "visionMode", "trasfondo", "alineamiento", "px", "comp", "ca", "vel", "speedFt", "temp", "dg", "dgUsados", "exitos", "fallos", "muerte", "inventario", "attr", "mon", "salv", "hab"];

/* ---------- Sesión de DM: crear o retomar ---------- */
$("#cCodigo").value = codigoAzar();
$$(".codigo-in").forEach((i) => i.addEventListener("input", () => { i.value = normCodigo(i.value); }));

// La clave solo separa la interfaz; no sustituye a las reglas de seguridad de Firestore.
async function hashClave(codigo, clave) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${codigo}:${clave}`));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
const sesionDm = (codigo) => leer(LS.dm, {})[codigo];
function guardarDm(codigo, datos) { guardar(LS.dm, { ...leer(LS.dm, {}), [codigo]: datos }); }

function entrarComoDm() {
  const d = sesionDm(S.codigo);
  setFlujo("dm");
  $("#dmClave").textContent = d.clave;
  return entrar({
    id: d.id, rol: "dm", nombre: d.nombre, clase: "", vida: 10, vidaMax: 10,
    mod: 0, inspiracion: 0, intel: 10, capacidades: "", nota: "", iniciativa: null
  });
}

$("#fCrear").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nombre = $("#cNombre").value.trim();
  const codigo = normCodigo($("#cCodigo").value) || codigoAzar();
  if (codigo.length < 4) return aviso("El código necesita al menos 4 letras o números.");
  try {
    if ((await getDoc(doc(db, "mesas", codigo))).exists()) return aviso("Ese código ya está en uso. Prueba con otro.");
    const clave = codigoAzar();
    const mesa = {
      nombre,
      modo: "dm-humano",
      dmHash: await hashClave(codigo, clave),
      combatActive: false,
      turnOrder: [],
      activeTurnId: null,
      sceneLight: "bright",
      unrestrictedVision: false
    };
    await setDoc(doc(db, "mesas", codigo), { ...mesa, creada: serverTimestamp() });
    S.codigo = codigo; S.mesa = normalizarMesa(mesa);
    guardarDm(codigo, { id: rid(), nombre: $("#cDmNombre").value.trim() || "DM", clave });
    history.replaceState(null, "", `?mesa=${codigo}`);
    await entrarComoDm();
  } catch (err) { errorRed(err); }
});

$("#fDm").addEventListener("submit", async (e) => {
  e.preventDefault();
  const codigo = normCodigo($("#rCodigo").value), clave = normCodigo($("#rClave").value);
  if (clave.length < 4) return aviso("La clave de DM necesita al menos 4 letras o números.");
  try {
    const s = await getDoc(doc(db, "mesas", codigo));
    if (!s.exists()) return aviso(`No encontramos la mesa ${codigo}. Revisa el código.`);
    const hash = await hashClave(codigo, clave), mesa = s.data();
    // Las mesas creadas antes de esta versión no tienen clave: la primera que se escriba queda registrada.
    if (!mesa.dmHash) await setDoc(doc(db, "mesas", codigo), { dmHash: hash }, { merge: true });
    else if (mesa.dmHash !== hash) return aviso("La clave de DM no coincide.");
    S.codigo = codigo; S.mesa = normalizarMesa(mesa);
    guardarDm(codigo, { id: sesionDm(codigo)?.id ?? rid(), nombre: sesionDm(codigo)?.nombre ?? "DM", clave });
    history.replaceState(null, "", `?mesa=${codigo}`);
    await entrarComoDm();
  } catch (err) { errorRed(err); }
});

/* ---------- Sesión de jugador: unirse ---------- */
$("#fUnir").addEventListener("submit", (e) => { e.preventDefault(); abrirMesa($("#uCodigo").value); });

async function abrirMesa(c, porEnlace = false) {
  const codigo = normCodigo(c);
  if (!codigo) return aviso("Escribe el código de la mesa.");
  try {
    const s = await getDoc(doc(db, "mesas", codigo));
    if (!s.exists()) { vista("inicio"); return aviso(`No encontramos la mesa ${codigo}. Revisa el código.`); }
    S.codigo = codigo; S.mesa = normalizarMesa(s.data());
    history.replaceState(null, "", `?mesa=${codigo}`);
    // Solo el enlace devuelve al DM a su panel; el formulario de código es siempre de jugador.
    if (porEnlace && sesionDm(codigo)) return await entrarComoDm();
    setFlujo("jugador");
    pintarEntrada(true);
  } catch (err) { vista("inicio"); errorRed(err); }
}

/* ---------- Entrada del jugador: personaje y d20 ---------- */
let elegido = null, tirandoEntrada = false;
function personajes() {
  const raw = leer(LS.pers, []);
  if (!Array.isArray(raw)) return [];
  let reparado = false;
  const lista = raw.map((p) => {
    if (!p || typeof p !== "object") { reparado = true; return null; }
    if (p.rol === "dm") return p;
    const norm = normalizar(p);
    if (!p.id || norm.id !== p.id || "jugador" in p) reparado = true;
    return norm;
  }).filter(Boolean);
  if (reparado) guardar(LS.pers, lista);
  return lista.filter((p) => p.rol !== "dm");
}
const claveEntrada = (id) => `${S.codigo}:${id}`;
const entradaDe = (id) => leer(LS.entrada, {})[claveEntrada(id)];
function guardarEntrada(id, valor) {
  const t = leer(LS.entrada, {});
  if (valor) t[claveEntrada(id)] = valor; else delete t[claveEntrada(id)];
  guardar(LS.entrada, t);
}

function pintarEntrada(auto) {
  $("#eMesa").textContent = S.mesa.nombre;
  $("#eCodigo").textContent = S.codigo;
  const lista = personajes(), ult = leer(LS.ult, null);
  lista.sort((a, b) => (b.id === ult) - (a.id === ult));
  if (!lista.some((p) => p.id === elegido)) elegido = lista[0]?.id ?? null;
  $("#listaPj").innerHTML = lista.length
    ? lista.map((p) => `<li class="pj-fila"><button type="button" class="pj" data-id="${esc(p.id)}" aria-pressed="${p.id === elegido}"><strong>${esc(p.nombre || "Sin nombre")}</strong>
        <span>${esc(p.clase || "Sin clase")}. Vida ${esc(p.vida)}/${esc(p.vidaMax)}</span>
        ${p.id === ult ? "<em>Último usado en este navegador</em>" : ""}</button><button type="button" class="btn mini dano pj-borrar" data-borrar="${esc(p.id)}" aria-label="Eliminar a ${esc(p.nombre || "personaje")}">Eliminar</button></li>`).join("")
    : `<li class="vacio">Aún no tienes personajes en este navegador. Crea uno rápido para entrar.</li>`;
  pintarCajaD20();
  vista("entrada");
  montarEscenario("#slotEntrada"); prepararDados3d();
  if (auto && !lista.length) abrirDlg();
}

function pintarCajaD20() {
  const v = elegido && entradaDe(elegido), p = personajes().find((x) => x.id === elegido);
  $("#eDado").className = "dado3d";
  $("#eRes").className = "resultado mini-dado" + (v?.crit ? " " + v.crit : "");
  $("#eNum").textContent = v ? v.dado : "–";
  $("#eTexto").textContent = v ? `${v.dado === 20 ? "¡20 natural! " : ""}Tu iniciativa: ${v.total} (dado ${v.dado}${v.mod ? " " + modTxt(v.mod) : ""})`
    : p ? `Tira por ${p.nombre || "tu personaje"}.` : "Elige un personaje para tirar.";
  $("#bTiraEntrada").disabled = !p || !!v;
  $("#bEntrar").disabled = !v;
}

$("#listaPj").addEventListener("click", (e) => {
  const x = e.target.closest("[data-borrar]");
  if (x) return tirandoEntrada ? null : pedirBorrado(x.dataset.borrar);
  const b = e.target.closest(".pj");
  if (!b || tirandoEntrada) return;
  elegido = b.dataset.id;
  $$(".pj").forEach((x) => x.setAttribute("aria-pressed", x === b));
  pintarCajaD20();
});

$("#bTiraEntrada").onclick = async () => {
  const p = personajes().find((x) => x.id === elegido);
  if (!p || tirandoEntrada || entradaDe(p.id)) return;
  tirandoEntrada = true;
  ["#bTiraEntrada", "#bNuevoPj", "#bEntrar"].forEach((s) => { $(s).disabled = true; });
  try {
    if (cargandoCaja) await Promise.race([cargandoCaja, new Promise((ok) => setTimeout(ok, 3000))]);
    const mod = normalizar(p).mod;
    if (!caja && RETRASO) $("#eDado").classList.add("rueda");
    const { valores, en3d } = await lanzar(1, 20, COLOR_VENTAJA); // dice-box; si no hay 3D, generador seguro
    const dado = rango(ent(valores?.[0], 1), 1, 20);
    guardarEntrada(p.id, {
      dado,
      mod,
      total: Math.max(0, dado + mod),
      crit: dado === 20 ? "nat20" : dado === 1 ? "nat1" : ""
    });
    if (!en3d && RETRASO) await new Promise((ok) => setTimeout(ok, RETRASO));
  } catch (err) {
    errorJugador(err, "tirar tu d20 de entrada");
  } finally {
    tirandoEntrada = false;
    $("#bNuevoPj").disabled = false;
    pintarCajaD20();
    $("#eDado").classList.add("fin");
  }
};

$("#bEntrar").onclick = async () => {
  if (!S.codigo) return aviso("No hay una mesa seleccionada.");
  const raw = personajes().find((x) => x.id === elegido);
  const v = raw && entradaDe(raw.id);
  if (!raw || !v) return;

  const p = normalizar(raw);
  if (!p.nombre) {
    aviso("Ponle un nombre a tu personaje antes de entrar.");
    return abrirDlg(p);
  }

  $("#bEntrar").disabled = true;
  // Comprueba que el nombre no choque con otro participante o criatura en la mesa.
  let msg = null;
  try {
    const [js, ms] = await limite(Promise.all([
      getDocs(collection(db, "mesas", S.codigo, "jugadores")),
      getDocs(collection(db, "mesas", S.codigo, "monstruos"))
    ]), 6000);
    msg = choqueNombre(p, js.docs.map((d) => ({ id: d.id, ...d.data() })), ms.docs.map((d) => d.data()));
  } catch (err) {
    console.warn("[Jugador] No se pudo comprobar si el nombre está repetido; se continúa.", err);
  }
  if (msg) {
    $("#bEntrar").disabled = false;
    aviso(msg);
    return abrirDlg(p);
  }

  const d20 = rango(ent(v.dado, 1), 1, 20);
  const modEntrada = ent(v.mod, p.mod);
  const iniciativa = Math.max(0, ent(v.total, d20 + modEntrada));
  const crit = v.crit || (d20 === 20 ? "nat20" : d20 === 1 ? "nat1" : "");

  try {
    await entrar({ ...p, iniciativa, d20 });
  } catch (err) {
    $("#bEntrar").disabled = false;
    return errorJugador(err, "entrar a la mesa");
  }
  $("#bEntrar").disabled = false;

  if (!S.yo || v.publicada) return;
  try {
    await addDoc(collection(db, "mesas", S.codigo, "tiradas"), {
      autor: S.yo.nombre,
      texto: `Entrada a la mesa (1d20${modTxt(modEntrada)})`,
      detalle: `[${d20}]${modEntrada ? " " + modTxt(modEntrada) : ""}`,
      total: iniciativa,
      crit,
      ts: serverTimestamp()
    });
    guardarEntrada(p.id, { dado: d20, mod: modEntrada, total: iniciativa, crit, publicada: true });
  } catch (err) {
    errorJugador(err, "publicar tu tirada de entrada");
  }
};

$("#bOtra").onclick = () => {
  history.replaceState(null, "", location.pathname);
  vista("inicio");
};

let porBorrar = null;
function pedirBorrado(id) {
  const p = personajes().find((x) => x.id === id);
  if (!p) return;
  porBorrar = id;
  $("#borrarTxt").textContent = `Se eliminará a "${p.nombre || "Sin nombre"}" de este navegador y de la mesa. Esta acción no se puede deshacer.`;
  $("#dlgBorrar").showModal();
}
$("#borrarNo").onclick = () => { porBorrar = null; $("#dlgBorrar").close(); };
$("#dlgBorrar").addEventListener("cancel", () => { porBorrar = null; });
$("#borrarSi").onclick = async () => {
  const id = porBorrar; porBorrar = null;
  $("#dlgBorrar").close();
  const p = id && personajes().find((x) => x.id === id);
  if (!p) return;
  guardar(LS.pers, leer(LS.pers, []).filter((x) => x.id !== id));
  if (leer(LS.ult, null) === id) guardar(LS.ult, null);
  const t = leer(LS.entrada, {}); // también sus tiradas de entrada en cualquier mesa
  Object.keys(t).forEach((k) => { if (k.endsWith(`:${id}`)) delete t[k]; });
  guardar(LS.entrada, t);
  if (elegido === id) elegido = null;
  pintarEntrada();
  aviso(`${p.nombre || "Personaje"} eliminado.`);
  if (S.codigo) { // si seguía registrado en esta mesa, se quita también de Firestore
    try { await deleteDoc(refJug(id)); await deleteDoc(refFicha(id)); }
    catch (err) { console.error("[Jugador] Error al eliminar el registro de la mesa:", err); }
  }
};

let editando = null;
function actualizarTextoSugerenciaPj(raza, rangeFt, mode) {
  const el = $("#pjVisionSug");
  if (!el) return;
  const s = sentidosDe({ visionRangeFt: rangeFt, visionMode: mode }).texto;
  el.textContent = raza ? `Raza "${raza}": ${s} (editable debajo).` : "Sugerencia automática según raza (editable debajo).";
}
function abrirDlg(p) {
  const f = $("#fPj"); f.reset(); editando = p?.id ?? null;
  $("#dlgTit").textContent = p ? "Edita tu personaje" : "Crea tu personaje";
  if (p) {
    const norm = normalizar(p);
    ["nombre", "clase", "raza"].forEach((k) => { f.elements[k].value = norm[k] ?? ""; });
    f.elements.visionRangeFt.value = String(norm.visionRangeFt);
    f.elements.visionMode.value = norm.visionMode;
    f.elements.vida.value = norm.vida; f.elements.vidaMax.value = norm.vidaMax;
    f.elements.speedFt.value = norm.speedFt;
    ATRIBUTOS.forEach((k) => { f.elements[k].value = norm.attr[k]; });
    actualizarTextoSugerenciaPj(norm.raza, norm.visionRangeFt, norm.visionMode);
  } else {
    f.elements.visionRangeFt.value = "0";
    f.elements.visionMode.value = "normal";
    actualizarTextoSugerenciaPj("", 0, "normal");
  }
  $("#dlg").showModal();
}
function enlazarSelectorSentidos(form, alSugerir) {
  if (!form) return;
  const inRaza = form.elements.raza;
  const selRango = form.elements.visionRangeFt;
  const selModo = form.elements.visionMode;
  if (!inRaza || !selRango || !selModo) return;
  const aplicar = (changed) => {
    const res = emparejarSentidos({
      changed,
      raza: inRaza.value.trim(),
      rangeFt: selRango.value,
      mode: selModo.value
    });
    if (changed !== "raza" || res.suggested) {
      selRango.value = String(res.rangeFt);
      selModo.value = res.mode;
    }
    alSugerir?.(inRaza.value.trim(), parseVisionRange(selRango.value), selModo.value);
  };
  inRaza.addEventListener("input", () => aplicar("raza"));
  inRaza.addEventListener("change", () => aplicar("raza"));
  selRango.addEventListener("change", () => aplicar("range"));
  selModo.addEventListener("change", () => aplicar("mode"));
}
enlazarSelectorSentidos($("#fPj"), actualizarTextoSugerenciaPj);
$("#bNuevoPj").onclick = () => abrirDlg();
$("#dlgCancel").onclick = () => $("#dlg").close();
$("#fPj").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const nombre = String(f.get("nombre") ?? "").trim();
  if (!nombre) return aviso("Ponle un nombre a tu personaje.");
  const base = editando ? personajes().find((x) => x.id === editando) : null;
  const vidaMax = Math.max(1, ent(f.get("vidaMax"), 10));
  const speedFt = parseVelocidad(f.get("speedFt"));
  const visionRangeFt = parseVisionRange(f.get("visionRangeFt"));
  const visionMode = parseVisionMode(f.get("visionMode"), visionRangeFt);
  const p = normalizar({
    ...base, id: base?.id ?? rid(), rol: "jugador", nombre, clase: String(f.get("clase") ?? "").trim(),
    raza: String(f.get("raza") ?? "").trim(),
    visionRangeFt, visionMode,
    vidaMax, vida: rango(ent(f.get("vida"), vidaMax), 0, vidaMax),
    speedFt, vel: speedFt,
    attr: Object.fromEntries(ATRIBUTOS.map((k) => [k, ent(f.get(k), 10)]))
  });
  $("#dlg").close();
  const l = leer(LS.pers, []), i = l.findIndex((x) => x.id === p.id);
  if (i >= 0) l[i] = p; else l.push(p);
  guardar(LS.pers, l);
  elegido = p.id;
  pintarEntrada();
});

// Garantiza tipos válidos y sin undefined/NaN antes de guardar en Firestore.
const limpiar = (o) => JSON.parse(JSON.stringify(o, (k, v) => (typeof v === "number" && !Number.isFinite(v) ? 0 : v)));
async function escribirJugador() {
  const { actualizado, ...datos } = datosPublicos();
  await setDoc(refJug(S.yo.id), { ...limpiar(datos), actualizado: serverTimestamp() }, { merge: true });
}
async function entrar(p) {
  S.unsubs.forEach((u) => u()); S.unsubs = [];
  arr = null; S.arrastre = false;
  S.listo = { mesa: false, jugadores: false, monstruos: false };
  S.mesa = normalizarMesa(S.mesa);
  const esDm = p.rol === "dm";
  if (esDm) {
    S.yo = { ...normalizar(p), rol: "dm", iniciativa: p.iniciativa ?? null, d20: p.d20 ?? null };
    try { await setDoc(refJug(S.yo.id), datosPublicos(), { merge: true }); }
    catch (err) { S.yo = null; return errorRed(err); }
  } else {
    const base = normalizar(p);
    const iniciativa = p.iniciativa === null || p.iniciativa === undefined ? null : Math.max(0, ent(p.iniciativa, 0));
    const d20 = p.d20 === null || p.d20 === undefined ? null : rango(ent(p.d20, 1), 1, 20);
    let movementRemainingFt = base.speedFt;
    let diagonalStepsUsed = 0;
    let reactionUsed = false;
    if (S.mesa.combatActive) {
      const prev = await getDoc(refJug(base.id)).catch(() => null);
      if (prev?.exists()) {
        const pd = prev.data();
        if (typeof pd.movementRemainingFt === "number") {
          movementRemainingFt = rango(ent(pd.movementRemainingFt, base.speedFt), 0, base.speedFt);
        }
        if (typeof pd.diagonalStepsUsed === "number") {
          diagonalStepsUsed = Math.max(0, ent(pd.diagonalStepsUsed, 0));
        }
        if (typeof pd.reactionUsed === "boolean") {
          reactionUsed = pd.reactionUsed;
        }
      }
    }
    S.yo = { ...base, rol: "jugador", iniciativa, d20, movementRemainingFt, diagonalStepsUsed, reactionUsed };
    persistirLocal();
    try {
      await escribirJugador();
    } catch (err) {
      S.yo = null;
      throw err;
    }
    await crearFicha();
  }
  $("#mNombre").textContent = S.mesa.nombre;
  $("#mCodigo").textContent = S.codigo;
  $("#cHoja").hidden = S.yo.rol === "dm";
  $("#cDm").hidden = S.yo.rol !== "dm";
  $("#cEnemigos").hidden = S.yo.rol !== "dm";
  document.body.dataset.rol = S.yo.rol; // separa por completo el panel de DM de la ficha de jugador
  $("#total3d").hidden = true;
  S.escenaUrl = ""; S.monstruos = []; S.fichas = []; S.jugadores = []; S.tiradas = []; S.nuevasTiradas = new Set();
  $("#tablero").hidden = true; $("#mapa").removeAttribute("src"); $("#escVacio").hidden = false;
  $("#dNum").textContent = "–"; $("#res").className = "resultado"; $("#d3").className = "dado3d";
  pintarHoja(); pintarCombate(); syncModo();
  S.cargado = false;
  S.unsubs = [
    onSnapshot(collection(db, "mesas", S.codigo, "jugadores"), pintarJugadores, errorRed),
    onSnapshot(query(collection(db, "mesas", S.codigo, "tiradas"), orderBy("ts", "desc"), limit(40)), pintarHistorial, errorRed),
    onSnapshot(doc(db, "mesas", S.codigo), pintarMesaDoc, errorRed),
    onSnapshot(collection(db, "mesas", S.codigo, "fichas"), (snap) => {
      S.fichas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      pintarCombate();
      pintarMesa();
      pintarListaEnemigos();
      renderHistorial();
      if (!S.arrastre) pintarFichas();
    }, errorRed),
    onSnapshot(query(collection(db, "mesas", S.codigo, "monstruos"), orderBy("orden")), pintarEnemigos, errorRed)
  ];
  vista("mesa");
  montarEscenario("#slotMesa"); prepararDados3d();
}

function datosPublicos() {
  if (S.yo.rol === "dm") {
    const { nombre, clase, vida, vidaMax, mod, rol, iniciativa, d20, nota, inspiracion, intel, capacidades } = S.yo;
    return { nombre, clase, vida, vidaMax, mod, rol, iniciativa, d20, nota, inspiracion, intel, capacidades, actualizado: serverTimestamp() };
  }
  const y = normalizar(S.yo);
  const iniciativa = S.yo.iniciativa === null || S.yo.iniciativa === undefined ? null : Math.max(0, ent(S.yo.iniciativa, 0));
  const d20 = S.yo.d20 === null || S.yo.d20 === undefined ? null : rango(ent(S.yo.d20, 1), 1, 20);
  const movementRemainingFt = rango(ent(S.yo.movementRemainingFt, y.speedFt), 0, y.speedFt);
  const diagonalStepsUsed = Math.max(0, ent(S.yo.diagonalStepsUsed, 0));
  const reactionUsed = Boolean(S.yo.reactionUsed);
  const datos = {
    nombre: y.nombre || "Aventurero",
    clase: y.clase,
    vida: y.vida,
    vidaMax: y.vidaMax,
    mod: y.mod,
    rol: "jugador",
    iniciativa,
    d20,
    speedFt: y.speedFt,
    movementRemainingFt,
    diagonalStepsUsed,
    reactionUsed,
    nota: y.nota,
    inspiracion: y.inspiracion,
    intel: y.intel,
    capacidades: y.capacidades,
    actualizado: serverTimestamp()
  };
  CAMPOS_HOJA.forEach((k) => { datos[k] = y[k]; });
  return datos;
}
function persistirLocal() {
  if (S.yo.rol === "dm") return; // el DM no es un personaje guardado
  const { iniciativa, d20, movementRemainingFt, diagonalStepsUsed, reactionUsed, ...p } = normalizar(S.yo); // el estado de mesa/combate no se guarda en la plantilla local
  const l = leer(LS.pers, []), i = l.findIndex((x) => x.id === p.id);
  if (i >= 0) l[i] = p; else l.push(p);
  guardar(LS.pers, l); guardar(LS.ult, p.id);
}
async function cambiar(parcial) {
  Object.assign(S.yo, parcial);
  const yoArr = S.jugadores.find((j) => j.id === S.yo.id);
  if (yoArr) Object.assign(yoArr, parcial);
  persistirLocal();
  try {
    const { actualizado, ...datos } = datosPublicos();
    await setDoc(refJug(S.yo.id), { ...limpiar(datos), actualizado: serverTimestamp() }, { merge: true });
  } catch (err) {
    errorJugador(err, "guardar tu ficha");
  }
}

/* ---------- Hoja del personaje ---------- */
const leerRuta = (o, ruta) => ruta.split(".").reduce((v, k) => v?.[k], o);

function pintarHoja() {
  const y = S.yo;
  $$("[data-h]").forEach((el) => {
    if (el !== document.activeElement) el.value = leerRuta(y, el.dataset.h) ?? ""; // no pisa lo que se está escribiendo
  });
  const bono = (lista, clave, atributo) => modDe(y.attr[atributo]) + (lista.includes(clave) ? y.comp : 0);
  $$("[data-mod]").forEach((o) => { o.textContent = signo(modDe(y.attr[o.dataset.mod])); });
  $$("[data-salv]").forEach((c) => {
    c.checked = y.salv.includes(c.dataset.salv);
    $(`[data-vsalv="${c.dataset.salv}"]`).textContent = signo(bono(y.salv, c.dataset.salv, c.dataset.salv));
  });
  $$("[data-hab]").forEach((c) => {
    c.checked = y.hab.includes(c.dataset.hab);
    $(`[data-vhab="${c.dataset.hab}"]`).textContent = signo(bono(y.hab, c.dataset.hab, c.dataset.attr));
  });
  $$("#hMuerte [data-m]").forEach((b, i) => {
    const v = y.muerte[i] ?? 0;
    b.textContent = ["", "✓", "✕"][v]; b.dataset.v = v;
    b.setAttribute("aria-label", `Tirada ${i + 1}: ${["sin marcar", "éxito", "fallo"][v]}`);
  });
  const ok = y.muerte.filter((v) => v === 1).length, mal = y.muerte.filter((v) => v === 2).length;
  $("#hMuerteEst").textContent = ok >= 3 ? "Estable" : mal >= 3 ? "Muerto" : ok || mal ? `${ok}✓ ${mal}✕` : "";
  $("#hPasiva").textContent = Math.max(0, 10 + bono(y.hab, "percepcion", "sab"));
  $("#hModIni").textContent = signo(y.mod);
  $("#hIni").textContent = y.iniciativa ?? "–";
  const vel = velocidadDe(y);
  const mov = rango(ent(y.movementRemainingFt, vel), 0, vel);
  const diag = Math.max(0, ent(y.diagonalStepsUsed, 0));
  $("#hMov").textContent = `${mov}/${vel} ft`;
  $("#hDiag").textContent = diag > 0 ? `(${diag} diag.)` : "";
  $("#hSentidos").textContent = sentidosDe(y).texto;
  $("#hInsp").textContent = y.inspiracion; $("#bInsp").disabled = ocupado || !(y.inspiracion > 0);
  $("#hVida").textContent = `${y.vida} / ${y.vidaMax}${y.temp ? ` (+${y.temp} temporales)` : ""}`;
  const pct = rango((y.vida / y.vidaMax) * 100, 0, 100);
  $("#hBarra").dataset.e = pct <= 30 ? "bajo" : pct <= 60 ? "medio" : "alto";
  $("#hBarra i").style.width = pct + "%";
}

function ajustarVida(d) {
  const y = S.yo, cambios = {};
  if (d < 0) { // el daño gasta primero los HP temporales
    const absorbe = Math.min(y.temp, -d);
    cambios.temp = y.temp - absorbe;
    cambios.vida = rango(y.vida + d + absorbe, 0, y.vidaMax);
  } else {
    cambios.vida = rango(y.vida + d, 0, y.vidaMax);
    if (y.vida === 0 && cambios.vida > 0) { cambios.exitos = 0; cambios.fallos = 0; cambios.muerte = [0, 0, 0, 0, 0]; }
  }
  cambiar(cambios); pintarHoja();
}
const cantidad = () => Math.max(1, ent($("#hCant").value, 1));

$$("[data-hp]").forEach((b) => { b.onclick = () => ajustarVida(+b.dataset.hp); });
$("#bDano").onclick = () => ajustarVida(-cantidad());
$("#bCura").onclick = () => ajustarVida(cantidad());

$("#cHoja").addEventListener("change", (e) => {
  const t = e.target, y = S.yo;
  if (!y) return;
  if (t.dataset.salv || t.dataset.hab) {
    const campo = t.dataset.salv ? "salv" : "hab", clave = t.dataset.salv || t.dataset.hab;
    const resto = y[campo].filter((k) => k !== clave);
    cambiar({ [campo]: t.checked ? [...resto, clave] : resto });
  } else if (t.dataset.h) {
    const [campo, sub] = t.dataset.h.split(".");
    const valor = t.type === "number" ? ent(t.value, 0) : t.value.trim();
    if (campo === "nombre") { // nombre único en la mesa
      const msg = !valor ? "Este nombre no puede quedar vacío." : choqueNombre({ ...y, nombre: valor }, S.jugadores, S.monstruos);
      if (msg) { t.value = y.nombre ?? ""; return aviso(msg); }
      cambiar({ nombre: valor });
      setDoc(refFicha(y.id), { tipo: "jugador", nombre: valor }, { merge: true })
        .catch((err) => console.error("[Jugador] Error al actualizar el nombre en la ficha:", err));
    } else if (sub) {
      const val = campo === "attr" ? rango(valor, 1, 30) : Math.max(0, valor);
      const nuevoSub = { ...y[campo], [sub]: val };
      const extra = campo === "attr" ? { mod: modDe(nuevoSub.des), intel: nuevoSub.int } : {};
      cambiar({ [campo]: nuevoSub, ...extra });
    } else if (campo === "vidaMax") {
      const vidaMax = Math.max(1, valor);
      cambiar({ vidaMax, vida: Math.min(y.vida, vidaMax) });
    } else if (campo === "speedFt" || campo === "vel") {
      const speedFt = parseVelocidad(t.value);
      t.value = speedFt;
      const movementRemainingFt = calcularSaldoTrasCambioVelocidad(y, speedFt, S.mesa?.combatActive);
      cambiar({ speedFt, vel: speedFt, movementRemainingFt });
      pintarCombate();
      pintarMesa();
    } else if (campo === "raza") {
      const { rangeFt, mode, suggested } = emparejarSentidos({
        changed: "raza", raza: valor, rangeFt: y.visionRangeFt, mode: y.visionMode
      });
      if (suggested) {
        cambiar({ raza: valor, visionRangeFt: rangeFt, visionMode: mode });
        aviso(`Sentidos sugeridos para ${valor}: ${sentidosDe({ visionRangeFt: rangeFt, visionMode: mode }).texto}.`);
      } else {
        cambiar({ raza: valor });
      }
      pintarCombate(); pintarMesa(); if (!S.arrastre) pintarFichas(); renderHistorial();
    } else if (campo === "visionRangeFt") {
      const { rangeFt, mode } = emparejarSentidos({
        changed: "range", raza: y.raza, rangeFt: valor, mode: y.visionMode
      });
      cambiar({ visionRangeFt: rangeFt, visionMode: mode });
      pintarCombate(); pintarMesa(); if (!S.arrastre) pintarFichas(); renderHistorial();
    } else if (campo === "visionMode") {
      const { rangeFt, mode } = emparejarSentidos({
        changed: "mode", raza: y.raza, rangeFt: y.visionRangeFt, mode: valor
      });
      cambiar({ visionRangeFt: rangeFt, visionMode: mode });
      pintarCombate(); pintarMesa(); if (!S.arrastre) pintarFichas(); renderHistorial();
    } else {
      cambiar({ [campo]: valor });
    }
  } else return;
  pintarHoja();
});

$("#hMuerte").addEventListener("click", (e) => {
  const b = e.target.closest("[data-m]");
  if (!b || !S.yo) return;
  const m = [...S.yo.muerte], i = +b.dataset.m;
  m[i] = (m[i] + 1) % 3; // vacía → ✓ éxito → ✕ fallo → vacía
  cambiar({ muerte: m, exitos: m.filter((v) => v === 1).length, fallos: m.filter((v) => v === 2).length });
  pintarHoja();
});

/* ---------- Dados ---------- */
function syncModo() {
  const ok = S.dado === 20 && ent($("#dN").value, 1) === 1;
  $$("input[name=modo]").forEach((r) => { r.disabled = !ok && r.value !== "normal"; });
  if (!ok) $("input[name=modo][value=normal]").checked = true;
}
$("#dados").addEventListener("click", (e) => {
  const b = e.target.closest(".dado"); if (!b) return;
  S.dado = +b.dataset.d;
  $$(".dado").forEach((x) => x.setAttribute("aria-pressed", x === b));
  syncModo();
});
$("#dN").oninput = syncModo;

function mostrarDado(total, crit, d) {
  const el = $("#res"), die = $("#d3"), num = $("#dNum");
  clearInterval(mostrarDado.t);
  el.className = "resultado"; die.className = "dado3d";
  void die.offsetWidth;
  if (RETRASO) { die.classList.add("rueda"); mostrarDado.t = setInterval(() => { num.textContent = azar(d) + 1; }, 70); }
  setTimeout(() => {
    clearInterval(mostrarDado.t);
    num.textContent = total; die.classList.remove("rueda"); die.classList.add("fin");
    if (crit) el.classList.add(crit);
  }, RETRASO);
}

/* Dados 3D (@3d-dice/dice-box). Si algo falla, queda el dado 2D de siempre. */
const DADOS_BASE = "https://cdn.jsdelivr.net/npm/@3d-dice/dice-box@1.1.4/dist/";
const COLOR_DADO = "#b88a4a", COLOR_VENTAJA = "#9a8cff";
let caja = null, cargandoCaja = null, ocupado = false;

const limite = (promesa, ms) => new Promise((ok, mal) => {
  const t = setTimeout(() => mal(new Error("Tiempo de espera agotado")), ms);
  promesa.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); mal(e); });
});
function hayWebGL() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); }
  catch { return false; }
}
function sin3d(motivo) {
  caja = null;
  $("#escenario").classList.remove("con3d");
  $("#total3d").hidden = true;
  $("#estado3d").textContent = motivo;
}
// El mismo escenario 3D sirve en la entrada (d20 de turno) y en la mesa: se mueve de sitio sin recargarlo.
function montarEscenario(slot) {
  const e = $("#escenario"), s = $(slot);
  if (!s || e.parentElement === s) return;
  s.append(e); caja?.clear(); $("#total3d").hidden = true;
  dispatchEvent(new Event("resize"));
}
function prepararDados3d() {
  if (cargandoCaja) { dispatchEvent(new Event("resize")); return; } // reajusta el lienzo al volver a la mesa
  if (!RETRASO) { cargandoCaja = Promise.resolve(); return sin3d("Animación reducida: dados en 2D."); }
  if (!hayWebGL()) { cargandoCaja = Promise.resolve(); return sin3d("Este navegador no admite 3D: dados en 2D."); }
  cargandoCaja = limite((async () => {
    const { default: DiceBox } = await import(`${DADOS_BASE}dice-box.es.min.js`);
    const c = new DiceBox({
      container: "#caja3d", origin: DADOS_BASE, assetPath: "assets/",
      theme: "default", themeColor: COLOR_DADO, scale: 9
    });
    await c.init();
    return c;
  })(), 20000).then((c) => {
    caja = c;
    $("#escenario").classList.add("con3d");
    $("#estado3d").textContent = "";
    dispatchEvent(new Event("resize"));
  }).catch((err) => { console.warn("Dados 3D no disponibles:", err); sin3d("No se pudo cargar el 3D: dados en 2D."); });
}

// Devuelve los valores de cada dado: del motor 3D o, si no está listo, del generador seguro.
async function lanzar(n, d, color) {
  // El d100 se tira como dos d10 (decenas y unidades); 00 + 0 cuenta como 100, así resuelve de 1 a 100.
  const cubos = d === 100 ? 2 * n : n, caras = d === 100 ? 10 : d;
  if (caja) {
    try {
      $("#total3d").hidden = true;
      $("#escenario").scrollIntoView({ behavior: "smooth", block: "nearest" });
      const r = await limite(caja.roll(`${cubos}d${caras}`, { themeColor: color }), 10000);
      const v = r.map((x) => (caras === 10 && x.value === 0 ? 10 : x.value));
      if (v.length === cubos && v.every((x) => x >= 1 && x <= caras)) {
        const valores = d === 100 ? Array.from({ length: n }, (_, i) => ((v[2 * i] % 10) * 10 + (v[2 * i + 1] % 10)) || 100) : v;
        return { valores, en3d: true };
      }
      throw new Error("Resultado incompleto");
    } catch (err) { console.warn(err); caja?.clear(); sin3d("El 3D falló: dados en 2D."); }
  }
  return { valores: Array.from({ length: n }, () => azar(d) + 1), en3d: false };
}

const publicarTirada = (codigo, datos) =>
  addDoc(collection(db, "mesas", codigo, "tiradas"), { ...datos, ts: serverTimestamp() }).catch(errorRed);

function bloquearDados(v) {
  ocupado = v;
  ["#bTirar", "#bIni"].forEach((s) => { $(s).disabled = v; });
  $("#bInsp").disabled = v || !(S.yo?.inspiracion > 0);
  $$("[data-oa-lanzar]").forEach((b) => { b.disabled = v; });
}

async function tirar({ d, n, mod, modo, texto, autor: otro, extra = null }) {
  if (ocupado) return null;
  bloquearDados(true);
  const codigo = S.codigo, autor = otro || S.yo.nombre;
  const meta = extra || (!otro && S.yo ? { autorId: S.yo.id, autorRol: S.yo.rol === "dm" ? "dm" : "jugador" } : {});
  try {
    const adv = d === 20 && n === 1 && modo !== "normal";
    const { valores: dados, en3d } = await lanzar(adv ? 2 : n, d, adv ? COLOR_VENTAJA : COLOR_DADO);
    const usado = adv ? (modo === "ventaja" ? Math.max(...dados) : Math.min(...dados)) : dados.reduce((a, b) => a + b, 0);
    const total = Math.max(0, usado + mod);
    const crit = d === 20 && n === 1 ? (usado === 20 ? "nat20" : usado === 1 ? "nat1" : "") : "";
    const detalle = `[${dados.join(", ")}]${adv ? " " + modo : ""}${mod ? " " + modTxt(mod) : ""}`;
    if (en3d) {
      const t = $("#total3d");
      t.textContent = `Total ${total}`; t.className = `total3d ${crit}`; t.hidden = false;
    } else {
      mostrarDado(total, crit, d);
      await new Promise((ok) => setTimeout(ok, RETRASO));
    }
    await publicarTirada(codigo, { ...meta, autor, texto: texto || `${n}d${d}${modTxt(mod)}`, detalle, total, crit });
    return { total, crit, dado: usado };
  } finally { bloquearDados(false); }
}

$("#bInsp").onclick = () => {
  if (ocupado || !(S.yo.inspiracion > 0)) return;
  cambiar({ inspiracion: S.yo.inspiracion - 1 }); pintarHoja();
  tirar({ d: 20, n: 1, mod: 0, modo: "ventaja", texto: "Inspiración (1d20 con ventaja)" });
};
$("#bTirar").onclick = () => {
  const n = rango(ent($("#dN").value, 1), 1, 20);
  tirar({ d: S.dado, n, mod: Math.max(0, ent($("#dMod").value, 0)), modo: $("input[name=modo]:checked").value });
};
$("#bIni").onclick = async () => {
  const yo = S.yo;
  const r = await tirar({ d: 20, n: 1, mod: yo.mod, modo: "normal", texto: `Iniciativa (1d20${modTxt(yo.mod)})` });
  if (!r || S.yo !== yo) return;
  cambiar({ iniciativa: r.total, d20: r.dado }); pintarHoja();
  // Si recarga la página, vuelve con este turno y no con el de entrada.
  guardarEntrada(yo.id, { dado: r.dado, mod: yo.mod, total: r.total, crit: r.crit, publicada: true });
};

/* ---------- Tiempo real: jugadores, combate e historial ---------- */
const pasivaDe = (j) => (j.attr ? Math.max(0, 10 + modDe(j.attr.sab) + (j.hab?.includes("percepcion") ? j.comp : 0)) : "–");

// Prioridad de turnos: 20 natural primero, luego mayor resultado, luego mayor d20 y al final alfabético.
const claveTurno = (j) => [j.rol === "dm" ? 1 : 0, j.d20 === 20 ? 1 : 0, j.iniciativa ?? -1, j.d20 ?? 0];
function compararParticipantes(a, b) {
  const x = claveTurno(a), y = claveTurno(b), i = x.findIndex((v, k) => v !== y[k]);
  return i < 0 ? String(a.nombre ?? "").localeCompare(String(b.nombre ?? "")) : y[i] - x[i];
}
function participantesCombate() {
  const jugs = S.jugadores.filter((j) => j.rol !== "dm");
  const mons = S.monstruos.filter((m) => m.visible || m.iniciativa != null).map((m) => ({ ...m, rol: "criatura" }));
  return [...jugs, ...mons].sort(compararParticipantes);
}
const construirTurnOrder = () => participantesCombate().map((p) => p.id);
function participantePorId(id) {
  if (!id) return null;
  const j = S.jugadores.find((x) => x.id === id && x.rol !== "dm");
  if (j) return j;
  const m = S.monstruos.find((x) => x.id === id);
  return m ? { ...m, rol: "criatura" } : null;
}
function nombreTurnoVisible(id) {
  const p = participantePorId(id);
  if (!p) return "Sin definir";
  if (p.rol === "criatura" && S.yo?.rol !== "dm" && !esCriaturaVisibleParaJugador(p, S.yo)) return "Criatura oculta";
  return p.nombre || "Sin nombre";
}

function textoEstadoLuz(dm, yo) {
  if (!S.mesa) return "";
  const luzKey = S.mesa.sceneLight || "bright";
  const label = LIGHT_LABELS[luzKey] || LIGHT_LABELS.bright;
  if (S.mesa.unrestrictedVision) {
    return `${label} · ✨ Visión sin restricción (todos ven a los enemigos mostrados)`;
  }
  const extraLuz = luzKey === "dim"
    ? ` · Visión normal limitada a ${PENUMBRA_NORMAL_FT} ft`
    : luzKey === "darkness"
      ? " · Solo sentidos en oscuridad/ciega"
      : "";
  if (dm || !yo) return `${label}${extraLuz}`;
  return `${label}${extraLuz} · Tus sentidos: ${sentidosDe(yo).texto}`;
}

function pintarIluminacion() {
  if (!S.mesa) return;
  const dm = S.yo?.rol === "dm";
  const luzKey = S.mesa.sceneLight || "bright";
  const sinRest = Boolean(S.mesa.unrestrictedVision);

  const selLuz = $("#dmLuz");
  const chkSinRest = $("#dmSinRestriccion");
  if (selLuz && document.activeElement !== selLuz) selLuz.value = luzKey;
  if (chkSinRest) chkSinRest.checked = sinRest;

  const txt = textoEstadoLuz(dm, S.yo);
  const cls = `luz-banner ${sinRest ? "sin-restriccion" : luzKey}`;
  [$("#estadoLuzMesa"), $("#estadoLuzEscena")].filter(Boolean).forEach((el) => {
    if (el.id === "estadoLuzMesa" && dm) { el.hidden = true; return; }
    el.hidden = false;
    el.className = cls;
    el.textContent = txt;
  });

  const tablero = $("#tablero");
  if (tablero) {
    tablero.classList.toggle("luz-dim", !sinRest && luzKey === "dim");
    tablero.classList.toggle("luz-darkness", !sinRest && luzKey === "darkness");
  }
}

function pintarCombate() {
  if (!S.mesa) return;
  pintarIluminacion();
  const dm = S.yo?.rol === "dm";
  const activa = Boolean(S.mesa.combatActive);
  const ordenBase = S.mesa.turnOrder.length ? S.mesa.turnOrder : construirTurnOrder();
  const activeId = S.mesa.activeTurnId;
  const idx = activeId ? ordenBase.indexOf(activeId) : -1;
  const nombreActivo = activeId ? nombreTurnoVisible(activeId) : "";
  const hayParticipantes = participantesCombate().length > 0;
  const activo = activeId ? participantePorId(activeId) : null;
  const mostrarMovActivo = Boolean(activo) && (dm || activo.rol !== "criatura" || esCriaturaVisibleParaJugador(activo, S.yo));
  const movActivoTxt = mostrarMovActivo
    ? ` · Mov: ${rango(ent(activo.movementRemainingFt, velocidadDe(activo)), 0, velocidadDe(activo))}/${velocidadDe(activo)} ft`
    : "";

  $("#bCombateToggle").textContent = activa ? "Pausar combate" : (activeId ? "Reanudar combate" : "Iniciar combate");
  $("#bSigTurno").disabled = !(hayParticipantes && (activa || activeId));
  $("#bReiniciarRonda").disabled = !hayParticipantes;
  const posTxt = idx >= 0 ? ` (${idx + 1}/${ordenBase.length})` : "";
  $("#dmCombateEstado").textContent = activeId
    ? (activa ? `Combate activo · Turno actual: ${nombreActivo}${posTxt}${movActivoTxt}` : `Combate en pausa · Turno en espera: ${nombreActivo}${posTxt}`)
    : "Combate inactivo. Inicia cuando estén listos los participantes.";

  const bannerMesa = $("#estadoCombateMesa");
  const bannerEscena = $("#turnoEscena");
  const esMio = !dm && activeId === S.yo?.id;
  const mostrarBtnTurno = Boolean(esMio && activa && hayParticipantes && ordenBase.length > 0);
  ["#jTurnoAcc", "#jTurnoMapaAcc"].forEach((s) => { const el = $(s); if (el) el.hidden = !mostrarBtnTurno; });
  ["#bTerminarTurno", "#bTerminarTurnoMapa"].forEach((s) => { const b = $(s); if (b) b.disabled = combateOcupado || !mostrarBtnTurno; });

  if (!activa && !activeId) {
    bannerMesa.hidden = true;
    bannerEscena.hidden = true;
    pintarOportunidad();
    return;
  }
  const clase = "turno-banner" + (activa ? (esMio ? " mio" : "") : " pausa");
  bannerMesa.hidden = false;
  bannerMesa.className = clase;
  bannerMesa.textContent = activa
    ? (esMio ? `⚔️ Combate activo · ¡Es tu turno!${posTxt}${movActivoTxt}` : `⚔️ Combate activo · Turno actual: ${nombreActivo}${posTxt}${movActivoTxt}`)
    : `⏸️ Combate en pausa · Turno en espera: ${nombreActivo}${posTxt}`;

  bannerEscena.hidden = false;
  bannerEscena.className = clase;
  if (!activa) {
    bannerEscena.textContent = `⏸️ Combate en pausa · Turno en espera: ${nombreActivo} · Movimiento libre en el mapa.`;
  } else if (esMio) {
    bannerEscena.textContent = `⚔️ Combate activo · ¡Es tu turno!${movActivoTxt} · Puedes mover tu ficha en el mapa.`;
  } else if (dm) {
    bannerEscena.textContent = `⚔️ Combate activo · Turno actual: ${nombreActivo}${movActivoTxt} · Enemigos fuera de turno bloqueados (pausa el combate para mover libremente).`;
  } else {
    bannerEscena.textContent = `⚔️ Combate activo · Turno actual: ${nombreActivo}${movActivoTxt} · Movimiento en el mapa bloqueado hasta tu turno.`;
  }
  pintarOportunidad();
}

function alertasVisiblesOportunidad() {
  if (!S.mesa?.combatActive || !S.yo) return [];
  const alertas = S.mesa.opportunityAlerts || [];
  if (S.yo.rol === "dm") return alertas.filter((a) => a.attackerRole === "criatura");
  return alertas.filter((a) => a.attackerRole === "jugador" && a.attackerId === S.yo.id);
}
function pintarOportunidad() {
  const zonas = [$("#alertaOportunidad"), $("#alertaOportunidadMapa")].filter(Boolean);
  if (!zonas.length) return;
  const visibles = alertasVisiblesOportunidad();
  if (!visibles.length) {
    zonas.forEach((z) => { z.hidden = true; z.innerHTML = ""; });
    return;
  }
  const dm = S.yo?.rol === "dm";
  const html = visibles.map((a) => {
    const atacante = participantePorId(a.attackerId);
    const gastada = atacante ? Boolean(atacante.reactionUsed) : Boolean(a.reactionUsedAtTrigger);
    let objetivoTxt = a.targetName;
    if (!dm && (a.targetRole === "criatura" || S.monstruos.some((m) => m.id === a.targetId))) {
      const m = S.monstruos.find((x) => x.id === a.targetId);
      if (!esCriaturaVisibleParaJugador(m, S.yo)) objetivoTxt = "Una criatura oculta";
    }
    const accion = gastada
      ? `<span class="nota">Reacción ya gastada en esta ronda</span>`
      : `<button class="btn primario mini" type="button" data-oa-lanzar="${esc(a.id)}"${ocupado ? " disabled" : ""}>⚡ Lanzar reacción (1d20)</button>`;
    return `<div class="oa-alerta" role="status">
      <div class="oa-alerta-txt">
        <strong>⚡ Ataque de oportunidad</strong>
        <span>${esc(objetivoTxt)} salió del alcance de <strong>${esc(a.attackerName)}</strong>.</span>
      </div>
      <div class="ctrl">
        ${accion}
        <button class="btn sec mini" type="button" data-oa-cerrar="${esc(a.id)}">Cerrar</button>
      </div>
    </div>`;
  }).join("");
  zonas.forEach((z) => { z.hidden = false; z.innerHTML = html; });
}
async function registrarProvocacionesOportunidad(alertasOA) {
  if (!alertasOA.length || !S.codigo) return;
  const enriquecidas = alertasOA.map((a) => ({
    ...a,
    targetRole: a.attackerRole === "criatura" ? "jugador" : "criatura"
  }));
  const prev = S.mesa?.opportunityAlerts || [];
  const filtradas = prev.filter((a) => !enriquecidas.some((n) => n.attackerId === a.attackerId && n.targetId === a.targetId));
  const proximas = [...filtradas, ...enriquecidas].slice(-8);
  if (S.mesa) S.mesa.opportunityAlerts = proximas;
  pintarOportunidad();

  const dm = S.yo?.rol === "dm";
  const nombresVisibles = enriquecidas.map((a) => {
    if (dm || a.attackerRole === "jugador") return a.attackerName;
    const m = S.monstruos.find((x) => x.id === a.attackerId);
    return esCriaturaVisibleParaJugador(m, S.yo) ? a.attackerName : null;
  });
  const conocidos = nombresVisibles.filter(Boolean);
  aviso(conocidos.length
    ? `⚡ ¡Ataque de oportunidad provocado! ${conocidos.join(", ")} puede(n) reaccionar.`
    : "⚡ ¡Ataque de oportunidad provocado! Una amenaza fuera de tu vista puede reaccionar.", 4500);

  await Promise.all([
    updateDoc(doc(db, "mesas", S.codigo), { opportunityAlerts: proximas }),
    ...enriquecidas.map((a) => publicarTirada(S.codigo, {
      autor: a.attackerName,
      autorId: a.attackerId,
      autorRol: a.attackerRole,
      targetId: a.targetId,
      targetRol: a.targetRole,
      targetName: a.targetName,
      texto: `Ataque de oportunidad vs ${a.targetName}`,
      detalle: `${a.targetName} salió del alcance de ${a.attackerName} (5 ft)${a.reactionUsedAtTrigger ? " · Reacción ya gastada" : ""}`,
      total: "⚡",
      crit: "oportunidad"
    }))
  ]);
}
async function quitarAlertaOportunidad(alertId) {
  if (!S.codigo || !S.mesa) return;
  const proximas = (S.mesa.opportunityAlerts || []).filter((a) => a.id !== alertId);
  S.mesa.opportunityAlerts = proximas;
  pintarOportunidad();
  await updateDoc(doc(db, "mesas", S.codigo), { opportunityAlerts: proximas });
}
async function lanzarReaccionOportunidad(alertId) {
  if (!S.codigo || !S.mesa || ocupado) return;
  const alerta = (S.mesa.opportunityAlerts || []).find((a) => a.id === alertId);
  if (!alerta) return;
  if (S.yo?.rol !== "dm" && (alerta.attackerRole !== "jugador" || alerta.attackerId !== S.yo?.id)) return;
  const atacante = participantePorId(alerta.attackerId);
  if (atacante?.reactionUsed) {
    aviso(`${alerta.attackerName} ya gastó su reacción en esta ronda.`);
    return;
  }
  const esCriatura = alerta.attackerRole === "criatura";
  if (esCriatura) {
    const m = S.monstruos.find((x) => x.id === alerta.attackerId);
    if (m) m.reactionUsed = true;
  } else if (S.yo?.id === alerta.attackerId) {
    S.yo.reactionUsed = true;
    const jDoc = S.jugadores.find((x) => x.id === S.yo.id);
    if (jDoc) jDoc.reactionUsed = true;
  }
  await Promise.all([
    esCriatura
      ? updateDoc(doc(db, "mesas", S.codigo, "monstruos", alerta.attackerId), { reactionUsed: true }).catch(ignoraFaltante)
      : updateDoc(refJug(alerta.attackerId), { reactionUsed: true }).catch(ignoraFaltante),
    quitarAlertaOportunidad(alertId)
  ]);
  await tirar({
    d: 20,
    n: 1,
    mod: 0,
    modo: "normal",
    texto: `Ataque de oportunidad vs ${alerta.targetName} (Reacción)`,
    autor: alerta.attackerName,
    extra: {
      autorId: alerta.attackerId,
      autorRol: alerta.attackerRole,
      targetId: alerta.targetId,
      targetRol: alerta.targetRole || (esCriatura ? "jugador" : "criatura"),
      targetName: alerta.targetName
    }
  });
}
["#alertaOportunidad", "#alertaOportunidadMapa"].forEach((sel) => {
  const zona = $(sel);
  if (!zona) return;
  zona.addEventListener("click", (e) => {
    const bLanzar = e.target.closest("[data-oa-lanzar]");
    const bCerrar = e.target.closest("[data-oa-cerrar]");
    if (bLanzar) lanzarReaccionOportunidad(bLanzar.dataset.oaLanzar).catch(errorRed);
    else if (bCerrar) quitarAlertaOportunidad(bCerrar.dataset.oaCerrar).catch(errorRed);
  });
});

let syncCombateEnCurso = false;
async function sincronizarOrdenCombate() {
  if (S.yo?.rol !== "dm" || !S.codigo || !S.mesa) return;
  if (!S.listo.mesa || !S.listo.jugadores || !S.listo.monstruos) return;
  const tieneCombate = S.mesa.combatActive || S.mesa.activeTurnId != null || S.mesa.turnOrder.length > 0;
  if (!tieneCombate || syncCombateEnCurso) return;

  const nuevoOrden = construirTurnOrder();
  let nuevoActivo = S.mesa.activeTurnId;
  let nuevoCombatActive = S.mesa.combatActive;

  if (!nuevoOrden.length) {
    nuevoActivo = null;
    nuevoCombatActive = false;
  } else if (!nuevoActivo || !nuevoOrden.includes(nuevoActivo)) {
    const viejoOrden = S.mesa.turnOrder;
    const viejoIdx = viejoOrden.indexOf(nuevoActivo);
    let reemplazo = null;
    if (viejoIdx >= 0) {
      for (let k = 1; k <= viejoOrden.length; k++) {
        const cand = viejoOrden[(viejoIdx + k) % viejoOrden.length];
        if (nuevoOrden.includes(cand)) { reemplazo = cand; break; }
      }
    }
    nuevoActivo = reemplazo ?? nuevoOrden[0];
  }

  const cambioOrden = nuevoOrden.length !== S.mesa.turnOrder.length || nuevoOrden.some((id, i) => id !== S.mesa.turnOrder[i]);
  const cambioActivo = nuevoActivo !== S.mesa.activeTurnId;
  const cambioEstado = nuevoCombatActive !== S.mesa.combatActive;
  if (!cambioOrden && !cambioActivo && !cambioEstado) return;

  syncCombateEnCurso = true;
  try {
    if (cambioActivo && nuevoActivo && nuevoCombatActive) {
      await restaurarTurnoParticipante(nuevoActivo);
    }
    await updateDoc(doc(db, "mesas", S.codigo), {
      combatActive: nuevoCombatActive,
      turnOrder: nuevoOrden,
      activeTurnId: nuevoActivo
    });
  } catch (err) {
    errorRed(err);
  } finally {
    syncCombateEnCurso = false;
  }
}

let combateOcupado = false;
const ignoraFaltante = (err) => { if (err?.code !== "not-found") throw err; };
function payloadMovimiento(entidad, soloSiFalta) {
  const speedFt = velocidadDe(entidad);
  return {
    speedFt,
    vel: speedFt,
    movementRemainingFt: soloSiFalta && typeof entidad.movementRemainingFt === "number"
      ? rango(ent(entidad.movementRemainingFt, speedFt), 0, speedFt)
      : speedFt,
    diagonalStepsUsed: soloSiFalta && typeof entidad.diagonalStepsUsed === "number"
      ? Math.max(0, ent(entidad.diagonalStepsUsed, 0))
      : 0,
    reactionUsed: soloSiFalta && typeof entidad.reactionUsed === "boolean"
      ? entidad.reactionUsed
      : false
  };
}
async function reiniciarMovimientos(soloSiFalta = false) {
  const necesitaReset = (e) => !soloSiFalta
    || typeof e.movementRemainingFt !== "number"
    || typeof e.diagonalStepsUsed !== "number"
    || typeof e.speedFt !== "number"
    || typeof e.reactionUsed !== "boolean";
  const jugs = S.jugadores.filter((j) => j.rol !== "dm" && necesitaReset(j));
  const mons = S.monstruos.filter(necesitaReset);
  await Promise.all([
    ...jugs.map((j) => updateDoc(refJug(j.id), payloadMovimiento(j, soloSiFalta)).catch(ignoraFaltante)),
    ...mons.map((m) => updateDoc(doc(db, "mesas", S.codigo, "monstruos", m.id), payloadMovimiento(m, soloSiFalta)).catch(ignoraFaltante))
  ]);
}
async function restaurarTurnoParticipante(id) {
  const j = S.jugadores.find((x) => x.id === id && x.rol !== "dm");
  if (j) return updateDoc(refJug(j.id), payloadMovimiento(j, false)).catch(ignoraFaltante);
  const m = S.monstruos.find((x) => x.id === id);
  if (m) return updateDoc(doc(db, "mesas", S.codigo, "monstruos", m.id), payloadMovimiento(m, false)).catch(ignoraFaltante);
}

$("#bCombateToggle").onclick = async () => {
  if (S.yo?.rol !== "dm" || !S.codigo || combateOcupado) return;
  combateOcupado = true;
  try {
    if (S.mesa?.combatActive) {
      await updateDoc(doc(db, "mesas", S.codigo), { combatActive: false });
      aviso("Combate en pausa.");
      return;
    }
    const orden = construirTurnOrder();
    if (!orden.length) return aviso("Agrega al menos un jugador o enemigo visible antes de iniciar el combate.");
    const esInicioNuevo = !S.mesa?.activeTurnId || !orden.includes(S.mesa.activeTurnId);
    const activeTurnId = esInicioNuevo ? orden[0] : S.mesa.activeTurnId;
    await reiniciarMovimientos(!esInicioNuevo);
    const extra = esInicioNuevo ? { opportunityAlerts: [] } : {};
    await updateDoc(doc(db, "mesas", S.codigo), { combatActive: true, turnOrder: orden, activeTurnId, ...extra });
    aviso(esInicioNuevo ? `Combate iniciado. Turno de ${nombreTurnoVisible(activeTurnId)}.` : "Combate reanudado.");
  } catch (err) {
    errorRed(err);
  } finally {
    combateOcupado = false;
  }
};

async function avanzarTurnoCombate({ actorNombre = null, registrarHistorial = false } = {}) {
  if (!S.codigo || combateOcupado) return;
  const orden = construirTurnOrder();
  if (!orden.length) return aviso("No hay participantes en el orden de turnos.");
  combateOcupado = true;
  pintarCombate();
  try {
    const idx = orden.indexOf(S.mesa?.activeTurnId);
    const nextId = orden[idx >= 0 ? (idx + 1) % orden.length : 0];
    await restaurarTurnoParticipante(nextId);
    await updateDoc(doc(db, "mesas", S.codigo), { turnOrder: orden, activeTurnId: nextId });
    const nextObj = participantePorId(nextId);
    const nombreSig = nombreTurnoVisible(nextId);
    if (registrarHistorial && actorNombre) {
      await publicarTirada(S.codigo, {
        autor: actorNombre,
        autorId: S.yo?.id || null,
        autorRol: "jugador",
        nextId,
        nextRol: nextObj?.rol === "criatura" ? "criatura" : "jugador",
        texto: "terminó su turno",
        detalle: `Siguiente turno: ${nextObj?.rol === "criatura" ? "siguiente participante" : nombreSig}`,
        total: "⏭️",
        crit: "evento"
      });
      aviso(`Has terminado tu turno. Turno de ${nombreSig}.`);
    } else {
      aviso(`Turno de ${nombreSig}.`);
    }
  } catch (err) {
    errorRed(err);
  } finally {
    combateOcupado = false;
    pintarCombate();
  }
}

$("#bSigTurno").onclick = () => {
  if (S.yo?.rol !== "dm") return;
  avanzarTurnoCombate();
};
["#bTerminarTurno", "#bTerminarTurnoMapa"].forEach((sel) => {
  const b = $(sel);
  if (b) {
    b.onclick = () => {
      if (!S.yo || S.yo.rol === "dm" || !S.mesa?.combatActive || S.mesa.activeTurnId !== S.yo.id) return;
      avanzarTurnoCombate({ actorNombre: S.yo.nombre || "Aventurero", registrarHistorial: true });
    };
  }
});

$("#bReiniciarRonda").onclick = async () => {
  if (S.yo?.rol !== "dm" || !S.codigo || combateOcupado) return;
  const orden = construirTurnOrder();
  if (!orden.length) return aviso("No hay participantes para reiniciar la ronda.");
  combateOcupado = true;
  try {
    const firstId = orden[0] ?? null;
    await reiniciarMovimientos(false);
    await updateDoc(doc(db, "mesas", S.codigo), { turnOrder: orden, activeTurnId: firstId, opportunityAlerts: [] });
    aviso(firstId ? `Ronda reiniciada. Turno de ${nombreTurnoVisible(firstId)}.` : "Ronda reiniciada.");
  } catch (err) {
    errorRed(err);
  } finally {
    combateOcupado = false;
  }
};

function pintarJugadores(snap) {
  S.jugadores = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  S.listo.jugadores = true;
  const yoDoc = S.jugadores.find((j) => j.id === S.yo?.id);
  if (yoDoc && S.yo.rol !== "dm") {
    let refrescar = false;
    if ((yoDoc.inspiracion || 0) !== (S.yo.inspiracion || 0)) {
      S.yo.inspiracion = yoDoc.inspiracion || 0;
      persistirLocal();
      refrescar = true;
    }
    if (typeof yoDoc.speedFt === "number" || typeof yoDoc.vel === "number") {
      const sp = velocidadDe(yoDoc);
      if (sp !== S.yo.speedFt) { S.yo.speedFt = sp; S.yo.vel = sp; persistirLocal(); refrescar = true; }
    }
    if (typeof yoDoc.movementRemainingFt === "number") {
      const m = rango(ent(yoDoc.movementRemainingFt, velocidadDe(S.yo)), 0, velocidadDe(S.yo));
      if (m !== S.yo.movementRemainingFt) { S.yo.movementRemainingFt = m; refrescar = true; }
    }
    if (typeof yoDoc.diagonalStepsUsed === "number") {
      const d = Math.max(0, ent(yoDoc.diagonalStepsUsed, 0));
      if (d !== S.yo.diagonalStepsUsed) { S.yo.diagonalStepsUsed = d; refrescar = true; }
    }
    if (typeof yoDoc.reactionUsed === "boolean" && yoDoc.reactionUsed !== Boolean(S.yo.reactionUsed)) {
      S.yo.reactionUsed = yoDoc.reactionUsed;
      refrescar = true;
    }
    if (typeof yoDoc.raza === "string" && yoDoc.raza !== S.yo.raza) {
      S.yo.raza = yoDoc.raza;
      persistirLocal();
      refrescar = true;
    }
    if (yoDoc.visionRangeFt !== undefined) {
      const vr = parseVisionRange(yoDoc.visionRangeFt);
      if (vr !== S.yo.visionRangeFt) { S.yo.visionRangeFt = vr; persistirLocal(); refrescar = true; }
    }
    if (yoDoc.visionMode !== undefined) {
      const vm = parseVisionMode(yoDoc.visionMode, S.yo.visionRangeFt);
      if (vm !== S.yo.visionMode) { S.yo.visionMode = vm; persistirLocal(); refrescar = true; }
    }
    if (refrescar) pintarHoja();
  }
  pintarCombate();
  pintarMesa();
  pintarListaEnemigos();
  renderHistorial();
  if (!S.arrastre) pintarFichas();
  sincronizarOrdenCombate();
}

// Mesa: jugadores y criaturas "Mostradas" en un solo orden de turnos. El jugador no ve HP, CA ni notas del DM.
function pintarMesa() {
  const dm = S.yo?.rol === "dm";
  const ordenIds = S.mesa?.turnOrder ?? [];
  const indiceEnOrden = (id) => { const i = ordenIds.indexOf(id); return i < 0 ? 1e9 : i; };
  const compararConOrden = (a, b) => {
    if (a.rol === "dm" || b.rol === "dm") return (b.rol === "dm" ? 1 : 0) - (a.rol === "dm" ? 1 : 0);
    if (ordenIds.length) {
      const ia = indiceEnOrden(a.id), ib = indiceEnOrden(b.id);
      if (ia !== ib) return ia - ib;
    }
    return compararParticipantes(a, b);
  };
  const cria = S.monstruos.filter((m) => dm || esCriaturaVisibleParaJugador(m, S.yo)).map((m) => ({ ...m, rol: "criatura" }));
  const arr = [...S.jugadores, ...cria].sort(compararConOrden);
  const turnos = arr.filter((j) => j.rol !== "dm" && (j.iniciativa != null || ordenIds.includes(j.id)));
  const pos = turnos.findIndex((j) => j.id === S.yo?.id);
  const baseTurno = pos < 0 ? "" : `Turno ${pos + 1} de ${turnos.length}`;
  if (S.mesa?.combatActive && S.mesa.activeTurnId) {
    const sufijo = S.mesa.activeTurnId === S.yo?.id ? "¡Es tu turno!" : `Turno de ${nombreTurnoVisible(S.mesa.activeTurnId)}`;
    $("#hTurno").textContent = baseTurno ? `${baseTurno} · ${sufijo}` : sufijo;
  } else {
    $("#hTurno").textContent = baseTurno;
  }
  $("#notaMesa").hidden = dm || !cria.length;
  const critico = (j) => (j.d20 === 20 ? `<small class="critico">★ 20 natural: actúa primero</small>` : "");
  const activa = Boolean(S.mesa?.combatActive);
  const badgeTurno = (j) => {
    if (j.rol === "dm" || j.id !== S.mesa?.activeTurnId) return "";
    return `<span class="badge-turno${activa ? "" : " pausa"}">${activa ? "Turno actual" : "En espera"}</span>`;
  };
  $("#jugadores").innerHTML = arr.length ? arr.map((j) => {
    const mio = j.id === S.yo?.id ? " mio" : "";
    const esTurno = j.rol !== "dm" && j.id === S.mesa?.activeTurnId;
    const clsTurno = esTurno ? (activa ? " turno-actual" : " turno-actual pausa") : "";
    if (j.rol === "dm") return `<li class="jug${mio}"><span class="ini">DM</span><div class="datos"><strong>${esc(j.nombre)}</strong><small>Director de juego</small></div></li>`;
    if (j.rol === "criatura") {
      const vel = velocidadDe(j), mov = rango(ent(j.movementRemainingFt, vel), 0, vel);
      const diag = Math.max(0, ent(j.diagonalStepsUsed, 0));
      const diagTxt = diag > 0 ? ` · ${diag} diag.` : "";
      const visDM = dm ? resumenVisibilidadCriaturaDM(j) : null;
      const badgeVis = visDM ? `<div class="badge-vis-fila"><span class="badge-vis ${visDM.badgeCls}">${esc(visDM.badgeTxt)}</span></div>` : "";
      return `<li class="jug cria${j.visible ? "" : " oculto"}${clsTurno}"><span class="ini">${j.iniciativa ?? "–"}</span><div class="datos"><strong>${esc(j.nombre)}${badgeTurno(j)}</strong><small>Criatura${dm && j.raza ? ` (${esc(j.raza)})` : ""}${dm && !j.visible ? ". Oculta a los jugadores" : ""}${dm ? ` · Mov: ${mov}/${vel} ft${diagTxt}` : (esTurno || S.mesa?.combatActive ? ` · Mov: ${mov}/${vel} ft` : "")}</small>${badgeVis}${critico(j)}</div>${dm ? `<span class="pv"><label class="mesa-vel">Vel. <input class="vel-in" type="number" min="5" step="5" value="${vel}" placeholder="30" data-def="30" data-mvel="${esc(j.id)}" inputmode="numeric" aria-label="Velocidad de ${esc(j.nombre)} en pies"> ft</label><button class="btn mini" data-cini="${esc(j.id)}">${j.iniciativa == null ? "Tirar d20" : "Volver a tirar"}</button></span>` : ""}</li>`;
    }
    const vidaMax = Math.max(1, ent(j.vidaMax, 10));
    const vida = rango(ent(j.vida, vidaMax), 0, vidaMax);
    const pct = rango((vida / vidaMax) * 100, 0, 100);
    const e = pct <= 30 ? "bajo" : pct <= 60 ? "medio" : "alto";
    const vel = velocidadDe(j), mov = rango(ent(j.movementRemainingFt, vel), 0, vel);
    const diag = Math.max(0, ent(j.diagonalStepsUsed, 0));
    const diagTxt = diag > 0 ? ` (${diag} diag.)` : "";
    const sentidosTxt = sentidosDe(j).texto;
    return `<li class="jug${mio}${clsTurno}"><span class="ini">${j.iniciativa ?? "–"}</span><div class="datos"><strong>${esc(j.nombre)}${badgeTurno(j)}</strong>
      <small>${esc([j.raza, j.clase].filter(Boolean).join(" · "))}</small>${critico(j)}${dm ? `<small>CA ${esc(j.ca ?? "–")} · Percepción pasiva ${pasivaDe(j)} · ${esc(sentidosTxt)} · Vel. ${vel} ft · Mov: ${mov}/${vel} ft${diagTxt}</small>` : (mio || S.mesa?.combatActive ? `<small>Mov: ${mov}/${vel} ft${diagTxt}${mio ? ` · ${esc(sentidosTxt)}` : ""}</small>` : "")}${j.capacidades ? `<small>${esc(j.capacidades)}</small>` : ""}${j.nota ? `<small class="nota-j">${esc(j.nota)}</small>` : ""}<div class="barra-vida" data-e="${e}"><i style="width:${pct}%"></i></div></div>
      <span class="pv">${vida}/${vidaMax}${j.temp ? ` +${esc(j.temp)}` : ""}<small>Inspiración ${j.inspiracion || 0}</small>${dm ? `<button class="btn mini" data-ins="${esc(j.id)}">+1 Inspiración</button>` : ""}</span></li>`;
  }).join("") : `<li class="vacio">Nadie ha entrado todavía.</li>`;
}

function encontrarCriaturaTirada(t) {
  if (t.autorRol === "jugador" || t.autorRol === "dm") return null;
  if (t.autorId) return S.monstruos.find((m) => m.id === t.autorId) || { id: t.autorId, nombre: t.autor, visible: false };
  const esJugadorConNombre = S.jugadores.some((j) => j.nombre === t.autor);
  if (esJugadorConNombre) return null;
  return S.monstruos.find((m) => m.nombre === t.autor) || null;
}

function formatearTiradaParaVista(t, dm) {
  if (dm) {
    const det = t.nextId ? `Siguiente turno: ${nombreTurnoVisible(t.nextId)}` : t.detalle;
    return { autor: t.autor, texto: t.texto, detalle: det };
  }

  let autor = t.autor;
  let texto = t.texto;
  let detalle = t.detalle;

  // Resuelve dinámicamente el siguiente turno sin revelar nombres de criaturas no visibles para este jugador.
  if (t.nextId) {
    const pSig = participantePorId(t.nextId);
    const sigEsCria = t.nextRol === "criatura" || pSig?.rol === "criatura";
    if (sigEsCria) {
      const mSig = S.monstruos.find((x) => x.id === t.nextId);
      const visibleSig = mSig && esCriaturaVisibleParaJugador(mSig, S.yo);
      detalle = `Siguiente turno: ${visibleSig ? mSig.nombre : "Criatura oculta"}`;
    } else {
      detalle = `Siguiente turno: ${nombreTurnoVisible(t.nextId)}`;
    }
  }

  // En OA provocado donde un jugador ataca/reacciona vs criatura, blinda si el jugador observador no ve a esa criatura.
  if (t.targetId && (t.targetRol === "criatura" || S.monstruos.some((m) => m.id === t.targetId))) {
    const mTarget = S.monstruos.find((m) => m.id === t.targetId);
    if (!mTarget || !esCriaturaVisibleParaJugador(mTarget, S.yo)) {
      const nombreOculto = t.targetName || mTarget?.nombre;
      if (nombreOculto) {
        texto = String(texto || "").replaceAll(nombreOculto, "Criatura oculta");
        detalle = String(detalle || "").replaceAll(nombreOculto, "Criatura oculta");
      }
    }
  }

  const criaAutora = encontrarCriaturaTirada(t);
  if (criaAutora && !esCriaturaVisibleParaJugador(criaAutora, S.yo)) {
    const apuntaAMi = Boolean(S.yo?.id && t.targetId && t.targetId === S.yo.id);
    if (!apuntaAMi || criaAutora.visible === false) return null;
    autor = "Amenaza oculta";
    texto = `Ataque de oportunidad contra ${S.yo.nombre}`;
    detalle = "Movimiento dentro del alcance de una amenaza fuera de tu vista";
  }
  return { autor, texto, detalle };
}

function renderHistorial() {
  const dm = S.yo?.rol === "dm";
  const nuevas = S.nuevasTiradas || new Set();
  const filas = (S.tiradas || []).map((t) => {
    const fmt = formatearTiradaParaVista(t, dm);
    if (!fmt) return "";
    return `<li class="tir ${t.crit || ""}${nuevas.has(t.id) ? " nueva" : ""}">
      <div><strong>${esc(fmt.autor)}</strong> ${esc(fmt.texto)}</div><b class="tot">${esc(t.total)}</b>
      <div class="det">${esc(fmt.detalle)}</div></li>`;
  }).filter(Boolean);
  $("#historial").innerHTML = filas.length ? filas.join("") : `<li class="vacio">Aún no hay tiradas. Lanza un dado para empezar.</li>`;
}

function pintarHistorial(snap) {
  S.nuevasTiradas = new Set(S.cargado ? snap.docChanges().filter((c) => c.type === "added").map((c) => c.doc.id) : []);
  S.cargado = true;
  S.tiradas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderHistorial();
}

/* ---------- Escena (mapa) y enemigos ---------- */
const COLS = 16;
const svgMapa = (defs, cuerpo) => "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="550" viewBox="0 0 800 550"><defs>${defs}<radialGradient id="l"><stop offset="0" stop-color="#ffb04a" stop-opacity=".55"/><stop offset="1" stop-color="#ffb04a" stop-opacity="0"/></radialGradient></defs>${cuerpo}</svg>`);
const luz = (pts, r = 90) => pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#l)"/>`).join("");

const MAPA_CALABOZO = svgMapa(
  '<pattern id="p" width="25" height="25" patternUnits="userSpaceOnUse"><rect width="25" height="25" fill="#2b2838"/><path d="M0 0H25V25" fill="none" stroke="#1c1a26" stroke-width="1.5"/><circle cx="8" cy="9" r="1.5" fill="#3d394d"/></pattern>' +
  '<g id="s"><rect x="50" y="50" width="250" height="200"/><rect x="500" y="50" width="250" height="200"/><rect x="275" y="300" width="250" height="200"/><rect x="150" y="250" width="50" height="100"/><rect x="150" y="300" width="125" height="50"/><rect x="600" y="250" width="50" height="100"/><rect x="525" y="300" width="125" height="50"/><rect x="300" y="125" width="200" height="50"/></g>',
  '<rect width="800" height="550" fill="#0b0a12"/><use href="#s" fill="#07060c" stroke="#07060c" stroke-width="16"/><use href="#s" fill="url(#p)"/>' +
  '<rect x="80" y="80" width="50" height="32" fill="#7a5230" stroke="#e0bf74" stroke-width="2"/><path d="M80 94H130" stroke="#e0bf74" stroke-width="2"/>' +
  '<rect x="560" y="100" width="130" height="60" rx="8" fill="#4a4658" stroke="#9a96aa" stroke-width="3"/>' +
  '<g fill="#5a566a" stroke="#1c1a26" stroke-width="3"><circle cx="325" cy="350" r="16"/><circle cx="475" cy="350" r="16"/><circle cx="325" cy="450" r="16"/><circle cx="475" cy="450" r="16"/></g>' +
  '<ellipse cx="400" cy="400" rx="50" ry="30" fill="#0e2a3a" stroke="#1d5a78" stroke-width="3"/>' +
  '<g fill="#8a5a2b" stroke="#3a2412"><rect x="294" y="127" width="8" height="46"/><rect x="498" y="127" width="8" height="46"/><rect x="152" y="246" width="46" height="8"/><rect x="602" y="246" width="46" height="8"/></g>' +
  luz([[62, 62], [288, 238], [512, 62], [738, 238], [287, 488], [513, 488]]));

const rioD = "M-10 120C150 160 250 60 420 140S700 240 810 170", caminoD = "M-10 400C200 340 330 470 520 380S720 300 810 330";
const arbol = ([x, y]) => `<circle cx="${x + 7}" cy="${y + 9}" r="40" fill="#07140b" opacity=".5"/><circle cx="${x}" cy="${y}" r="40" fill="url(#a)"/><circle cx="${x - 8}" cy="${y - 8}" r="20" fill="#5bbd74" opacity=".35"/>`;
const MAPA_BOSQUE = svgMapa(
  '<pattern id="h" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#1d3b24"/><path d="M3 12l1-5M10 6l1-4M13 14l1-4" stroke="#2c5a34" stroke-width="1.2"/></pattern><radialGradient id="a"><stop offset="0" stop-color="#4aa862"/><stop offset="1" stop-color="#15461f"/></radialGradient>',
  `<rect width="800" height="550" fill="url(#h)"/><path d="${rioD}" fill="none" stroke="#173f55" stroke-width="64"/><path d="${rioD}" fill="none" stroke="#2a7396" stroke-width="50"/>` +
  `<path d="${caminoD}" fill="none" stroke="#5a4630" stroke-width="64"/><path d="${caminoD}" fill="none" stroke="#8a6d46" stroke-width="50"/><path d="${caminoD}" fill="none" stroke="#a3875c" stroke-width="3" stroke-dasharray="2 14"/>` +
  '<g fill="#6b6b75" stroke="#2a2a32" stroke-width="2"><ellipse cx="250" cy="170" rx="16" ry="11"/><ellipse cx="520" cy="270" rx="12" ry="9"/><ellipse cx="90" cy="440" rx="14" ry="10"/></g>' +
  [[70, 300], [150, 480], [60, 60], [230, 250], [290, 510], [400, 290], [470, 515], [560, 490], [660, 460], [740, 60], [620, 30], [160, 30], [750, 510], [560, 270], [700, 280]].map(arbol).join("") +
  '<circle cx="610" cy="470" r="16" fill="#3a2614"/><circle cx="610" cy="470" r="9" fill="#ff9a3a"/>' + luz([[610, 470]], 110));

const mesaRedonda = ([x, y]) => `<circle cx="${x}" cy="${y}" r="38" fill="#7a5230" stroke="#2a1a0e" stroke-width="3"/>` +
  [[-54, 0], [54, 0], [0, -54], [0, 54]].map(([a, b]) => `<circle cx="${x + a}" cy="${y + b}" r="12" fill="#5a3b22" stroke="#2a1a0e" stroke-width="2"/>`).join("");
const MAPA_TABERNA = svgMapa(
  '<pattern id="t" width="50" height="25" patternUnits="userSpaceOnUse"><rect width="50" height="25" fill="#5a3b22" stroke="#3a2414" stroke-width="2"/></pattern>',
  '<rect width="800" height="550" fill="#1a110a"/><rect x="50" y="50" width="700" height="450" fill="url(#t)" stroke="#2a1a0e" stroke-width="16"/>' +
  '<rect x="300" y="200" width="200" height="150" rx="6" fill="#6a2a2a" stroke="#e0bf74" stroke-width="3" opacity=".9"/>' +
  '<g fill="#7a5230" stroke="#2a1a0e" stroke-width="3"><rect x="100" y="60" width="350" height="50"/><rect x="100" y="110" width="50" height="150"/></g>' +
  '<g fill="#6b4a2a" stroke="#2a1a0e" stroke-width="3"><circle cx="500" cy="85" r="22"/><circle cx="550" cy="85" r="22"/><circle cx="600" cy="85" r="22"/></g>' +
  '<rect x="650" y="55" width="90" height="60" fill="#3a3a44" stroke="#111" stroke-width="3"/><rect x="665" y="75" width="60" height="35" fill="#ff8a2a"/>' +
  '<rect x="700" y="390" width="50" height="110" fill="#6b4a2a" stroke="#2a1a0e" stroke-width="2"/><path d="M700 415H750M700 440H750M700 465H750" stroke="#2a1a0e" stroke-width="3"/>' +
  [[190, 330], [190, 430], [620, 300], [620, 420], [400, 440]].map(mesaRedonda).join("") +
  '<rect x="360" y="492" width="80" height="16" fill="#8a5a2b" stroke="#2a1a0e" stroke-width="2"/>' +
  luz([[695, 110]], 150) + luz([[190, 330], [620, 300], [400, 200]], 110));

const PRESETS = [
  { nombre: "Calabozo", url: MAPA_CALABOZO },
  { nombre: "Bosque", url: MAPA_BOSQUE },
  { nombre: "Taberna", url: MAPA_TABERNA }
];
const urlSegura = (u) => /^https:\/\/\S+$/i.test(u) || /^data:image\/(svg\+xml|png|jpe?g|webp|gif)[,;]/i.test(u);
$("#presets").innerHTML = PRESETS.map((p, i) => `<button class="btn sec mini" data-i="${i}">${esc(p.nombre)}</button>`).join("");

async function publicarEscena(url, titulo) {
  if (S.yo?.rol !== "dm") return;
  try {
    await setDoc(doc(db, "mesas", S.codigo), { escena: url ? { url, titulo, por: S.yo.nombre } : null }, { merge: true });
    aviso(url ? "Mapa mostrado en la mesa." : "Mapa quitado de la mesa.");
  } catch (err) { errorRed(err); }
}
$("#presets").addEventListener("click", (e) => {
  const b = e.target.closest("[data-i]");
  if (b) publicarEscena(PRESETS[b.dataset.i].url, PRESETS[b.dataset.i].nombre);
});
$("#bMapa").onclick = () => {
  const u = $("#mUrl").value.trim();
  if (!/^https:\/\/\S+$/i.test(u)) return aviso("Pega un enlace que empiece con https:// y lleve directo a una imagen.");
  publicarEscena(u, $("#mTitulo").value.trim());
};
$("#bSinMapa").onclick = () => publicarEscena(null, "");
$("#mapa").onload = () => {
  const m = $("#mapa");
  S.filas = m.naturalWidth ? Math.max(1, Math.round(COLS * m.naturalHeight / m.naturalWidth)) : 11;
  $("#fichas").style.setProperty("--fh", 100 / S.filas + "%");
  pintarFichas();
};
$("#mapa").onerror = () => {
  $("#tablero").hidden = true; $("#escVacio").hidden = false;
  $("#escVacio").textContent = "No se pudo cargar la imagen. Revisa que el enlace sea directo a una imagen y que el sitio permita mostrarla.";
};

$("#dmLuz").onchange = async (e) => {
  if (S.yo?.rol !== "dm" || !S.codigo) return;
  const sceneLight = LIGHT_MODES.includes(e.target.value) ? e.target.value : "bright";
  try {
    await updateDoc(doc(db, "mesas", S.codigo), { sceneLight });
    aviso(`Iluminación actualizada: ${LIGHT_LABELS[sceneLight]}.`);
  } catch (err) { errorRed(err); }
};
$("#dmSinRestriccion").onchange = async (e) => {
  if (S.yo?.rol !== "dm" || !S.codigo) return;
  const unrestrictedVision = Boolean(e.target.checked);
  try {
    await updateDoc(doc(db, "mesas", S.codigo), { unrestrictedVision });
    aviso(unrestrictedVision ? "Visión sin restricción activada." : "Restricción de visión por luz y sentidos activada.");
  } catch (err) { errorRed(err); }
};
enlazarSelectorSentidos($("#fMon"));

function pintarMesaDoc(snap) {
  if (!snap.exists()) return;
  S.mesa = normalizarMesa(snap.data());
  S.listo.mesa = true;
  pintarEscena(snap);
  if (S.arrastre && arr && !puedeMoverFicha(arr.id)) {
    arr = null;
    S.arrastre = false;
  }
  pintarCombate();
  pintarMesa();
  pintarListaEnemigos();
  renderHistorial();
  if (!S.arrastre) pintarFichas();
  sincronizarOrdenCombate();
}

function pintarEscena(snap) {
  const e = snap.data()?.escena, ok = !!(e && urlSegura(e.url));
  const clave = ok ? e.url + "|" + (e.titulo || "") : "";
  if (clave === S.escenaUrl) return;
  S.escenaUrl = clave;
  const img = $("#mapa");
  $("#escTitulo").textContent = ok && e.titulo ? e.titulo : "Escena";
  $("#escVacio").textContent = "Todavía no hay mapa en la escena.";
  $("#escVacio").hidden = ok; $("#tablero").hidden = !ok;
  if (ok) img.src = e.url; else img.removeAttribute("src");
}

const opcionesAlcance = (sel) => VISION_RANGES.map((r) => `<option value="${r}"${r === sel ? " selected" : ""}>${r} ft</option>`).join("");
const opcionesModoVision = (sel) => Object.entries(VISION_MODES).map(([k, v]) => `<option value="${k}"${k === sel ? " selected" : ""}>${esc(v)}</option>`).join("");

function pintarListaEnemigos() {
  const dm = S.yo?.rol === "dm";
  if (!dm) return; // el jugador ve las criaturas solo en la Mesa, sin HP, CA ni notas
  const lista = S.monstruos;
  $("#enemigos").innerHTML = lista.length ? lista.map((m) => {
    const pct = rango((m.hp / m.hpMax) * 100, 0, 100);
    const barra = `<div class="barra-vida" data-e="${pct <= 30 ? "bajo" : pct <= 60 ? "medio" : "alto"}"><i style="width:${pct}%"></i></div>`;
    const vel = velocidadDe(m);
    const mov = rango(ent(m.movementRemainingFt, vel), 0, vel);
    const diag = Math.max(0, ent(m.diagonalStepsUsed, 0));
    const diagTxt = diag > 0 ? ` (${diag} diag.)` : "";
    const vr = parseVisionRange(m.visionRangeFt);
    const vm = parseVisionMode(m.visionMode, vr);
    const vis = resumenVisibilidadCriaturaDM(m);
    return `<li class="mon${m.visible ? "" : " oculto"}" data-id="${esc(m.id)}"><strong>${esc(m.nombre)}</strong>
      <small>CA ${esc(m.ca)} · HP ${m.hp}/${m.hpMax} · Mov: ${mov}/${vel} ft${diagTxt}${m.nota ? " · " + esc(m.nota) : ""}</small>
      <div class="badge-vis-fila"><span class="badge-vis ${vis.badgeCls}">${esc(vis.badgeTxt)}</span><span class="badge-vis">${esc(vis.detectTxt)}</span></div>
      ${barra}
      <div class="ctrl">
        <button class="btn mini" data-acc="hp" data-d="-5">−5</button><button class="btn mini" data-acc="hp" data-d="-1">−1</button>
        <button class="btn mini" data-acc="hp" data-d="1">+1</button><button class="btn mini" data-acc="hp" data-d="5">+5</button>
        <button class="btn mini sec" data-acc="vis">${m.visible ? "Ocultar" : "Mostrar"}</button>
        <button class="btn mini dano" data-acc="del">Quitar</button></div>
      <div class="ctrl-vel">
        <span class="nota">Vel. (ft):</span>
        <button class="btn mini" type="button" data-acc="vel" data-d="-5" aria-label="Restar 5 pies de velocidad a ${esc(m.nombre)}">−5</button>
        <input class="vel-in" type="number" min="5" step="5" value="${vel}" placeholder="30" data-def="30" data-mvel="${esc(m.id)}" inputmode="numeric" aria-label="Velocidad de ${esc(m.nombre)} en pies">
        <button class="btn mini" type="button" data-acc="vel" data-d="5" aria-label="Sumar 5 pies de velocidad a ${esc(m.nombre)}">+5</button>
      </div>
      <div class="ctrl-sentidos">
        <input class="raza-in" type="text" maxlength="60" list="listaRazas" value="${esc(m.raza ?? "")}" placeholder="Raza / linaje" data-mraza="${esc(m.id)}" aria-label="Raza o linaje de ${esc(m.nombre)}">
        <select class="vis-in" data-mvr="${esc(m.id)}" aria-label="Alcance de sentidos de ${esc(m.nombre)}">${opcionesAlcance(vr)}</select>
        <select class="vis-in" data-mvm="${esc(m.id)}" aria-label="Modo de percepción de ${esc(m.nombre)}">${opcionesModoVision(vm)}</select>
      </div></li>`;
  }).join("") : `<li class="vacio">Aún no agregaste enemigos.</li>`;
}

function pintarEnemigos(snap) {
  S.monstruos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  S.listo.monstruos = true;
  if (!S.arrastre) pintarFichas();
  pintarCombate();
  pintarMesa();
  pintarListaEnemigos();
  renderHistorial();
  sincronizarOrdenCombate();
}

async function actualizarVelocidadMonstruo(id, rawVel) {
  if (S.yo?.rol !== "dm" || !S.codigo) return;
  const m = S.monstruos.find((x) => x.id === id);
  if (!m) return;
  const speedFt = parseVelocidad(rawVel);
  const movementRemainingFt = calcularSaldoTrasCambioVelocidad(m, speedFt, S.mesa?.combatActive);
  const diagonalStepsUsed = Math.max(0, ent(m.diagonalStepsUsed, 0));
  try {
    await updateDoc(doc(db, "mesas", S.codigo, "monstruos", m.id), {
      speedFt,
      vel: speedFt,
      movementRemainingFt,
      diagonalStepsUsed
    });
  } catch (err) { errorRed(err); }
}

const manejarCambioVelMon = (e) => {
  const inp = e.target.closest("[data-mvel]");
  if (inp && S.yo?.rol === "dm") {
    const speedFt = parseVelocidad(inp.value);
    inp.value = speedFt;
    actualizarVelocidadMonstruo(inp.dataset.mvel, speedFt);
    return;
  }
  const elSentido = e.target.closest("[data-mraza], [data-mvr], [data-mvm]");
  if (!elSentido || S.yo?.rol !== "dm" || !S.codigo) return;
  const id = elSentido.dataset.mraza || elSentido.dataset.mvr || elSentido.dataset.mvm;
  const m = S.monstruos.find((x) => x.id === id);
  if (!m) return;
  const li = elSentido.closest("li");
  const curRaza = li?.querySelector("[data-mraza]")?.value?.trim() ?? m.raza ?? "";
  const curVr = li?.querySelector("[data-mvr]")?.value ?? m.visionRangeFt ?? 0;
  const curVm = li?.querySelector("[data-mvm]")?.value ?? m.visionMode ?? "normal";
  const changed = elSentido.dataset.mraza ? "raza" : (elSentido.dataset.mvr ? "range" : "mode");
  const { rangeFt, mode } = emparejarSentidos({ changed, raza: curRaza, rangeFt: curVr, mode: curVm });
  updateDoc(doc(db, "mesas", S.codigo, "monstruos", m.id), {
    raza: curRaza,
    visionRangeFt: rangeFt,
    visionMode: mode
  }).catch(errorRed);
};
const manejarEnterVelMon = (e) => {
  if (e.key === "Enter" && e.target.closest("[data-mvel], [data-mraza]")) {
    e.preventDefault();
    e.target.blur();
  }
};
$("#enemigos").addEventListener("change", manejarCambioVelMon);
$("#enemigos").addEventListener("keydown", manejarEnterVelMon);
$("#jugadores").addEventListener("change", manejarCambioVelMon);
$("#jugadores").addEventListener("keydown", manejarEnterVelMon);

$("#enemigos").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-acc]"), li = b?.closest("li");
  const m = li && S.monstruos.find((x) => x.id === li.dataset.id);
  if (!m || S.yo?.rol !== "dm") return;
  const ref = doc(db, "mesas", S.codigo, "monstruos", m.id);
  try {
    if (b.dataset.acc === "hp") await updateDoc(ref, { hp: rango(m.hp + +b.dataset.d, 0, m.hpMax) });
    else if (b.dataset.acc === "vis") await updateDoc(ref, { visible: !m.visible });
    else if (b.dataset.acc === "vel") await actualizarVelocidadMonstruo(m.id, velocidadDe(m) + +b.dataset.d);
    else { await deleteDoc(ref); await deleteDoc(refFicha(m.id)); }
  } catch (err) { errorRed(err); }
});

$("#fMon").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (S.yo?.rol !== "dm") return;
  const f = new FormData(e.target), base = f.get("nombre").trim();
  const cant = rango(ent(f.get("cant"), 1), 1, 20), hp = Math.max(1, ent(f.get("hp"), 1)), t0 = Date.now();
  const speedFt = parseVelocidad(f.get("speedFt"));
  const raza = String(f.get("raza") ?? "").trim();
  const visionRangeFt = parseVisionRange(f.get("visionRangeFt"));
  const visionMode = parseVisionMode(f.get("visionMode"), visionRangeFt);
  // Nombres únicos en la mesa: si ya existe, la criatura se numera (Goblin 1, Goblin 2…).
  const usados = new Set([...S.jugadores.flatMap((j) => [j.nombre, j.jugador]), ...S.monstruos.map((m) => m.nombre)].map(plano));
  const libre = (n) => !usados.has(plano(n)), nombres = [];
  if (cant === 1 && libre(base)) nombres.push(base);
  for (let k = 1; nombres.length < cant; k++) if (libre(`${base} ${k}`)) nombres.push(`${base} ${k}`);
  try {
    const n0 = S.monstruos.length;
    await Promise.all(nombres.map(async (nom, i) => {
      const r = await addDoc(collection(db, "mesas", S.codigo, "monstruos"), {
        nombre: nom, hp, hpMax: hp, ca: Math.max(0, ent(f.get("ca"), 10)),
        speedFt, vel: speedFt, movementRemainingFt: speedFt, diagonalStepsUsed: 0, reactionUsed: false,
        raza, visionRangeFt, visionMode,
        nota: f.get("nota").trim(), visible: true, orden: t0 + i
      });
      const n = n0 + i;
      await setDoc(refFicha(r.id), { tipo: "enemigo", nombre: nom, x: n % COLS, y: Math.max(0, S.filas - 1 - Math.floor(n / COLS)) });
    }));
    e.target.reset(); aviso(cant > 1 ? `${cant} enemigos agregados.` : `${nombres[0]} agregado.`);
  } catch (err) { errorRed(err); }
});

/* ---------- Fichas (tokens) ---------- */
const iniciales = (n) => String(n).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const refFicha = (id) => doc(db, "mesas", S.codigo, "fichas", id);
async function crearFicha() {
  try {
    const s = await getDoc(refFicha(S.yo.id));
    if (s.exists()) await setDoc(refFicha(S.yo.id), { tipo: "jugador", nombre: S.yo.nombre }, { merge: true });
    else await setDoc(refFicha(S.yo.id), { tipo: "jugador", nombre: S.yo.nombre, x: azar(6), y: 0 });
  } catch (err) { errorJugador(err, "colocar tu ficha en el mapa"); }
}
const esEnemigo = (id) => S.fichas.find((x) => x.id === id)?.tipo === "enemigo" || S.monstruos.some((m) => m.id === id);
function puedeMoverFicha(id) {
  if (!S.yo) return false;
  const activa = Boolean(S.mesa?.combatActive);
  if (S.yo.rol === "dm") {
    if (!activa) return true;
    return esEnemigo(id) ? id === S.mesa.activeTurnId : true;
  }
  if (id !== S.yo.id) return false;
  return !activa || id === S.mesa.activeTurnId;
}
function pintarFichas() {
  const dm = S.yo?.rol === "dm";
  const combate = Boolean(S.mesa?.combatActive);
  const activoId = S.mesa?.activeTurnId;
  const activoObs = combate && dm ? S.monstruos.find((x) => x.id === activoId) : null;
  const posActivoObs = activoObs ? posicionFicha(activoObs.id) : null;
  const lista = S.fichas.filter((f) => f.tipo === "jugador" || S.monstruos.some((m) => m.id === f.id && (dm || esCriaturaVisibleParaJugador(m, S.yo))));
  $("#fichas").innerHTML = lista.map((f) => {
    const m = S.monstruos.find((x) => x.id === f.id);
    const mia = f.id === S.yo?.id;
    const mov = puedeMoverFicha(f.id);
    const esTurno = combate && f.id === activoId;
    const esEnem = f.tipo === "enemigo" || !!m;
    const bloqueada = combate && !mov && (mia || (dm && esEnem));
    let sinAlcanceDm = false;
    let visTxt = "";
    if (dm && esEnem && m) {
      const res = resumenVisibilidadCriaturaDM(m);
      visTxt = ` · ${res.badgeTxt}`;
      sinAlcanceDm = m.visible === false || res.badgeCls === "sin-alcance";
    } else if (dm && !esEnem && activoObs && !S.mesa?.unrestrictedVision) {
      const j = S.jugadores.find((x) => x.id === f.id);
      if (j && !puedeObservadorVerPorSentidos(activoObs, posActivoObs, posicionFicha(f.id), S.mesa)) {
        sinAlcanceDm = true;
        visTxt = ` · Fuera de vista de ${activoObs.nombre}`;
      }
    }
    const estadoTxt = (esTurno
      ? " (Turno actual)"
      : bloqueada
        ? (dm && esEnem ? " (Bloqueada: fuera de turno)" : " (Bloqueada: espera tu turno)")
        : "") + visTxt;
    return `<div class="ficha ${f.tipo}${mia ? " mia" : ""}${mov ? " mov" : ""}${bloqueada ? " bloqueada" : ""}${esTurno ? " turno-actual" : ""}${sinAlcanceDm ? " sin-alcance-dm" : ""}${dm && m && m.hp <= 0 ? " caido" : ""}" data-id="${esc(f.id)}" title="${esc(f.nombre + estadoTxt)}"
      style="left:${((rango(f.x, 0, COLS - 1) + .5) * 100) / COLS}%;top:${((rango(f.y, 0, S.filas - 1) + .5) * 100) / S.filas}%">${esc(iniciales(f.nombre))}</div>`;
  }).join("");
}
let arr = null;
$("#fichas").addEventListener("pointerdown", (e) => {
  const el = e.target.closest(".ficha");
  if (!el) return;
  const id = el.dataset.id;
  if (!puedeMoverFicha(id)) {
    if (S.mesa?.combatActive) {
      const msg = S.yo?.rol === "dm" && esEnemigo(id)
        ? `Enemigo fuera de turno. Turno actual: ${nombreTurnoVisible(S.mesa.activeTurnId)}.`
        : id === S.yo?.id
          ? `No es tu turno. Turno actual: ${nombreTurnoVisible(S.mesa.activeTurnId)}.`
          : null;
      if (msg) aviso(msg);
    }
    return;
  }
  arr = { el, id }; S.arrastre = true;
  el.setPointerCapture(e.pointerId); el.classList.add("arr");
});
$("#fichas").addEventListener("pointermove", (e) => {
  if (!arr) return;
  const r = $("#fichas").getBoundingClientRect();
  arr.el.style.left = rango(((e.clientX - r.left) / r.width) * 100, 0, 100) + "%";
  arr.el.style.top = rango(((e.clientY - r.top) / r.height) * 100, 0, 100) + "%";
  if (S.mesa?.combatActive && (S.yo?.rol !== "dm" || esEnemigo(arr.id))) {
    const f = S.fichas.find((k) => k.id === arr.id);
    const origX = rango(ent(f?.x, 0), 0, COLS - 1);
    const origY = rango(ent(f?.y, 0), 0, S.filas - 1);
    const cx = rango(Math.floor(((e.clientX - r.left) / r.width) * COLS), 0, COLS - 1);
    const cy = rango(Math.floor(((e.clientY - r.top) / r.height) * S.filas), 0, S.filas - 1);
    const sujeto = esEnemigo(arr.id) ? S.monstruos.find((m) => m.id === arr.id) : S.yo;
    const speedFt = velocidadDe(sujeto);
    const restante = rango(ent(sujeto?.movementRemainingFt, speedFt), 0, speedFt);
    const prevDiag = Math.max(0, ent(sujeto?.diagonalStepsUsed, 0));
    const { costo } = calcularCostoMovimiento(origX, origY, cx, cy, prevDiag);
    const bannerEscena = $("#turnoEscena");
    if (costo === 0) {
      bannerEscena.textContent = `⚔️ Mov: ${restante}/${speedFt} ft · Arrastra para mover.`;
    } else if (costo <= restante) {
      bannerEscena.textContent = `⚔️ Desplazamiento: ${costo} ft · Quedarían ${restante - costo}/${speedFt} ft.`;
    } else {
      bannerEscena.textContent = `⛔ Desplazamiento: ${costo} ft · Faltan ${costo - restante} ft (quedan ${restante}/${speedFt} ft).`;
    }
  }
});
function aplicarEstadoMovimientoLocal(id, esCriatura, sujeto, ficha, x, y, mov, diag) {
  if (ficha) { ficha.x = x; ficha.y = y; }
  if (esCriatura && sujeto) {
    sujeto.movementRemainingFt = mov;
    sujeto.diagonalStepsUsed = diag;
  } else if (!esCriatura && S.yo) {
    S.yo.movementRemainingFt = mov;
    S.yo.diagonalStepsUsed = diag;
    const jDoc = S.jugadores.find((j) => j.id === id);
    if (jDoc) { jDoc.movementRemainingFt = mov; jDoc.diagonalStepsUsed = diag; }
    pintarHoja();
  }
  pintarCombate();
  pintarMesa();
  pintarListaEnemigos();
  renderHistorial();
  pintarFichas();
}

async function soltar(e) {
  if (!arr) return;
  const r = $("#fichas").getBoundingClientRect(), id = arr.id;
  arr = null; S.arrastre = false;
  if (!puedeMoverFicha(id)) {
    pintarCombate();
    pintarFichas();
    return aviso(S.yo?.rol === "dm" ? "Enemigo fuera de turno: movimiento cancelado." : "No es tu turno: movimiento cancelado.");
  }
  const f = S.fichas.find((k) => k.id === id);
  const origX = rango(ent(f?.x, 0), 0, COLS - 1);
  const origY = rango(ent(f?.y, 0), 0, S.filas - 1);
  const x = rango(Math.floor(((e.clientX - r.left) / r.width) * COLS), 0, COLS - 1);
  const y = rango(Math.floor(((e.clientY - r.top) / r.height) * S.filas), 0, S.filas - 1);
  if (x === origX && y === origY) {
    pintarCombate();
    pintarFichas();
    return;
  }

  const activa = Boolean(S.mesa?.combatActive);
  const esCriatura = esEnemigo(id);
  const consumeMovimiento = activa && (S.yo?.rol !== "dm" || esCriatura);

  if (consumeMovimiento) {
    const sujeto = esCriatura ? S.monstruos.find((m) => m.id === id) : S.yo;
    const speedFt = velocidadDe(sujeto);
    const restante = rango(ent(sujeto?.movementRemainingFt, speedFt), 0, speedFt);
    const prevDiag = Math.max(0, ent(sujeto?.diagonalStepsUsed, 0));
    const { costo, diag } = calcularCostoMovimiento(origX, origY, x, y, prevDiag);

    if (costo > restante) {
      const falta = costo - restante;
      pintarCombate();
      pintarFichas();
      const quien = esCriatura ? (sujeto?.nombre || "La criatura") : (S.yo?.nombre || "Tu personaje");
      return aviso(`${quien}: movimiento insuficiente (${costo} ft pedidos, quedan ${restante} ft; faltan ${falta} ft).`, 4500);
    }

    const nuevoSaldo = Math.max(0, restante - costo);
    const nuevasDiag = prevDiag + diag;
    const alertasOA = detectarProvocacionesOportunidad({
      moverId: id,
      esCriatura,
      moverNombre: sujeto?.nombre,
      moverVisible: !esCriatura || sujeto?.visible !== false,
      origX,
      origY,
      destX: x,
      destY: y,
      jugadores: S.jugadores,
      monstruos: S.monstruos,
      fichas: S.fichas
    });
    aplicarEstadoMovimientoLocal(id, esCriatura, sujeto, f, x, y, nuevoSaldo, nuevasDiag);

    try {
      await Promise.all([
        updateDoc(refFicha(id), { x, y }),
        esCriatura
          ? updateDoc(doc(db, "mesas", S.codigo, "monstruos", id), { movementRemainingFt: nuevoSaldo, diagonalStepsUsed: nuevasDiag })
          : updateDoc(refJug(id), { movementRemainingFt: nuevoSaldo, diagonalStepsUsed: nuevasDiag })
      ]);
      if (alertasOA.length) await registrarProvocacionesOportunidad(alertasOA);
    } catch (err) {
      aplicarEstadoMovimientoLocal(id, esCriatura, sujeto, f, origX, origY, restante, prevDiag);
      errorRed(err);
    }
    return;
  }

  if (f) { f.x = x; f.y = y; }
  pintarCombate();
  pintarMesa();
  pintarListaEnemigos();
  renderHistorial();
  pintarFichas();
  try { await updateDoc(refFicha(id), { x, y }); }
  catch (err) {
    if (f) { f.x = origX; f.y = origY; }
    pintarCombate();
    pintarMesa();
    pintarListaEnemigos();
    renderHistorial();
    pintarFichas();
    errorRed(err);
  }
}
$("#fichas").addEventListener("pointerup", soltar);
$("#fichas").addEventListener("pointercancel", soltar);

$("#jugadores").addEventListener("click", async (e) => {
  if (S.yo?.rol !== "dm") return;
  const ini = e.target.closest("[data-cini]"), b = e.target.closest("[data-ins]");
  try {
    if (ini) { // tirada individual de d20 para el turno de una criatura
      const m = S.monstruos.find((x) => x.id === ini.dataset.cini);
      if (!m || ocupado) return;
      const r = await tirar({
        d: 20, n: 1, mod: 0, modo: "normal",
        texto: "Iniciativa (1d20)", autor: m.nombre,
        extra: { autorId: m.id, autorRol: "criatura" }
      });
      if (r) await updateDoc(doc(db, "mesas", S.codigo, "monstruos", m.id), { iniciativa: r.total, d20: r.dado });
    } else if (b) {
      const j = S.jugadores.find((x) => x.id === b.dataset.ins);
      if (!j) return;
      await updateDoc(refJug(j.id), { inspiracion: (j.inspiracion || 0) + 1 }); aviso(`Inspiración otorgada a ${j.nombre}.`);
    }
  } catch (err) { errorRed(err); }
});

$("#bIrMapa").onclick = () => $("#cEscena").scrollIntoView({ behavior: RETRASO ? "smooth" : "auto" });

/* ---------- Compartir ---------- */
const urlMesa = () => `${location.origin}${location.pathname}?mesa=${S.codigo}`;
const textoInv = () => `¡Únete a mi mesa de Calabozos y Dragones "${S.mesa.nombre}"! Código: ${S.codigo}\n${urlMesa()}`;

$("#bCopiar").onclick = async () => {
  try { await navigator.clipboard.writeText(textoInv()); }
  catch {
    const t = Object.assign(document.createElement("textarea"), { value: textoInv() });
    document.body.append(t); t.select(); document.execCommand("copy"); t.remove();
  }
  aviso("Invitación copiada. Pégala donde quieras.");
};
$("#bWa").onclick = () => window.open("https://wa.me/?text=" + encodeURIComponent(textoInv()), "_blank", "noopener");
$("#bFb").onclick = () => window.open(
  "https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(urlMesa()) +
  "&quote=" + encodeURIComponent(`Únete a mi mesa de Calabozos y Dragones. Código: ${S.codigo}`), "_blank", "noopener");

$("#bSalir").onclick = async () => {
  S.unsubs.forEach((u) => u()); S.unsubs = [];
  arr = null; S.arrastre = false;
  S.listo = { mesa: false, jugadores: false, monstruos: false };
  try { await deleteDoc(refJug(S.yo.id)); await deleteDoc(refFicha(S.yo.id)); } catch { /* sin conexión */ }
  if (S.yo.rol !== "dm") guardarEntrada(S.yo.id, null);
  delete document.body.dataset.rol;
  S.yo = null;
  S.mesa = null;
  S.codigo = null;
  history.replaceState(null, "", location.pathname);
  vista("inicio");
};

/* ---------- Arranque ---------- */
setFlujo(new URLSearchParams(location.search).get("mesa") || !Object.keys(leer(LS.dm, {})).length ? "jugador" : "dm");
$$("[data-flujo-btn]").forEach((b) => { b.onclick = () => setFlujo(b.dataset.flujoBtn); });
const enlace = new URLSearchParams(location.search).get("mesa");
if (enlace) { $("#uCodigo").value = normCodigo(enlace); abrirMesa(enlace, true); }
