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

const LS = { pers: "dnd_personajes", ult: "dnd_ultimo" };
const leer = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const guardar = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* sin almacenamiento */ } };

const S = { codigo: null, mesa: null, yo: null, unsubs: [], dado: 20, cargado: false, escenaUrl: "", monstruos: [] };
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

/* ---------- Crear y unirse a una mesa ---------- */
$("#cCodigo").value = codigoAzar();
$$(".codigo-in").forEach((i) => i.addEventListener("input", () => { i.value = normCodigo(i.value); }));

$("#fCrear").addEventListener("submit", async (e) => {
  e.preventDefault();
  const nombre = $("#cNombre").value.trim();
  const codigo = normCodigo($("#cCodigo").value) || codigoAzar();
  if (codigo.length < 4) return aviso("El código necesita al menos 4 letras o números.");
  try {
    if ((await getDoc(doc(db, "mesas", codigo))).exists()) return aviso("Ese código ya está en uso. Prueba con otro.");
    await setDoc(doc(db, "mesas", codigo), { nombre, modo: "dm-humano", creada: serverTimestamp() });
    S.codigo = codigo; S.mesa = { nombre, modo: "dm-humano" };
    history.replaceState(null, "", `?mesa=${codigo}`);
    pintarEntrada();
  } catch (err) { errorRed(err); }
});

$("#fUnir").addEventListener("submit", (e) => { e.preventDefault(); abrirMesa($("#uCodigo").value); });

async function abrirMesa(c) {
  const codigo = normCodigo(c);
  if (!codigo) return aviso("Escribe el código de la mesa.");
  try {
    const s = await getDoc(doc(db, "mesas", codigo));
    if (!s.exists()) { vista("inicio"); return aviso(`No encontramos la mesa ${codigo}. Revisa el código.`); }
    S.codigo = codigo; S.mesa = s.data();
    history.replaceState(null, "", `?mesa=${codigo}`);
    pintarEntrada(true);
  } catch (err) { vista("inicio"); errorRed(err); }
}

/* ---------- Elegir o crear personaje ---------- */
function pintarEntrada(auto) {
  $("#eMesa").textContent = S.mesa.nombre;
  $("#eCodigo").textContent = S.codigo;
  const ult = leer(LS.ult, null);
  const lista = leer(LS.pers, []).sort((a, b) => (b.id === ult) - (a.id === ult));
  $("#listaPj").innerHTML = lista.length
    ? lista.map((p) => `<li><button class="pj" data-id="${esc(p.id)}"><strong>${esc(p.nombre)}</strong>
        <span>${p.rol === "dm" ? "Director de juego (DM)" : `${esc(p.clase || "Sin clase")}. Vida ${p.vida}/${p.vidaMax}`}</span>
        ${p.id === ult ? "<em>Último usado en este navegador</em>" : ""}</button></li>`).join("")
    : `<li class="vacio">Aún no tienes personajes en este navegador. Crea uno rápido para entrar.</li>`;
  vista("entrada");
  if (auto && !lista.length) abrirDlg("jugador");
}

$("#listaPj").addEventListener("click", (e) => {
  const b = e.target.closest(".pj");
  const p = b && leer(LS.pers, []).find((x) => x.id === b.dataset.id);
  if (p) entrar(p);
});
$("#bOtra").onclick = () => { history.replaceState(null, "", location.pathname); vista("inicio"); };

let rolNuevo = "jugador";
function abrirDlg(rol) {
  rolNuevo = rol;
  const f = $("#fPj"); f.reset(); f.dataset.rol = rol;
  $("#dlgTit").textContent = rol === "dm" ? "Entrar como DM" : "Crea tu personaje";
  $("#dlg").showModal();
}
$("#bNuevoPj").onclick = () => abrirDlg("jugador");
$("#bDm").onclick = () => abrirDlg("dm");
$("#dlgCancel").onclick = () => $("#dlg").close();
$("#fPj").addEventListener("submit", (e) => {
  e.preventDefault();
  const f = new FormData(e.target), dm = rolNuevo === "dm";
  const vidaMax = Math.max(1, ent(f.get("vidaMax"), 10));
  $("#dlg").close();
  entrar({
    id: rid(), rol: rolNuevo, nombre: f.get("nombre").trim(),
    clase: dm ? "" : f.get("clase").trim(), vidaMax,
    vida: rango(ent(f.get("vida"), vidaMax), 0, vidaMax),
    mod: dm ? 0 : ent(f.get("mod"), 0),
    nota: dm ? "" : f.get("nota").trim()
  });
});

async function entrar(p) {
  S.yo = { ...p, iniciativa: null };
  persistirLocal();
  try {
    await setDoc(refJug(S.yo.id), datosPublicos(), { merge: true });
  } catch (err) { return errorRed(err); }
  $("#mNombre").textContent = S.mesa.nombre;
  $("#mCodigo").textContent = S.codigo;
  $("#cHoja").hidden = S.yo.rol === "dm";
  $("#cDm").hidden = S.yo.rol !== "dm";
  S.escenaUrl = ""; S.monstruos = [];
  $("#mapa").hidden = true; $("#mapa").removeAttribute("src"); $("#escVacio").hidden = false;
  $("#res").textContent = "–"; $("#res").className = "resultado";
  pintarHoja(); syncModo();
  S.cargado = false;
  S.unsubs = [
    onSnapshot(collection(db, "mesas", S.codigo, "jugadores"), pintarJugadores, errorRed),
    onSnapshot(query(collection(db, "mesas", S.codigo, "tiradas"), orderBy("ts", "desc"), limit(40)), pintarHistorial, errorRed),
    onSnapshot(doc(db, "mesas", S.codigo), pintarEscena, errorRed),
    onSnapshot(query(collection(db, "mesas", S.codigo, "monstruos"), orderBy("orden")), pintarEnemigos, errorRed)
  ];
  vista("mesa");
}

function datosPublicos() {
  const { nombre, clase, vida, vidaMax, mod, rol, iniciativa, nota = "" } = S.yo;
  return { nombre, clase, vida, vidaMax, mod, rol, iniciativa, nota, actualizado: serverTimestamp() };
}
function persistirLocal() {
  const { iniciativa, ...p } = S.yo;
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
function pintarHoja() {
  const y = S.yo;
  $("#hNombre").value = y.nombre; $("#hClase").value = y.clase;
  $("#hMax").value = y.vidaMax; $("#hMod").value = y.mod;
  $("#hIniIn").value = y.iniciativa ?? "";
  $("#hNota").value = y.nota ?? "";
  $("#hVida").textContent = `${y.vida} / ${y.vidaMax}`;
  const pct = rango((y.vida / y.vidaMax) * 100, 0, 100);
  $("#hBarra").dataset.e = pct <= 30 ? "bajo" : pct <= 60 ? "medio" : "alto";
  $("#hBarra i").style.width = pct + "%";
}
const ajustarVida = (d) => { cambiar({ vida: rango(S.yo.vida + d, 0, S.yo.vidaMax) }); pintarHoja(); };
const cantidad = () => Math.max(1, ent($("#hCant").value, 1));

$$("[data-hp]").forEach((b) => { b.onclick = () => ajustarVida(+b.dataset.hp); });
$("#bDano").onclick = () => ajustarVida(-cantidad());
$("#bCura").onclick = () => ajustarVida(cantidad());
$("#hNombre").onchange = (e) => { cambiar({ nombre: e.target.value.trim() || S.yo.nombre }); pintarHoja(); };
$("#hClase").onchange = (e) => cambiar({ clase: e.target.value.trim() });
$("#hMax").onchange = (e) => {
  const vidaMax = Math.max(1, ent(e.target.value, S.yo.vidaMax));
  cambiar({ vidaMax, vida: Math.min(S.yo.vida, vidaMax) }); pintarHoja();
};
$("#hMod").onchange = (e) => cambiar({ mod: ent(e.target.value, 0) });
$("#hNota").onchange = (e) => cambiar({ nota: e.target.value.trim() });
$("#hIniIn").onchange = (e) => cambiar({ iniciativa: e.target.value === "" ? null : ent(e.target.value, null) });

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

function tirar({ d, n, mod, modo, texto }) {
  const r = () => azar(d) + 1;
  const adv = d === 20 && n === 1 && modo !== "normal";
  let dados, usado;
  if (adv) { dados = [r(), r()]; usado = modo === "ventaja" ? Math.max(...dados) : Math.min(...dados); }
  else { dados = Array.from({ length: n }, r); usado = dados.reduce((a, b) => a + b, 0); }
  const total = usado + mod;
  const crit = d === 20 && n === 1 ? (usado === 20 ? "nat20" : usado === 1 ? "nat1" : "") : "";
  const detalle = `[${dados.join(", ")}]${adv ? " " + modo : ""}${mod ? " " + modTxt(mod) : ""}`;
  const res = { total, crit };
  addDoc(collection(db, "mesas", S.codigo, "tiradas"), {
    autor: S.yo.nombre, texto: texto || `${n}d${d}${modTxt(mod)}`, detalle, total, crit, ts: serverTimestamp()
  }).catch(errorRed);
  const el = $("#res");
  el.textContent = total; el.className = "resultado";
  void el.offsetWidth;
  el.classList.add("sale"); if (crit) el.classList.add(crit);
  return res;
}

$("#bTirar").onclick = () => {
  const n = rango(ent($("#dN").value, 1), 1, 20);
  tirar({ d: S.dado, n, mod: ent($("#dMod").value, 0), modo: $("input[name=modo]:checked").value });
};
$("#bIni").onclick = () => {
  const r = tirar({ d: 20, n: 1, mod: S.yo.mod, modo: "normal", texto: `Iniciativa (1d20${modTxt(S.yo.mod)})` });
  cambiar({ iniciativa: r.total }); pintarHoja();
};

/* ---------- Tiempo real: jugadores e historial ---------- */
function pintarJugadores(snap) {
  const orden = (j) => (j.rol === "dm" ? Infinity : j.iniciativa ?? -Infinity);
  const arr = snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => orden(b) - orden(a) || String(a.nombre).localeCompare(b.nombre));
  $("#jugadores").innerHTML = arr.length ? arr.map((j) => {
    const mio = j.id === S.yo?.id ? " mio" : "";
    if (j.rol === "dm") return `<li class="jug${mio}"><span class="ini">DM</span><div class="datos"><strong>${esc(j.nombre)}</strong><small>Director de juego</small></div></li>`;
    const pct = rango((j.vida / j.vidaMax) * 100, 0, 100);
    const e = pct <= 30 ? "bajo" : pct <= 60 ? "medio" : "alto";
    return `<li class="jug${mio}"><span class="ini">${j.iniciativa ?? "–"}</span><div class="datos"><strong>${esc(j.nombre)}</strong>
      <small>${esc(j.clase || "")}</small>${j.nota ? `<small class="nota-j">${esc(j.nota)}</small>` : ""}<div class="barra-vida" data-e="${e}"><i style="width:${pct}%"></i></div></div>
      <span class="pv">${j.vida}/${j.vidaMax}</span></li>`;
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
const cuadricula = '<defs><pattern id="g" width="40" height="40" patternUnits="userSpaceOnUse"><path d="M40 0H0V40" fill="none" stroke="#fff" stroke-opacity=".12"/></pattern></defs><rect width="800" height="560" fill="url(#g)"/>';
const mapaSvg = (fondo, cuerpo) => "data:image/svg+xml," + encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 560"><rect width="800" height="560" fill="${fondo}"/>${cuerpo}${cuadricula}</svg>`);
const PRESETS = [
  { nombre: "Calabozo", url: mapaSvg("#171521", '<path d="M200 240V400H280M600 240V400H520M320 160H480" fill="none" stroke="#2d2a3d" stroke-width="40"/><g fill="#2d2a3d" stroke="#b88a4a" stroke-width="3"><rect x="80" y="80" width="240" height="160"/><rect x="480" y="80" width="240" height="160"/><rect x="280" y="320" width="240" height="160"/></g>') },
  { nombre: "Bosque", url: mapaSvg("#12241a", '<path d="M0 300C200 200 400 420 800 280" fill="none" stroke="#6b5535" stroke-width="50"/><g fill="#1f5a33" stroke="#0c1a12" stroke-width="3"><circle cx="120" cy="120" r="55"/><circle cx="330" cy="90" r="45"/><circle cx="620" cy="130" r="60"/><circle cx="200" cy="470" r="60"/><circle cx="470" cy="480" r="50"/><circle cx="700" cy="440" r="55"/></g>') },
  { nombre: "Taberna", url: mapaSvg("#2a1c12", '<rect x="60" y="60" width="680" height="440" fill="#3d2a1a" stroke="#b88a4a" stroke-width="6"/><rect x="100" y="90" width="300" height="50" fill="#6b4a2a"/><g fill="#6b4a2a" stroke="#b88a4a" stroke-width="2"><circle cx="220" cy="300" r="45"/><circle cx="420" cy="380" r="45"/><circle cx="600" cy="250" r="45"/><circle cx="600" cy="420" r="45"/></g>') }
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
$("#mapa").onerror = () => {
  $("#mapa").hidden = true; $("#escVacio").hidden = false;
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
  $("#escVacio").hidden = ok; img.hidden = !ok;
  if (ok) img.src = e.url; else img.removeAttribute("src");
}

const estadoEn = (pct) => pct <= 0 ? "Derrotado" : pct <= 30 ? "Muy malherido" : pct <= 60 ? "Malherido" : pct < 100 ? "Herido" : "Ileso";
function pintarEnemigos(snap) {
  S.monstruos = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  const dm = S.yo?.rol === "dm";
  const lista = dm ? S.monstruos : S.monstruos.filter((m) => m.visible);
  $("#enemigos").innerHTML = lista.length ? lista.map((m) => {
    const pct = rango((m.hp / m.hpMax) * 100, 0, 100);
    const barra = `<div class="barra-vida" data-e="${pct <= 30 ? "bajo" : pct <= 60 ? "medio" : "alto"}"><i style="width:${pct}%"></i></div>`;
    if (!dm) return `<li class="mon"><strong>${esc(m.nombre)}</strong><small>${estadoEn(pct)}</small>${barra}</li>`;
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
    else await deleteDoc(ref);
  } catch (err) { errorRed(err); }
});

$("#fMon").addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = new FormData(e.target), nombre = f.get("nombre").trim();
  const cant = rango(ent(f.get("cant"), 1), 1, 20), hp = Math.max(1, ent(f.get("hp"), 1)), base = Date.now();
  try {
    await Promise.all(Array.from({ length: cant }, (_, i) => addDoc(collection(db, "mesas", S.codigo, "monstruos"), {
      nombre: cant > 1 ? `${nombre} ${i + 1}` : nombre, hp, hpMax: hp, ca: ent(f.get("ca"), 10),
      nota: f.get("nota").trim(), visible: true, orden: base + i
    })));
    e.target.reset(); aviso(cant > 1 ? `${cant} enemigos agregados.` : "Enemigo agregado.");
  } catch (err) { errorRed(err); }
});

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
  try { await deleteDoc(refJug(S.yo.id)); } catch { /* sin conexión */ }
  S.yo = null;
  history.replaceState(null, "", location.pathname);
  vista("inicio");
};

/* ---------- Arranque ---------- */
const enlace = new URLSearchParams(location.search).get("mesa");
if (enlace) { $("#uCodigo").value = normCodigo(enlace); abrirMesa(enlace); }
