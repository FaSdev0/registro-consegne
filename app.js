{
'use strict';
/* ---------- Database locale (IndexedDB) ---------- */
const DBN = 'registro-consegne', DBV = 1, STORES = ['entries', 'payments', 'payslips', 'kv'];
let dbp = null;
function openDB() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DBN, DBV);
    r.onupgradeneeded = () => { const d = r.result; for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s, { keyPath: 'id' }); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}
async function tx(store, mode, fn) {
  const d = await openDB();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), s = t.objectStore(store);
    const out = fn(s);
    t.oncomplete = () => res(out && 'result' in out ? out.result : undefined);
    t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
  });
}
const all = s => tx(s, 'readonly', st => st.getAll());
const put = (s, v) => tx(s, 'readwrite', st => st.put(v));
const del = (s, id) => tx(s, 'readwrite', st => st.delete(id));
const clear = s => tx(s, 'readwrite', st => st.clear());

/* ---------- Utilità ---------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const pad = n => String(n).padStart(2, '0');
const ymd = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const parse = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const today = () => ymd(new Date());
const addDays = (s, n) => { const d = parse(s); d.setDate(d.getDate() + n); return ymd(d); };
const monday = s => { const d = parse(s); const w = (d.getDay() + 6) % 7; d.setDate(d.getDate() - w); return ymd(d); };
const eur = n => (Math.round((n || 0) * 100) / 100).toLocaleString('it-IT', { style: 'currency', currency: 'EUR' });
const nf = (n, dg = 1) => (n || 0).toLocaleString('it-IT', { maximumFractionDigits: dg });
const num = v => { const x = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(x) ? x : 0; };
const DOW = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];
const fmtDay = s => parse(s).toLocaleDateString('it-IT', { day: 'numeric', month: 'short' });
const fmtLong = s => parse(s).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const fmtMonth = m => parse(m + '-01').toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
/* Soldi calcolati a fine settimana (lun–dom): km totali × €/km arrotondato per eccesso alla decina, pizze totali × €/pizza arrotondato per eccesso alla decina, poi la somma */
const ceil10 = x => x > 0 ? Math.ceil(Math.round(x * 100) / 1000) * 10 : 0;
function weekCalc(mon) {
  const sun = addDays(mon, 6);
  const es = S.entries.filter(e => e.date >= mon && e.date <= sun).sort((a, b) => a.date < b.date ? -1 : 1);
  let pz = 0, km = 0; for (const e of es) { pz += num(e.pizzas); km += num(e.km); }
  const last = es[es.length - 1];
  const kmRate = last && last.kmRate != null ? num(last.kmRate) : num(S.set.kmRate);
  const pizzaRate = last && last.pizzaRate != null ? num(last.pizzaRate) : num(S.set.pizzaRate);
  const kmRaw = km * kmRate, pzRaw = pz * pizzaRate, kmEur = ceil10(kmRaw), pzEur = ceil10(pzRaw);
  return { mon, sun, n: es.length, pz, km, kmRate, pizzaRate, kmRaw, pzRaw, kmEur, pzEur, eur: es.length ? kmEur + pzEur : 0 };
}
const weeksAll = () => [...new Set(S.entries.map(e => monday(e.date)))].map(weekCalc);
function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2600); }

/* ---------- Stato ---------- */
const S = { tab: 'week', week: monday(today()), entries: [], payments: [], payslips: [], set: { id: 'settings', name: '', kmRate: 0, pizzaRate: 0 }, armed: null };
async function load() {
  const [e, p, b, kv] = await Promise.all([all('entries'), all('payments'), all('payslips'), all('kv')]);
  S.entries = e; S.payments = p; S.payslips = b;
  const st = kv.find(x => x.id === 'settings'); if (st) S.set = Object.assign(S.set, st);
}
const byDate = () => { const m = {}; for (const e of S.entries) m[e.date] = e; return m; };
function totals(from, to) {
  let owed = 0, cash = 0, bank = 0, pizzas = 0, km = 0, tips = 0;
  for (const e of S.entries) if ((!from || e.date >= from) && (!to || e.date <= to)) tips += num(e.tips);
  // ogni settimana conta nel periodo che contiene la sua domenica
  for (const w of weeksAll()) if ((!from || w.sun >= from) && (!to || w.sun <= to)) { owed += w.eur; pizzas += w.pz; km += w.km; }
  for (const p of S.payments) if ((!from || p.date >= from) && (!to || p.date <= to)) { if (p.method === 'cash') cash += num(p.amount); else bank += num(p.amount); }
  return { owed, cash, bank, recv: cash + bank, pizzas, km, tips };
}

/* ---------- Testata ---------- */
function renderHero() {
  const t = totals(), bal = t.owed - t.recv;
  $('#hero').innerHTML = '<div class="top"><h1>Registro consegne</h1><span class="who">' + esc(S.set.name || '') + '</span></div>' +
    '<div class="big">' + esc(eur(Math.abs(bal))) + '</div>' +
    '<div class="lab">' + (bal >= 0.005 ? 'Ancora da ricevere in totale' : bal <= -0.005 ? 'Ricevuto in più del dovuto' : 'Sei in pari') + '</div>' +
    '<div class="split"><span>Maturato<b>' + esc(eur(t.owed)) + '</b></span><span>Contanti<b>' + esc(eur(t.cash)) + '</b></span><span>Bonifici<b>' + esc(eur(t.bank)) + '</b></span></div>' +
    tipsBox();
}
function tipsBox() {
  const td = today(), mon = monday(td), m = td.slice(0, 7);
  const w = totals(mon, addDays(mon, 6)).tips, mo = totals(m + '-01', m + '-31').tips, all = totals().tips;
  return '<div class="tips"><span class="tl">Mance</span><span>Settimana<b>' + esc(eur(w)) + '</b></span><span>Mese<b>' + esc(eur(mo)) + '</b></span><span>Totale<b>' + esc(eur(all)) + '</b></span></div>';
}

/* ---------- Settimana ---------- */
function viewWeek() {
  const from = S.week, to = addDays(from, 6), map = byDate(), td = today();
  const t = totals(from, to), w = weekCalc(from);
  let rows = '';
  for (let i = 0; i < 7; i++) {
    const d = addDays(from, i), e = map[d];
    const info = e ? esc(nf(num(e.pizzas), 0)) + ' pizze · ' + esc(nf(num(e.km))) + ' km' + (num(e.tips) ? ' · <span class="tipt">mance ' + esc(eur(num(e.tips))) + '</span>' : '') + (e.note ? ' · ' + esc(e.note) : '') : 'Non registrato';
    rows += '<li class="day' + (d === td ? ' today' : '') + '" data-act="day" data-id="' + d + '" role="button" tabindex="0"><span class="d">' + DOW[i] + '<small>' + esc(fmtDay(d)) + '</small></span><span class="info' + (e ? '' : ' none') + '">' + info + '</span><span class="eur"></span></li>';
  }
  const pays = S.payments.filter(p => p.date >= from && p.date <= to).sort((a, b) => a.date < b.date ? 1 : -1);
  const label = fmtDay(from) + ' – ' + fmtDay(to);
  const wb = t.owed - t.recv;
  let h = '';
  if (!S.set.kmRate) h += '<div class="card install"><h3>Prima di iniziare</h3><p class="note">Imposta quanto ti pagano per ogni km (e, se c\'è, per ogni pizza): servirà per calcolare i soldi da chiedere.</p><div class="btns" style="margin-top:12px"><button class="btn pri" data-act="tab" data-id="set">Imposta la tariffa</button></div></div>';
  h += '<section class="card"><div class="wk"><button class="ib" data-act="wk" data-id="-1" aria-label="Settimana precedente">‹</button><span class="t">' + esc(label) + (from === monday(td) ? '<br><span class="muted small">questa settimana</span>' : '') + '</span><button class="ib" data-act="wk" data-id="1" aria-label="Settimana successiva">›</button></div>' +
    '<ul class="days">' + rows + '</ul>' +
    '<div class="tot"><div><b>' + esc(nf(w.pz, 0)) + '</b><span>pizze</span></div><div><b>' + esc(nf(w.km)) + '</b><span>km</span></div><div><b>' + esc(eur(w.eur)) + '</b><span>' + (td < to ? 'finora' : 'ti spetta') + '</span></div></div>' +
    (w.n ? '<table class="calc-t" style="margin-top:10px"><tbody>' +
      '<tr><td>Km: ' + esc(nf(w.km)) + ' × ' + esc(eur(w.kmRate)) + ' = ' + esc(eur(w.kmRaw)) + '</td><td><b>' + esc(eur(w.kmEur)) + '</b></td></tr>' +
      (w.pizzaRate ? '<tr><td>Pizze: ' + esc(nf(w.pz, 0)) + ' × ' + esc(eur(w.pizzaRate)) + ' = ' + esc(eur(w.pzRaw)) + '</td><td><b>' + esc(eur(w.pzEur)) + '</b></td></tr>' : '') +
      '</tbody></table>' + (t.tips ? '<p class="note"><b class="tipt">Mance della settimana: ' + esc(eur(t.tips)) + '</b> (a parte, non entrano nel conto col capo)</p>' : '') + '<p class="note">Ogni importo è arrotondato per eccesso alla decina di euro (es. 52 € → 60 €)' + (td < to ? '; il conto si chiude domenica a fine turno.' : '.') + '</p>' : '') + '</section>';
  h += '<section class="card"><div class="row sp"><h3>Soldi della settimana</h3></div>' +
    '<table style="margin-top:8px"><tbody><tr><td>Ti spetta per la settimana</td><td>' + esc(eur(t.owed)) + '</td></tr><tr><td>Ricevuto in contanti</td><td>' + esc(eur(t.cash)) + '</td></tr><tr><td>Ricevuto con bonifico</td><td>' + esc(eur(t.bank)) + '</td></tr><tr><td><b>' + (wb >= 0 ? 'Da ricevere' : 'Ricevuto in più') + '</b></td><td><b class="' + (wb > 0.004 ? 'neg' : 'pos') + '">' + esc(eur(Math.abs(wb))) + '</b></td></tr></tbody></table>' +
    (pays.length ? '<div style="margin-top:8px">' + pays.map(payRow).join('') + '</div>' : '') +
    '<p class="note">I bonifici con la busta paga arrivano spesso il mese dopo: il saldo totale in alto tiene conto di tutto.</p></section>';
  h += '<div class="btns"><button class="btn pri wide" data-act="day" data-id="' + (td >= from && td <= to ? td : from) + '">+ Giornata</button><button class="btn wide" data-act="pay-new">+ Pagamento ricevuto</button></div>';
  return h;
}
function payRow(p) {
  return '<div class="pay" data-act="pay-edit" data-id="' + esc(p.id) + '" role="button" tabindex="0"><span class="tag ' + (p.method === 'cash' ? 'cash' : 'bonifico') + '">' + (p.method === 'cash' ? 'Contanti' : 'Bonifico') + '</span><span>' + esc(fmtDay(p.date)) + (p.note ? ' · <span class="muted">' + esc(p.note) + '</span>' : '') + '</span><b class="num">' + esc(eur(num(p.amount))) + '</b></div>';
}

/* ---------- Pagamenti ---------- */
function viewPay() {
  const months = new Set();
  weeksAll().forEach(w => months.add(w.sun.slice(0, 7))); S.payments.forEach(p => months.add(p.date.slice(0, 7)));
  const ms = [...months].sort().reverse();
  let h = '<div class="row sp" style="margin-bottom:10px"><h2 style="margin:0">Pagamenti</h2><button class="btn pri" data-act="pay-new">+ Pagamento</button></div>';
  if (!ms.length) return h + '<div class="card empty"><b>Ancora niente</b>Registra le giornate e i soldi che ricevi: qui vedrai il conto mese per mese.</div>';
  h += '<section class="card"><h3>Mese per mese</h3><div style="overflow-x:auto"><table style="margin-top:6px"><thead><tr><th>Mese</th><th>Maturato</th><th>Ricevuto</th><th>Differenza</th></tr></thead><tbody>' +
    ms.map(m => { const t = totals(m + '-01', m + '-31'); const d = t.owed - t.recv; return '<tr><td><span style="text-transform:capitalize">' + esc(fmtMonth(m)) + '</span>' + (t.tips ? '<br><span class="tipt small">mance ' + esc(eur(t.tips)) + '</span>' : '') + '</td><td>' + esc(eur(t.owed)) + '</td><td>' + esc(eur(t.recv)) + '</td><td class="' + (d > 0.004 ? 'neg' : 'pos') + '">' + (d > 0.004 ? '−' : d < -0.004 ? '+' : '') + esc(eur(Math.abs(d))) + '</td></tr>'; }).join('') +
    '</tbody></table></div><p class="note">Ogni settimana conta nel mese della sua domenica. Le mance sono a parte e non entrano nella differenza. In rosso quanto manca da ricevere per quel mese; in verde se hai ricevuto di più (per esempio un bonifico che copre il mese prima).</p></section>';
  const pays = [...S.payments].sort((a, b) => a.date < b.date ? 1 : -1);
  h += '<section class="card"><h3>Tutti i pagamenti</h3><div style="margin-top:6px">' + (pays.length ? pays.map(payRow).join('') : '<div class="empty">Nessun pagamento registrato.</div>') + '</div></section>';
  return h;
}

/* ---------- Buste paga ---------- */
function viewSlips() {
  let h = '<div class="row sp" style="margin-bottom:10px"><h2 style="margin:0">Buste paga</h2><button class="btn pri" data-act="slip-new">+ Busta paga</button></div>';
  if (!S.payslips.length) return h + '<div class="card empty"><b>Archivio vuoto</b>Aggiungi la busta paga di ogni mese come PDF o foto. Resta salvata su questo telefono.</div>';
  const by = {};
  for (const s of S.payslips) (by[s.month.slice(0, 4)] ||= []).push(s);
  for (const y of Object.keys(by).sort().reverse()) {
    h += '<section class="card"><h3>' + esc(y) + '</h3><div class="slips" style="margin-top:10px">' +
      by[y].sort((a, b) => a.month < b.month ? 1 : -1).map(s => '<button class="slip" data-act="slip-open" data-id="' + esc(s.id) + '"><span class="ic">' + (String(s.type).includes('pdf') ? 'PDF' : 'FOTO') + '</span><b>' + esc(parse(s.month + '-01').toLocaleDateString('it-IT', { month: 'long' })) + '</b>' + (s.net ? '<span class="num">Netto ' + esc(eur(s.net)) + '</span>' : '<span class="muted small">' + esc(s.fileName || '') + '</span>') + '</button>').join('') +
      '</div></section>';
  }
  return h;
}

/* ---------- Impostazioni ---------- */
function viewSet() {
  const s = S.set;
  return '<h2>Impostazioni</h2>' +
    '<form class="card" id="setf"><label class="f"><span>Il tuo nome (facoltativo)</span><input class="in" name="name" value="' + esc(s.name) + '" autocomplete="name"></label>' +
    '<div class="two"><label class="f"><span>€ per km</span><input class="in num" name="kmRate" inputmode="decimal" placeholder="es. 0,25" value="' + (s.kmRate ? esc(String(s.kmRate).replace('.', ',')) : '') + '"></label>' +
    '<label class="f"><span>€ per pizza</span><input class="in num" name="pizzaRate" inputmode="decimal" placeholder="0 se non c\'è" value="' + (s.pizzaRate ? esc(String(s.pizzaRate).replace('.', ',')) : '') + '"></label></div>' +
    '<p class="note" style="margin-top:0">A fine settimana l\'app calcola km × €/km e pizze × €/pizza, arrotonda ciascun importo per eccesso alla decina di euro e li somma. Una settimana già registrata tiene la tariffa che c\'era quando hai salvato l\'ultima giornata.</p>' +
    '<div class="btns" style="margin-top:12px"><button class="btn pri wide" type="submit">Salva</button></div></form>' +
    '<section class="card"><h3>Backup</h3><p class="note">I dati stanno solo su questo telefono. Fai un backup ogni tanto (per esempio a fine mese) e salvalo su File o iCloud: se cambi telefono o cancelli i dati di Safari, lo reimporti da qui.</p>' +
    '<div class="btns" style="margin-top:12px"><button class="btn wide" data-act="export">Esporta backup</button><label class="btn wide" style="display:grid;place-items:center">Importa backup<input type="file" id="imp" accept="application/json,.json" hidden></label></div></section>' +
    '<section class="card"><h3>Installa sull\'iPhone</h3><p class="note">In Safari tocca il pulsante Condividi, poi “Aggiungi alla schermata Home”. L\'app si apre a schermo intero e funziona anche senza connessione.</p></section>' +
    '<section class="card"><h3>Cancella tutto</h3><p class="note">Elimina giornate, pagamenti e buste paga da questo telefono.</p><div class="btns" style="margin-top:12px"><button class="btn danger wide' + (S.armed === 'wipe' ? ' armed' : '') + '" data-act="wipe">' + (S.armed === 'wipe' ? 'Tocca di nuovo per cancellare' : 'Cancella tutti i dati') + '</button></div></section>' +
    '<p class="muted small" style="text-align:center">Ognuno che usa l\'app vede solo i dati salvati sul proprio telefono.</p>';
}

/* ---------- Render ---------- */
function render() {
  renderHero();
  const v = { week: viewWeek, pay: viewPay, slips: viewSlips, set: viewSet }[S.tab];
  $('#main').innerHTML = v();
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
}

/* ---------- Fogli (modali) ---------- */
let objUrl = null;
function closeSheet() { $('#layer').innerHTML = ''; if (objUrl) { URL.revokeObjectURL(objUrl); objUrl = null; } S.armed = null; }
function openSheet(html, onMount) {
  $('#layer').innerHTML = '<div class="scrim" data-act="close"><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>' + html + '</div></div>';
  const f = $('#layer form'); if (onMount) onMount(f);
}

function dayForm(date) {
  const e = byDate()[date];
  openSheet('<h2 style="text-transform:capitalize">' + esc(fmtLong(date)) + '</h2><form id="dayf">' +
    (e ? '<input type="hidden" name="oid" value="' + esc(e.id) + '">' : '') + '<label class="f"><span>Data</span><input class="in" type="date" name="date" value="' + date + '" required></label>' +
    '<div class="two"><label class="f"><span>Pizze consegnate</span><input class="in num" name="pizzas" inputmode="numeric" value="' + (e ? esc(e.pizzas) : '') + '" placeholder="0"></label>' +
    '<label class="f"><span>Km fatti</span><input class="in num" name="km" inputmode="decimal" value="' + (e ? esc(String(e.km).replace('.', ',')) : '') + '" placeholder="0"></label></div>' +
    '<label class="f"><span>Mance € (facoltativo)</span><input class="in num" name="tips" inputmode="decimal" value="' + (e && num(e.tips) ? esc(String(e.tips).replace('.', ',')) : '') + '" placeholder="0,00"></label>' +
    '<p class="note" style="margin:-4px 0 12px">I soldi si calcolano a fine settimana sul totale di pizze e km.</p>' +
    '<label class="f"><span>Nota (facoltativa)</span><input class="in" name="note" value="' + (e ? esc(e.note || '') : '') + '" placeholder="es. turno serale"></label>' +
    '<div class="btns"><button class="btn pri wide" type="submit">Salva</button>' + (e ? '<button class="btn danger" type="button" data-act="day-del" data-id="' + esc(e.id) + '">Elimina</button>' : '') + '<button class="btn" type="button" data-act="close">Annulla</button></div></form>',
    f => { if (!e) f.pizzas.focus(); });
}
async function saveDay(f) {
  const date = f.date.value; if (!date) return;
  const target = byDate()[date], oid = f.oid ? f.oid.value : '';
  if (oid && target && target.id !== oid) await del('entries', oid);
  const rec = { id: target ? target.id : (oid || uid()), date, pizzas: Math.round(num(f.pizzas.value)), km: num(f.km.value), kmRate: num(S.set.kmRate), pizzaRate: num(S.set.pizzaRate), tips: num(f.tips.value), note: f.note.value.trim(), savedAt: Date.now() };
  await put('entries', rec); await load(); closeSheet(); S.week = monday(date); render(); toast('Giornata salvata');
}

function payForm(p) {
  const m = p ? p.method : 'cash';
  openSheet('<h2>' + (p ? 'Modifica pagamento' : 'Soldi ricevuti') + '</h2><form id="payf"><input type="hidden" name="method" value="' + m + '">' +
    '<div class="seg" role="group" aria-label="Metodo"><button type="button" data-act="meth" data-id="cash" class="' + (m === 'cash' ? 'on' : '') + '">Contanti</button><button type="button" data-act="meth" data-id="bonifico" class="' + (m !== 'cash' ? 'on' : '') + '">Bonifico</button></div>' +
    '<div class="two"><label class="f"><span>Importo €</span><input class="in num" name="amount" inputmode="decimal" required value="' + (p ? esc(String(p.amount).replace('.', ',')) : '') + '" placeholder="0,00"></label>' +
    '<label class="f"><span>Data</span><input class="in" type="date" name="date" required value="' + (p ? p.date : today()) + '"></label></div>' +
    '<label class="f"><span>Nota (facoltativa)</span><input class="in" name="note" value="' + (p ? esc(p.note || '') : '') + '" placeholder="es. busta paga novembre"></label>' +
    '<div class="btns"><button class="btn pri wide" type="submit">Salva</button>' + (p ? '<button class="btn danger' + (S.armed === 'pay' ? ' armed' : '') + '" type="button" data-act="pay-del" data-id="' + esc(p.id) + '">Elimina</button>' : '') + '<button class="btn" type="button" data-act="close">Annulla</button></div>' +
    (p ? '<input type="hidden" name="pid" value="' + esc(p.id) + '">' : '') + '</form>', f => { if (!p) f.amount.focus(); });
}
async function savePay(f) {
  const amount = num(f.amount.value); if (!(amount > 0)) { toast('Scrivi un importo'); return; }
  const id = f.elements.pid ? f.elements.pid.value : uid(), old = S.payments.find(x => x.id === id) || {};
  await put('payments', Object.assign({}, old, { id, method: f.method.value, amount, date: f.date.value, note: f.note.value.trim() }));
  await load(); closeSheet(); render(); toast('Pagamento salvato');
}

function slipForm() {
  const d = new Date(); d.setMonth(d.getMonth() - 1);
  openSheet('<h2>Nuova busta paga</h2><form id="slipf">' +
    '<label class="f"><span>Mese</span><input class="in" type="month" name="month" required value="' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '"></label>' +
    '<label class="f"><span>File (PDF o foto)</span><input class="in" type="file" name="file" accept="application/pdf,image/*" required></label>' +
    '<label class="f"><span>Netto in busta € (facoltativo)</span><input class="in num" name="net" inputmode="decimal" placeholder="0,00"></label>' +
    '<label class="chk"><input type="checkbox" name="asPay"> <span>Registra anche un bonifico ricevuto</span></label>' +
    '<div id="payx" hidden><div class="two"><label class="f"><span>Importo bonifico €</span><input class="in num" name="payAmt" inputmode="decimal" placeholder="0,00"></label><label class="f"><span>Data bonifico</span><input class="in" type="date" name="payDate" value="' + today() + '"></label></div></div>' +
    '<div class="btns"><button class="btn pri wide" type="submit">Salva nell\'archivio</button><button class="btn" type="button" data-act="close">Annulla</button></div></form>',
    f => {
      f.asPay.addEventListener('change', () => { $('#payx').hidden = !f.asPay.checked; if (f.asPay.checked && !f.payAmt.value) f.payAmt.value = f.net.value; });
    });
}
async function saveSlip(f) {
  const file = f.file.files[0]; if (!file) { toast('Scegli un file'); return; }
  const btn = f.querySelector('[type=submit]'); btn.disabled = true; btn.textContent = 'Salvataggio…';
  try {
    const buf = await file.arrayBuffer();
    const id = uid();
    const rec = { id, month: f.month.value, net: num(f.net.value) || null, fileName: file.name, type: file.type || 'application/octet-stream', data: buf, addedAt: Date.now() };
    await put('payslips', rec);
    if (f.asPay.checked && num(f.payAmt.value) > 0) await put('payments', { id: uid(), method: 'bonifico', amount: num(f.payAmt.value), date: f.payDate.value || today(), note: 'Busta paga ' + fmtMonth(f.month.value), payslipId: id });
    await load(); closeSheet(); render(); toast('Busta paga archiviata');
  } catch (err) { btn.disabled = false; btn.textContent = 'Salva nell\'archivio'; toast('Non riesco a salvare il file: ' + (err && err.name || 'errore')); }
}
function slipOpen(id) {
  const s = S.payslips.find(x => x.id === id); if (!s) return;
  const blob = new Blob([s.data], { type: s.type }); objUrl = URL.createObjectURL(blob);
  const isPdf = String(s.type).includes('pdf');
  openSheet('<h2 style="text-transform:capitalize">' + esc(fmtMonth(s.month)) + '</h2>' +
    (isPdf ? '<iframe class="viewer" src="' + objUrl + '" title="Busta paga"></iframe>' : '<img class="viewer-img" src="' + objUrl + '" alt="Busta paga">') +
    '<p class="note">' + esc(s.fileName || '') + (s.net ? ' · Netto ' + esc(eur(s.net)) : '') + '</p>' +
    '<div class="btns" style="margin-top:12px"><button class="btn pri wide" data-act="slip-share" data-id="' + esc(s.id) + '">Apri / Condividi</button><button class="btn danger' + (S.armed === 'slip' ? ' armed' : '') + '" data-act="slip-del" data-id="' + esc(s.id) + '">' + (S.armed === 'slip' ? 'Conferma' : 'Elimina') + '</button><button class="btn" data-act="close">Chiudi</button></div>');
}
async function shareFile(file) {
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: file.name }); return; } catch (e) { if (e.name === 'AbortError') return; } }
  const u = URL.createObjectURL(file), a = document.createElement('a'); a.href = u; a.download = file.name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 4000);
}

/* ---------- Aggiornamento ---------- */
const APPV = '1.4';
// controlla version.json sul sito: se è diversa da APPV mostra il pulsante "Aggiorna"
async function checkUpdate() {
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  try {
    const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
    if (!r.ok) return;
    const v = String((await r.json()).version || '');
    if (v && v !== APPV && !document.getElementById('upd')) {
      const b = document.createElement('div'); b.id = 'upd'; b.className = 'upd';
      b.innerHTML = '<span><b>Nuova versione disponibile</b>I tuoi dati restano salvati.</span><button class="btn pri" data-act="update">Aggiorna</button>';
      document.body.appendChild(b);
    }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkUpdate(); });
async function forceUpdate() {
  toast('Cerco aggiornamenti…');
  try {
    if ('serviceWorker' in navigator) { const rs = await navigator.serviceWorker.getRegistrations(); for (const r of rs) await r.unregister(); }
    if (window.caches) { const ks = await caches.keys(); for (const k of ks) await caches.delete(k); }
  } catch (e) {}
  location.replace(location.pathname + '?v=' + Date.now());
}
/* ---------- Backup ---------- */
const b64 = buf => { const u = new Uint8Array(buf); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
const unb64 = s => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u.buffer; };
async function doExport() {
  const data = { app: 'registro-consegne', version: 1, exportedAt: new Date().toISOString(), settings: S.set, entries: S.entries, payments: S.payments, payslips: S.payslips.map(s => Object.assign({}, s, { data: b64(s.data) })) };
  const file = new File([JSON.stringify(data)], 'backup-consegne-' + today() + '.json', { type: 'application/json' });
  await shareFile(file);
}
async function doImport(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'registro-consegne') throw new Error('formato');
    for (const e of d.entries || []) await put('entries', e);
    for (const p of d.payments || []) await put('payments', p);
    for (const s of d.payslips || []) await put('payslips', Object.assign({}, s, { data: unb64(s.data) }));
    if (d.settings) await put('kv', Object.assign({}, d.settings, { id: 'settings' }));
    await load(); render(); toast('Backup importato');
  } catch (e) { toast('Questo file non è un backup valido'); }
}

/* ---------- Eventi ---------- */
document.addEventListener('click', async ev => {
  const el = ev.target.closest('[data-act],[data-tab]'); if (!el) return;
  if (el.dataset.tab) { S.tab = el.dataset.tab; S.armed = null; render(); scrollTo(0, 0); return; }
  const a = el.dataset.act, id = el.dataset.id;
  if (a === 'close') { if (el === ev.target) closeSheet(); return; }
  if (a !== 'wipe' && a !== 'pay-del' && a !== 'slip-del') S.armed = S.armed && a === 'meth' ? S.armed : null;
  switch (a) {
    case 'tab': S.tab = id; render(); break;
    case 'wk': S.week = addDays(S.week, 7 * Number(id)); render(); break;
    case 'day': dayForm(id); break;
    case 'day-del': await del('entries', id); await load(); closeSheet(); render(); toast('Giornata eliminata'); break;
    case 'pay-new': payForm(null); break;
    case 'pay-edit': payForm(S.payments.find(p => p.id === id)); break;
    case 'meth': { const f = $('#payf'); f.method.value = id; f.querySelectorAll('.seg button').forEach(b => b.classList.toggle('on', b.dataset.id === id)); break; }
    case 'pay-del': if (S.armed !== 'pay') { S.armed = 'pay'; el.classList.add('armed'); el.textContent = 'Conferma'; } else { await del('payments', id); await load(); closeSheet(); render(); toast('Pagamento eliminato'); } break;
    case 'slip-new': slipForm(); break;
    case 'slip-open': slipOpen(id); break;
    case 'slip-share': { const s = S.payslips.find(x => x.id === id); if (s) await shareFile(new File([s.data], s.fileName || ('busta-paga-' + s.month), { type: s.type })); break; }
    case 'slip-del': if (S.armed !== 'slip') { S.armed = 'slip'; el.classList.add('armed'); el.textContent = 'Conferma'; } else { await del('payslips', id); await load(); closeSheet(); render(); toast('Busta paga eliminata'); } break;
    case 'export': await doExport(); break;
    case 'update': el.disabled = true; el.textContent = 'Aggiorno…'; await forceUpdate(); break;
    case 'wipe': if (S.armed !== 'wipe') { S.armed = 'wipe'; render(); } else { for (const s of ['entries', 'payments', 'payslips']) await clear(s); S.armed = null; await load(); render(); toast('Dati cancellati'); } break;
  }
});
document.addEventListener('keydown', ev => {
  if (ev.key === 'Escape' && $('#layer').innerHTML) closeSheet();
  if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.matches('[role=button]')) { ev.preventDefault(); ev.target.click(); }
});
document.addEventListener('submit', async ev => {
  ev.preventDefault(); const f = ev.target, fid = f.getAttribute('id');
  if (fid === 'dayf') await saveDay(f);
  else if (fid === 'payf') await savePay(f);
  else if (fid === 'slipf') await saveSlip(f);
  else if (fid === 'setf') { S.set = Object.assign(S.set, { name: f.elements.name.value.trim(), kmRate: num(f.kmRate.value), pizzaRate: num(f.pizzaRate.value) }); await put('kv', S.set); render(); toast('Impostazioni salvate'); }
});
document.addEventListener('change', ev => { if (ev.target.id === 'imp' && ev.target.files[0]) doImport(ev.target.files[0]); });

/* ---------- Avvio ---------- */
(async () => {
  try { await load(); } catch (e) { $('#main').innerHTML = '<div class="card empty"><b>Archivio non disponibile</b>Il browser non permette di salvare dati (forse sei in navigazione privata).</div>'; return; }
  if (!S.set.kmRate && !S.entries.length) S.tab = 'week';
  render();
  checkUpdate();
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
}
