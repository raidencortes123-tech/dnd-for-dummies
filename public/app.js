import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getFirestore, doc, getDoc, setDoc, deleteDoc, updateDoc, collection, addDoc,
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
const normCodigo = (s) => String(s).toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
const codigoAzar = () => { const a = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return Array.from({ length: 5 }, () => a[azar(a.length)]).join(""); };

// Sin negativos: bloquea "-", "+", "e" y corrige al salir del campo
document.addEventListener("keydown", (e) => { if (e.target.type === "number" && ["-", "+", "e", "E"].includes(e.key)) e.preventDefault(); });
document.addEventListener("change", (e) => {
  const t = e.target; if (t.type !== "number") return;
  const min = t.min === "" ? 0 : +t.min;
  if (t.value === "" || +t.value < min) t.value = min; else if (t.max !== "" && +t.value > +t.max) t.value = t.max;
}, true);

const LS = { pers: "dnd_personajes", ult: "dnd_ultimo", dm: "dnd_mesas_dm", entrada: "dnd_entradas" };
const leer = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

const S = { codigo: null, mesa: null, yo: null, unsubs: [], dado: 20, cargado: false, escenaUrl: "", monstruos: [], fichas: [], jugadores: [], filas: 11, arrastre: false };
const RETRASO = matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 1000;
const refJug = (id) => doc(db, "mesas", S.codigo, "jugadores", id);

function vista(n) {
  $$("[data-vista]").forEach((e) => { e.hidden = e.dataset.vista !== n; });
  scrollTo(0, 0);
}
function aviso(t) {
  const e = $("#aviso");
  e.textContent = t; e.classList.add("ver");
  clearTimeout(aviso.t); aviso.t = setTimeout(() => e.classList.remove("ver"), 3000);
}
function errorRed(err) {
  console.error(err);
  aviso(err?.code === "permission-denied"
    ? "Firestore bloqueó la acción. Revisa las reglas de seguridad de tu base de datos."
    : "No se pudo conectar con la mesa. Revisa tu conexión e inténtalo de nuevo.");
}

/* ---------- Reglas de la hoja de personaje ---------- */
const ATRIBUTOS = ["fue", "des", "con", "int", "sab", "car"];
const modDe = (v) => Math.floor((v - 10) / 2);
const signo = (n) => (n < 0 ? "−" : "+") + Math.abs(n);

// Completa los campos que falten, para que los personajes de versiones anteriores sigan sirviendo.
function normalizar(p) {
  // Sin características guardadas: la Destreza conserva el modificador de iniciativa que ya tenía.
  const previos = p.attr ?? { des: 10 + 2 * ent(p.mod, 0), int: ent(p.intel, 10) };
  const attr = Object.fromEntries(ATRIBUTOS.map((k) => [k, rango(ent(previos[k], 10), 1, 30)]));
  return {
    raza: "", trasfondo: "", alineamiento: "", jugador: "", px: 0, comp: 2, ca: 10, vel: 30, temp: 0,
    dg: "", dgUsados: 0, exitos: 0, fallos: 0, inventario: "", capacidades: "", nota: "", clase: "",
    ...p, attr, mod: modDe(attr.des), intel: attr.int,
    mon: { pc: 0, pp: 0, pe: 0, po: 0, ppt: 0, ...p.mon },
    salv: p.salv ?? [], hab: p.hab ?? [], inspiracion: Math.max(0, ent(p.inspiracion, 0))
  };
}
const CAMPOS_HOJA = ["raza", "trasfondo", "alineamiento", "jugador", "px", "comp", "ca", "vel", "temp", "dg", "dgUsados", "exitos", "fallos", "inventario", "attr", "mon", "salv", "hab"];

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
  document.body.classList.remove("invitado");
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
    const mesa = { nombre, modo: "dm-humano", dmHash: await hashClave(codigo, clave) };
    await setDoc(doc(db, "mesas", codigo), { ...mesa, creada: serverTimestamp() });
    S.codigo = codigo; S.mesa = mesa;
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
    S.codigo = codigo; S.mesa = mesa;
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
    S.codigo = codigo; S.mesa = s.data();
    history.replaceState(null, "", `?mesa=${codigo}`);
    // Solo el enlace devuelve al DM a su panel; el formulario de código es siempre de jugador.
    if (porEnlace && sesionDm(codigo)) return await entrarComoDm();
    document.body.classList.add("invitado");
    pintarEntrada(true);
  } catch (err) { vista("inicio"); errorRed(err); }
}

/* ---------- Entrada del jugador: personaje y d20 ---------- */
let elegido = null, tirandoEntrada = false;
const personajes = () => leer(LS.pers, []).filter((p) => p.rol !== "dm");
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
    ? lista.map((p) => `<li><button class="pj" data-id="${esc(p.id)}" aria-pressed="${p.id === elegido}"><strong>${esc(p.nombre)}</strong>
        <span>${esc(p.clase || "Sin clase")}. Vida ${esc(p.vida)}/${esc(p.vidaMax)}</span>
        ${p.id === ult ? "<em>Último usado en este navegador</em>" : ""}</button></li>`).join("")
    : `<li class="vacio">Aún no tienes personajes en este navegador. Crea uno rápido para entrar.</li>`;
  pintarCajaD20();
  vista("entrada");
  if (auto && !lista.length) abrirDlg();
}

function pintarCajaD20() {
  const v = elegido && entradaDe(elegido), p = personajes().find((x) => x.id === elegido);
  $("#eDado").className = "dado3d";
  $("#eRes").className = "resultado mini-dado" + (v?.crit ? " " + v.crit : "");
  $("#eNum").textContent = v ? v.dado : "–";
  $("#eTexto").textContent = v ? `${v.dado === 20 ? "¡20 natural! " : ""}Tu iniciativa: ${v.total} (dado ${v.dado}${v.mod ? " " + modTxt(v.mod) : ""})`
    : p ? `Tira por ${p.nombre}.` : "Elige un personaje para tirar.";
  $("#bTiraEntrada").disabled = !p || !!v;
  $("#bEntrar").disabled = !v;
}

$("#listaPj").addEventListener("click", (e) => {
  const b = e.target.closest(".pj");
  if (!b || tirandoEntrada) return;
  elegido = b.dataset.id;
  $$(".pj").forEach((x) => x.setAttribute("aria-pressed", x === b));
  pintarCajaD20();
});

$("#bTiraEntrada").onclick = () => {
  const p = personajes().find((x) => x.id === elegido);
  if (!p || tirandoEntrada || entradaDe(p.id)) return;
  const dado = azar(20) + 1, mod = normalizar(p).mod;
  const v = { dado, mod, total: Math.max(0, dado + mod), crit: dado === 20 ? "nat20" : dado === 1 ? "nat1" : "" };
  guardarEntrada(p.id, v); // se guarda antes de animar para que recargar no permita repetirla
  tirandoEntrada = true;
  $("#bTiraEntrada").disabled = true; $("#bNuevoPj").disabled = true;
  if (RETRASO) $("#eDado").classList.add("rueda");
  setTimeout(() => {
    tirandoEntrada = false; $("#bNuevoPj").disabled = false;
    pintarCajaD20();
    $("#eDado").classList.add("fin");
  }, RETRASO);
};

$("#bEntrar").onclick = async () => {
  const p = personajes().find((x) => x.id === elegido), v = p && entradaDe(p.id);
  if (!v) return;
  $("#bEntrar").disabled = true;
  await entrar({ ...p, iniciativa: v.total, d20: v.dado });
  $("#bEntrar").disabled = false;
  if (!S.yo || v.publicada) return;
  guardarEntrada(p.id, { ...v, publicada: true });
  publicarTirada(S.codigo, {
    autor: S.yo.nombre, texto: `Entrada a la mesa (1d20${modTxt(v.mod)})`,
    detalle: `[${v.dado}]${v.mod ? " " + modTxt(v.mod) : ""}`, total: v.total, crit: v.crit
  });
};

$("#bOtra").onclick = () => {
  history.replaceState(null, "", location.pathname);
  vista("inicio");
};

function abrirDlg() { $("#fPj").reset(); $("#dlg").showModal(); }
$("#bNuevoPj").onclick = abrirDlg;
$("#dlgCancel").onclick = () => $("#dlg").close();
$("#fPj").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  const vidaMax = Math.max(1, ent(f.get("vidaMax"), 10));
  const p = normalizar({
    id: rid(), rol: "jugador", nombre: f.get("nombre").trim(), clase: f.get("clase").trim(),
    jugador: f.get("jugador").trim(), raza: f.get("raza").trim(), vidaMax,
    vida: rango(ent(f.get("vida"), vidaMax), 0, vidaMax),
    attr: Object.fromEntries(ATRIBUTOS.map((k) => [k, ent(f.get(k), 10)]))
  });
  if (!p.nombre) return aviso("Ponle un nombre a tu personaje.");
  $("#dlg").close();
  guardar(LS.pers, [...leer(LS.pers, []), p]);
  elegido = p.id;
  pintarEntrada();
});

async function entrar(p) {
  S.yo = { ...normalizar(p), iniciativa: p.iniciativa ?? null, d20: p.d20 ?? null };
  persistirLocal();
  try {
    await setDoc(refJug(S.yo.id), datosPublicos(), { merge: true });
  } catch (err) { S.yo = null; return errorRed(err); }
  if (S.yo.rol !== "dm") crearFicha();
  $("#mNombre").textContent = S.mesa.nombre;
  $("#mCodigo").textContent = S.codigo;
  $("#cHoja").hidden = S.yo.rol === "dm";
  $("#cDm").hidden = S.yo.rol !== "dm";
  $("#total3d").hidden = true;
  S.escenaUrl = ""; S.monstruos = []; S.fichas = [];
  $("#tablero").hidden = true; $("#mapa").removeAttribute("src"); $("#escVacio").hidden = false;
  $("#dNum").textContent = "–"; $("#res").className = "resultado"; $("#d3").className = "dado3d";
  pintarHoja(); syncModo();
  S.cargado = false;
  S.unsubs = [
    onSnapshot(collection(db, "mesas", S.codigo, "jugadores"), pintarJugadores, errorRed),
    onSnapshot(query(collection(db, "mesas", S.codigo, "tiradas"), orderBy("ts", "desc"), limit(40)), pintarHistorial, errorRed),
    onSnapshot(doc(db, "mesas", S.codigo), pintarEscena, errorRed),
    onSnapshot(collection(db, "mesas", S.codigo, "fichas"), (snap) => {
      S.fichas = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
      if (!S.arrastre) pintarFichas();
    }, errorRed),
    onSnapshot(query(collection(db, "mesas", S.codigo, "monstruos"), orderBy("orden")), pintarEnemigos, errorRed)
  ];
  vista("mesa");
  prepararDados3d();
}

function datosPublicos() {
  const { nombre, clase, vida, vidaMax, mod, rol, iniciativa, d20, nota, inspiracion, intel, capacidades } = S.yo;
  const datos = { nombre, clase, vida, vidaMax, mod, rol, iniciativa, d20, nota, inspiracion, intel, capacidades, actualizado: serverTimestamp() };
  if (rol !== "dm") CAMPOS_HOJA.forEach((k) => { datos[k] = S.yo[k]; });
  return datos;
}
function persistirLocal() {
  if (S.yo.rol === "dm") return; // el DM no es un personaje guardado
  const { iniciativa, d20, ...p } = S.yo; // el turno pertenece a la mesa, no al personaje
  const l = leer(LS.pers, []), i = l.findIndex((x) => x.id === p.id);
  if (i >= 0) l[i] = p; else l.push(p);
  guardar(LS.pers, l); guardar(LS.ult, p.id);
}
async function cambiar(parcial) {
  Object.assign(S.yo, parcial);
  persistirLocal();
  try { await setDoc(refJug(S.yo.id), datosPublicos(), { merge: true }); } catch (err) { errorRed(err); }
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
  $$("[data-muerte]").forEach((c) => { c.checked = +c.dataset.n <= y[c.dataset.muerte]; });
  $("#hPasiva").textContent = Math.max(0, 10 + bono(y.hab, "percepcion", "sab"));
  $("#hModIni").textContent = signo(y.mod);
  $("#hIni").textContent = y.iniciativa ?? "–";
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
    if (y.vida === 0 && cambios.vida > 0) { cambios.exitos = 0; cambios.fallos = 0; }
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
  } else if (t.dataset.muerte) {
    cambiar({ [t.dataset.muerte]: t.checked ? +t.dataset.n : +t.dataset.n - 1 });
  } else if (t.dataset.h) {
    const [campo, sub] = t.dataset.h.split(".");
    const valor = t.type === "number" ? ent(t.value, 0) : t.value.trim();
    if (sub) cambiar({ [campo]: { ...y[campo], [sub]: valor } });
    else if (campo === "nombre") {
      cambiar({ nombre: valor || y.nombre });
      updateDoc(refFicha(y.id), { nombre: y.nombre }).catch(() => {});
    } else cambiar({ [campo]: valor });
    if (campo === "vidaMax") cambiar({ vida: Math.min(y.vida, y.vidaMax) });
    if (campo === "attr") cambiar({ mod: modDe(y.attr.des), intel: y.attr.int });
  } else return;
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
  if (caja) {
    try {
      $("#total3d").hidden = true;
      $("#escenario").scrollIntoView({ behavior: "smooth", block: "nearest" });
      const r = await limite(caja.roll(`${n}d${d}`, { themeColor: color }), 10000);
      const valores = r.map((x) => x.value);
      if (valores.length === n && valores.every((v) => v >= 1 && v <= d)) return { valores, en3d: true };
      throw new Error("Resultado incompleto");
    } catch (err) { console.warn(err); caja?.clear(); sin3d("El 3D falló: dados en 2D."); }
  }
  return { valores: Array.from({ length: n }, () => azar(d) + 1), en3d: false };
}

const publicarTirada = (codigo, datos) =>
  addDoc(collection(db, "mesas", codigo, "tiradas"), { ...datos, ts: serverTimestamp() }).catch(errorRed);

function bloquearDados(v) { ocupado = v; ["#bTirar", "#bIni"].forEach((s) => { $(s).disabled = v; }); $("#bInsp").disabled = v || !(S.yo?.inspiracion > 0); }

async function tirar({ d, n, mod, modo, texto }) {
  if (ocupado) return null;
  bloquearDados(true);
  const codigo = S.codigo, autor = S.yo.nombre;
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
    await publicarTirada(codigo, { autor, texto: texto || `${n}d${d}${modTxt(mod)}`, detalle, total, crit });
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

/* ---------- Tiempo real: jugadores e historial ---------- */
const pasivaDe = (j) => (j.attr ? Math.max(0, 10 + modDe(j.attr.sab) + (j.hab?.includes("percepcion") ? j.comp : 0)) : "–");

function pintarJugadores(snap) {
  // Prioridad: 20 natural, luego mayor resultado y, en empate, mayor dado.
  const clave = (j) => [j.rol === "dm" ? 1 : 0, j.d20 === 20 ? 1 : 0, j.iniciativa ?? -1, j.d20 ?? 0];
  const comparar = (a, b) => {
    const x = clave(a), y = clave(b), i = x.findIndex((v, k) => v !== y[k]);
    return i < 0 ? String(a.nombre).localeCompare(b.nombre) : y[i] - x[i];
  };
  const arr = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort(comparar);
  S.jugadores = arr;
  const turnos = arr.filter((j) => j.rol !== "dm" && j.iniciativa != null);
  const pos = turnos.findIndex((j) => j.id === S.yo?.id);
  $("#hTurno").textContent = pos < 0 ? "" : `Turno ${pos + 1} de ${turnos.length}`;
  const yoDoc = arr.find((j) => j.id === S.yo?.id);
  if (yoDoc && S.yo.rol !== "dm" && (yoDoc.inspiracion || 0) !== (S.yo.inspiracion || 0)) {
    S.yo.inspiracion = yoDoc.inspiracion || 0; persistirLocal(); pintarHoja();
  }
  $("#jugadores").innerHTML = arr.length ? arr.map((j) => {
    const mio = j.id === S.yo?.id ? " mio" : "";
    if (j.rol === "dm") return `<li class="jug${mio}"><span class="ini">DM</span><div class="datos"><strong>${esc(j.nombre)}</strong><small>Director de juego</small></div></li>`;
    const pct = rango((j.vida / j.vidaMax) * 100, 0, 100);
    const e = pct <= 30 ? "bajo" : pct <= 60 ? "medio" : "alto";
    return `<li class="jug${mio}"><span class="ini">${j.iniciativa ?? "–"}</span><div class="datos"><strong>${esc(j.nombre)}</strong>
      <small>${esc([j.raza, j.clase].filter(Boolean).join(" · "))}</small>${j.d20 === 20 ? `<small class="critico">★ 20 natural: actúa primero</small>` : ""}${S.yo?.rol === "dm" ? `<small>CA ${esc(j.ca ?? "–")} · Percepción pasiva ${pasivaDe(j)} · Velocidad ${esc(j.vel ?? "–")} pies</small>` : ""}${j.capacidades ? `<small>${esc(j.capacidades)}</small>` : ""}${j.nota ? `<small class="nota-j">${esc(j.nota)}</small>` : ""}<div class="barra-vida" data-e="${e}"><i style="width:${pct}%"></i></div></div>
      <span class="pv">${j.vida}/${j.vidaMax}${j.temp ? ` +${esc(j.temp)}` : ""}<small>Inspiración ${j.inspiracion || 0}</small>${S.yo?.rol === "dm" ? `<button class="btn mini" data-ins="${esc(j.id)}">+1 Inspiración</button>` : ""}</span></li>`;
  }).join("") : `<li class="vacio">Nadie ha entrado todavía.</li>`;
}

function pintarHistorial(snap) {
  const nuevos = new Set(S.cargado ? snap.docChanges().filter((c) => c.type === "added").map((c) => c.doc.id) : []);
  S.cargado = true;
  $("#historial").innerHTML = snap.docs.length ? snap.docs.map((d) => {
    const t = d.data();
    return `<li class="tir ${t.crit || ""}${nuevos.has(d.id) ? " nueva" : ""}">
      <div><strong>${esc(t.autor)}</strong> ${esc(t.texto)}</div><b class="tot">${esc(t.total)}</b>
      <div class="det">${esc(t.detalle)}</div></li>`;
  }).join("") : `<li class="vacio">Aún no hay tiradas. Lanza un dado para empezar.</li>`;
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

function pintarEnemigos(snap) {
  S.monstruos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  if (!S.arrastre) pintarFichas();
  const dm = S.yo?.rol === "dm";
  const lista = dm ? S.monstruos : S.monstruos.filter((m) => m.visible);
  $("#notaEnemigos").hidden = dm || !lista.length;
  $("#enemigos").innerHTML = lista.length ? lista.map((m) => {
    if (!dm) return `<li class="mon"><strong>${esc(m.nombre)}</strong></li>`;
    const pct = rango((m.hp / m.hpMax) * 100, 0, 100);
    const barra = `<div class="barra-vida" data-e="${pct <= 30 ? "bajo" : pct <= 60 ? "medio" : "alto"}"><i style="width:${pct}%"></i></div>`;
    return `<li class="mon${m.visible ? "" : " oculto"}" data-id="${esc(m.id)}"><strong>${esc(m.nombre)}</strong>
      <small>CA ${esc(m.ca)}. HP ${m.hp}/${m.hpMax}${m.nota ? ". " + esc(m.nota) : ""}${m.visible ? "" : ". Oculto a los jugadores"}</small>${barra}
      <div class="ctrl">
        <button class="btn mini" data-acc="hp" data-d="-5">−5</button><button class="btn mini" data-acc="hp" data-d="-1">−1</button>
        <button class="btn mini" data-acc="hp" data-d="1">+1</button><button class="btn mini" data-acc="hp" data-d="5">+5</button>
        <button class="btn mini sec" data-acc="vis">${m.visible ? "Ocultar" : "Mostrar"}</button>
        <button class="btn mini dano" data-acc="del">Quitar</button></div></li>`;
  }).join("") : `<li class="vacio">${dm ? "Aún no agregaste enemigos." : "No hay enemigos a la vista."}</li>`;
}

$("#enemigos").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-acc]"), li = b?.closest("li");
  const m = li && S.monstruos.find((x) => x.id === li.dataset.id);
  if (!m || S.yo?.rol !== "dm") return;
  const ref = doc(db, "mesas", S.codigo, "monstruos", m.id);
  try {
    if (b.dataset.acc === "hp") await updateDoc(ref, { hp: rango(m.hp + +b.dataset.d, 0, m.hpMax) });
    else if (b.dataset.acc === "vis") await updateDoc(ref, { visible: !m.visible });
    else { await deleteDoc(ref); await deleteDoc(refFicha(m.id)); }
  } catch (err) { errorRed(err); }
});

$("#fMon").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), nombre = f.get("nombre").trim();
  const cant = rango(ent(f.get("cant"), 1), 1, 20), hp = Math.max(1, ent(f.get("hp"), 1)), base = Date.now();
  try {
    const n0 = S.monstruos.length;
    await Promise.all(Array.from({ length: cant }, async (_, i) => {
      const nom = cant > 1 ? `${nombre} ${i + 1}` : nombre;
      const r = await addDoc(collection(db, "mesas", S.codigo, "monstruos"), {
      nombre: nom, hp, hpMax: hp, ca: Math.max(0, ent(f.get("ca"), 10)),
      nota: f.get("nota").trim(), visible: true, orden: base + i
      });
      const n = n0 + i;
      await setDoc(refFicha(r.id), { tipo: "enemigo", nombre: nom, x: n % COLS, y: Math.max(0, S.filas - 1 - Math.floor(n / COLS)) });
    }));
    e.target.reset(); aviso(cant > 1 ? `${cant} enemigos agregados.` : "Enemigo agregado.");
  } catch (err) { errorRed(err); }
});

/* ---------- Fichas (tokens) ---------- */
const iniciales = (n) => String(n).trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
const refFicha = (id) => doc(db, "mesas", S.codigo, "fichas", id);
async function crearFicha() {
  try {
    const s = await getDoc(refFicha(S.yo.id));
    if (s.exists()) await updateDoc(refFicha(S.yo.id), { nombre: S.yo.nombre });
    else await setDoc(refFicha(S.yo.id), { tipo: "jugador", nombre: S.yo.nombre, x: azar(6), y: 0 });
  } catch (err) { errorRed(err); }
}
function pintarFichas() {
  const dm = S.yo?.rol === "dm";
  const lista = S.fichas.filter((f) => f.tipo === "jugador" || S.monstruos.some((m) => m.id === f.id && (dm || m.visible)));
  $("#fichas").innerHTML = lista.map((f) => {
    const m = S.monstruos.find((x) => x.id === f.id), mia = f.id === S.yo?.id, mov = dm || mia;
    return `<div class="ficha ${f.tipo}${mia ? " mia" : ""}${mov ? " mov" : ""}${dm && m && m.hp <= 0 ? " caido" : ""}" data-id="${esc(f.id)}" title="${esc(f.nombre)}"
      style="left:${((rango(f.x, 0, COLS - 1) + .5) * 100) / COLS}%;top:${((rango(f.y, 0, S.filas - 1) + .5) * 100) / S.filas}%">${esc(iniciales(f.nombre))}</div>`;
  }).join("");
}
let arr = null;
$("#fichas").addEventListener("pointerdown", (e) => {
  const el = e.target.closest(".ficha.mov"); if (!el) return;
  arr = { el, id: el.dataset.id }; S.arrastre = true;
  el.setPointerCapture(e.pointerId); el.classList.add("arr");
});
$("#fichas").addEventListener("pointermove", (e) => {
  if (!arr) return;
  const r = $("#fichas").getBoundingClientRect();
  arr.el.style.left = rango(((e.clientX - r.left) / r.width) * 100, 0, 100) + "%";
  arr.el.style.top = rango(((e.clientY - r.top) / r.height) * 100, 0, 100) + "%";
});
async function soltar(e) {
  if (!arr) return;
  const r = $("#fichas").getBoundingClientRect(), id = arr.id;
  arr = null; S.arrastre = false;
  const x = rango(Math.floor(((e.clientX - r.left) / r.width) * COLS), 0, COLS - 1);
  const y = rango(Math.floor(((e.clientY - r.top) / r.height) * S.filas), 0, S.filas - 1);
  const f = S.fichas.find((k) => k.id === id); if (f) { f.x = x; f.y = y; }
  pintarFichas();
  try { await updateDoc(refFicha(id), { x, y }); } catch (err) { errorRed(err); }
}
$("#fichas").addEventListener("pointerup", soltar);
$("#fichas").addEventListener("pointercancel", soltar);

$("#jugadores").addEventListener("click", async (e) => {
  const b = e.target.closest("[data-ins]"), j = b && S.jugadores.find((x) => x.id === b.dataset.ins);
  if (!j || S.yo?.rol !== "dm") return;
  try { await updateDoc(refJug(j.id), { inspiracion: (j.inspiracion || 0) + 1 }); aviso(`Inspiración otorgada a ${j.nombre}.`); } catch (err) { errorRed(err); }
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
  try { await deleteDoc(refJug(S.yo.id)); await deleteDoc(refFicha(S.yo.id)); } catch { /* sin conexión */ }
  if (S.yo.rol !== "dm") guardarEntrada(S.yo.id, null);
  S.yo = null;
  history.replaceState(null, "", location.pathname);
  vista("inicio");
};

/* ---------- Arranque ---------- */
const enlace = new URLSearchParams(location.search).get("mesa");
if (enlace) { $("#uCodigo").value = normCodigo(enlace); abrirMesa(enlace, true); }
