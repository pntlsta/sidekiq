/* Sidekiq PDF tools: editor (fill, sign, annotate, redact, organize), compress, unlock, split, PDF to images.
   Everything runs in the browser with PDF.js (rendering, text) and pdf-lib (writing). */
(() => {
'use strict';
const S = window.SK;
if (!S) return;
const { $, esc, ls, uid, toast, save, lib, pdfjs, dialog, confirmBox, fmtBytes, baseName, dropZone, onShow, libFail, pageList } = S;

/* ---------- shared helpers ---------- */
const isPdf = f => f && (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name));
const u8 = async f => new Uint8Array(await f.arrayBuffer());
const blobOf = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
const dataBytes = d => { const b = atob(d.split(',')[1]); const a = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) a[i] = b.charCodeAt(i); return a; };
const rgb = (P, h) => { const n = parseInt(String(h).slice(1), 16) || 0; return P.rgb((n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255); };
const pdfName = (n, suffix) => { n = (n || 'document').trim(); return /\.pdf$/i.test(n) ? n : n + suffix + '.pdf'; };

async function openPdfjs(bytes, name) {
  const L = await pdfjs();
  const task = L.getDocument({ data: bytes.slice(), isEvalSupported: false });
  task.onPassword = (cb, reason) => {
    dialog({
      title: reason === 2 ? 'Wrong password. Try again' : 'This PDF has a password', ok: 'Open',
      body: `<p class="small">Enter the password for ${esc(name)}.</p><label class="f" for="pw-in">Password</label><input id="pw-in" type="password" autocomplete="off">`,
      onOpen: { validate: () => $('pw-in').value || false }
    }).then(pw => pw ? cb(pw) : task.destroy());
  };
  return task.promise;
}
async function renderTo(page, scale, rotation, canvas) {
  const vp = page.getViewport({ scale, rotation });
  canvas.width = Math.max(1, Math.floor(vp.width)); canvas.height = Math.max(1, Math.floor(vp.height));
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: ctx, viewport: vp }).promise;
  return vp;
}
/* Rebuild every page as a JPEG image: used by Compress and Unlock. */
async function rasterDoc(pdf, dpi, q, prog) {
  const P = await lib('pdflib'), out = await P.PDFDocument.create();
  for (let i = 1; i <= pdf.numPages; i++) {
    prog?.(i, pdf.numPages);
    const pg = await pdf.getPage(i), c = document.createElement('canvas');
    const vp = await renderTo(pg, dpi / 72, pg.rotate, c);
    const img = await out.embedJpg(await (await blobOf(c, 'image/jpeg', q)).arrayBuffer());
    const w = vp.width * 72 / dpi, h = vp.height * 72 / dpi;
    out.addPage([w, h]).drawImage(img, { x: 0, y: 0, width: w, height: h });
    c.width = c.height = 0;
  }
  return out.save({ useObjectStreams: true });
}
const busy = (btn, on) => { if (btn) btn.disabled = on; };

/* ---------- Compress ---------- */
let cpFile = null, cpOut = null;
dropZone($('cp-file'), ([f]) => { if (!isPdf(f)) return toast('Choose a PDF.'); cpFile = f; cpOut = null; $('cp-out').innerHTML = ''; $('cp-status').textContent = `${f.name} · ${fmtBytes(f.size)}`; });
async function compress() {
  if (!cpFile) return toast('Choose a PDF first.');
  const lvl = $('cp-level').value, st = $('cp-status'); busy($('cp-go'), true);
  try {
    const bytes = await u8(cpFile); let out;
    if (lvl === 'light') { const P = await lib('pdflib'); st.textContent = 'Compressing…'; out = await (await P.PDFDocument.load(bytes)).save({ useObjectStreams: true }); }
    else { const pdf = await openPdfjs(bytes, cpFile.name); const [dpi, q] = lvl === 'strong' ? [100, 0.55] : [150, 0.7]; out = await rasterDoc(pdf, dpi, q, (i, n) => st.textContent = `Compressing page ${i} of ${n}…`); }
    const before = cpFile.size, after = out.byteLength, pct = Math.round((1 - after / before) * 100);
    cpOut = new Blob([out], { type: 'application/pdf' });
    st.textContent = '';
    $('cp-out').innerHTML = after < before
      ? `<div class="card cp-res"><s>${fmtBytes(before)}</s><span aria-hidden="true">→</span><b>${fmtBytes(after)}</b><span class="small">${pct}% smaller</span><span class="fill"></span><button class="b p" data-act="cp-save">Save PDF</button></div>`
      : `<div class="warn">This level couldn't make the file smaller (${fmtBytes(before)} → ${fmtBytes(after)}). ${lvl === 'light' ? 'Try Balanced or Strong.' : 'The original is already well compressed.'}</div>`;
  } catch (e) {
    st.textContent = /encrypt/i.test(e?.message || e?.name || '') ? 'This PDF is locked. Use Balanced or Strong, or unlock it first.' : e?.message === 'load' ? '' : 'Couldn’t compress that PDF.';
    if (e?.message === 'load') libFail();
  }
  busy($('cp-go'), false);
}

/* ---------- Unlock ---------- */
let ulFile = null;
dropZone($('ul-file'), ([f]) => { if (!isPdf(f)) return toast('Choose a PDF.'); ulFile = f; $('ul-status').textContent = `${f.name} · ${fmtBytes(f.size)}`; });
async function unlock() {
  if (!ulFile) return toast('Choose a PDF first.');
  const st = $('ul-status'); busy($('ul-go'), true);
  try {
    const P = await lib('pdflib'), bytes = await u8(ulFile);
    let locked = false; try { await P.PDFDocument.load(bytes); } catch (e) { locked = /encrypt/i.test(e?.message || e?.name || ''); if (!locked) throw e; }
    if (!locked) { st.textContent = 'This PDF isn’t locked, so there is nothing to remove. You can open it in the PDF editor as it is.'; busy($('ul-go'), false); return; }
    const pdf = await openPdfjs(bytes, ulFile.name);
    const out = await rasterDoc(pdf, +$('ul-dpi').value, 0.9, (i, n) => st.textContent = `Rebuilding page ${i} of ${n}…`);
    st.textContent = `Unlocked: ${pdf.numPages} pages, ${fmtBytes(out.byteLength)}.`;
    save(baseName(ulFile.name) + '-unlocked.pdf', new Blob([out], { type: 'application/pdf' }));
  } catch (e) { st.textContent = e?.message === 'load' ? '' : 'Couldn’t unlock that PDF. If it asked for a password, check it and try again.'; if (e?.message === 'load') libFail(); }
  busy($('ul-go'), false);
}

/* ---------- Split ---------- */
let spDoc = null, spName = '';
dropZone($('sp-file'), async ([f]) => {
  if (!isPdf(f)) return toast('Choose a PDF.');
  try { const P = await lib('pdflib'); spDoc = await P.PDFDocument.load(await u8(f), { ignoreEncryption: true }); }
  catch { spDoc = null; $('sp-status').textContent = 'Couldn’t open that PDF.'; return; }
  if (spDoc.isEncrypted) { spDoc = null; $('sp-status').innerHTML = 'This PDF is locked. Run it through <a href="#unlock-pdf">Unlock PDF</a> first.'; return; }
  spName = baseName(f.name); $('sp-status').textContent = `${f.name}: ${spDoc.getPageCount()} pages.`;
});
async function split() {
  if (!spDoc) return toast('Choose a PDF first.');
  const P = window.PDFLib, n = spDoc.getPageCount(), mode = document.querySelector('[name=sp-mode]:checked').value;
  let groups = [];
  if (mode === 'every') groups = [...Array(n).keys()].map(i => [i]);
  else if (mode === 'n') { const k = Math.max(1, +$('sp-n').value || 1); for (let i = 0; i < n; i += k) groups.push([...Array(Math.min(k, n - i)).keys()].map(j => i + j)); }
  else { const spec = $('sp-ranges').value.trim(); if (!spec) return toast('Type page ranges, like 1-3, 4-6.'); groups = spec.split(',').map(r => pageList(r, n)).filter(g => g.length); }
  if (!groups.length) return toast('No pages matched those ranges.');
  const files = [];
  for (const g of groups) {
    const d = await P.PDFDocument.create(); (await d.copyPages(spDoc, g)).forEach(p => d.addPage(p));
    const a = g[0] + 1, b = g.at(-1) + 1;
    files.push([`${spName}-${a === b ? 'page-' + a : 'pages-' + a + '-' + b}.pdf`, await d.save()]);
  }
  if (files.length === 1) return save(files[0][0], new Blob([files[0][1]], { type: 'application/pdf' }));
  try { const Z = await lib('jszip'), z = new Z(); files.forEach(([nm, b]) => z.file(nm, b)); save(spName + '-split.zip', await z.generateAsync({ type: 'blob' })); } catch { libFail(); }
}

/* ---------- PDF to images ---------- */
let piPdf = null, piName = '', piOut = [];
dropZone($('pi-file'), async ([f]) => {
  if (!isPdf(f)) return toast('Choose a PDF.');
  try { piPdf = await openPdfjs(await u8(f), f.name); } catch (e) { piPdf = null; $('pi-status').textContent = e?.message === 'load' ? '' : 'Couldn’t open that PDF.'; if (e?.message === 'load') libFail(); return; }
  piName = baseName(f.name); piOut = []; $('pi-list').innerHTML = ''; $('pi-status').textContent = `${f.name}: ${piPdf.numPages} pages.`;
});
async function toImages() {
  if (!piPdf) return toast('Choose a PDF first.');
  const type = $('pi-fmt').value, ext = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' }[type], dpi = +$('pi-dpi').value;
  const idx = pageList($('pi-pages').value.replace(/^\s*all\s*$/i, ''), piPdf.numPages);
  if (!idx.length) return toast('No pages matched.');
  piOut.forEach(o => URL.revokeObjectURL(o.url)); piOut = [];
  for (const i of idx) {
    $('pi-status').textContent = `Rendering page ${i + 1}…`;
    const pg = await piPdf.getPage(i + 1), c = document.createElement('canvas');
    await renderTo(pg, dpi / 72, pg.rotate, c);
    const blob = await blobOf(c, type, 0.9);
    piOut.push({ name: `${piName}-page-${i + 1}.${ext}`, blob, url: URL.createObjectURL(blob), w: c.width, h: c.height });
    c.width = c.height = 0;
  }
  $('pi-status').textContent = `${piOut.length} image${piOut.length > 1 ? 's' : ''} ready.`;
  $('pi-list').innerHTML = piOut.map((o, i) => `<li><img alt="" src="${o.url}"><span class="n">${esc(o.name)}<br><span class="tiny muted">${o.w}×${o.h} · ${fmtBytes(o.blob.size)}</span></span><button class="b sm" data-pisave="${i}">Save</button></li>`).join('');
}

document.addEventListener('click', async e => {
  const ps = e.target.closest('[data-pisave]'); if (ps) { const o = piOut[+ps.dataset.pisave]; save(o.name, o.blob); return; }
  const a = e.target.closest('[data-act]')?.dataset.act; if (!a) return;
  if (a === 'cp-go') compress();
  if (a === 'cp-save' && cpOut) save(baseName(cpFile.name) + '-compressed.pdf', cpOut);
  if (a === 'ul-go') unlock();
  if (a === 'sp-go') split().catch(() => toast('Couldn’t split that PDF.'));
  if (a === 'pi-go') toImages().catch(() => toast('Couldn’t convert that PDF.'));
  if (a === 'pi-zip') { if (!piOut.length) return toast('Convert the pages first.'); try { const Z = await lib('jszip'), z = new Z(); piOut.forEach(o => z.file(o.name, o.blob)); save(piName + '-images.zip', await z.generateAsync({ type: 'blob' })); } catch { libFail(); } }
});

/* =====================================================================
   PDF EDITOR
   Objects are kept in "display points": 1/72 inch, origin at the top left
   of the page as it is shown (after rotation). toPdf/toDisp convert.
   ===================================================================== */
const E = {};
const resetE = () => Object.assign(E, { xfa: false, fillMode: false, restricted: false, perms: null, bytes: null, name: '', pdf: null, extra: {}, pages: [], objs: [], fields: [], vals: {}, imgs: {}, sel: null, hist: [], tool: 'select', zoom: 1, locked: false, pendingImg: null, editing: null, sig: E.sig || null, cur: null });
resetE();
const DEF = { font: 'Helvetica', size: 12, bold: false, color: '#111111', ink: '#111111', inkW: 2, hl: '#ffd84d', mark: '✔' };
let props = { ...DEF, ...ls.get('pe.props', {}) };
const FONTS = { Helvetica: ['Helvetica, Arial, sans-serif', 1.005], Times: ['"Times New Roman", Times, serif', 0.99], Courier: ['"Courier New", Courier, monospace', 0.93], Check: ['"Segoe UI Symbol","DejaVu Sans","Apple Symbols",sans-serif', 0.95] };
const COLORS = ['#111111', '#1f3a93', '#a21317', '#1d7a3a'];
const HLS = ['#ffd84d', '#8ce99a', '#ffa8c5', '#a5d8ff'];
const MARKS = ['✔', '✘', '●'];
const TOOLS = [
  ['select', 'Select', 'M5 3l14 9-6 1.5L10 20z'], ['text', 'Text', 'M5 5h14M12 5v14M9 19h6'], ['check', 'Check', 'M4 13l5 5L20 6'],
  ['sign', 'Sign', 'M3 17c3-4 5-8 7-8s-2 9 1 9 3-5 5-5 2 3 5 3M3 21h18'], ['image', 'Image', 'M3 5h18v14H3zM3 16l5-5 5 5 3-3 5 5M15 9h.01'],
  ['draw', 'Draw', 'M3 21c4-1 6-3 9-6l6-6a2.1 2.1 0 0 0-3-3l-6 6c-3 3-5 5-6 9z'], ['hl', 'Highlight', 'M9 11l-5 5v3h3l5-5M9 11l6-6 4 4-6 6zM13 21h8'],
  ['wo', 'White out', 'M4 4h16v12H4zM8 20h8'], ['rd', 'Redact', 'M3 7h18v10H3zM3 7l18 10']
];
const TYPEKEYS = { text: ['font', 'size', 'bold', 'color'], check: ['mark', 'size', 'color'], draw: ['ink', 'inkW'], hl: ['hl'] };
const PMAP = { font: 'font', size: 'size', bold: 'bold', color: 'color', ink: 'color', inkW: 'w', hl: 'color', mark: 'text' };
const kindOf = o => o.type === 'text' ? (o.font === 'Check' ? 'check' : 'text') : o.type === 'ink' ? 'draw' : o.type;

const ent = id => E.pages.find(p => p.id === id);
const obj = id => E.objs.find(o => o.id === id);
const tot = p => ((p.base + p.rot) % 360 + 360) % 360;
const dims = p => { const W = p.view[2] - p.view[0], H = p.view[3] - p.view[1]; return tot(p) % 180 ? [H, W] : [W, H]; };
function toPdf(p, dx, dy) {
  const [x0, y0, x1, y1] = p.view, W = x1 - x0, H = y1 - y0, r = tot(p);
  return r === 0 ? [x0 + dx, y0 + H - dy] : r === 90 ? [x0 + dy, y0 + dx] : r === 180 ? [x0 + W - dx, y0 + dy] : [x0 + W - dy, y0 + H - dx];
}
function toDisp(p, x, y) {
  const [x0, y0, x1, y1] = p.view, W = x1 - x0, H = y1 - y0, r = tot(p), u = x - x0, v = y - y0;
  return r === 0 ? [u, H - v] : r === 90 ? [v, u] : r === 180 ? [W - u, v] : [H - v, W - u];
}
const srcPdf = p => p.src === 'main' ? E.pdf : E.extra[p.src]?.pdf;
const area = $('pe-pages');

/* ----- history ----- */
const snap = () => { E.hist.push(JSON.stringify({ pages: E.pages, objs: E.objs, vals: E.vals })); if (E.hist.length > 60) E.hist.shift(); };
function undo() {
  const s = E.hist.pop(); if (!s) return toast('Nothing to undo.');
  const d = JSON.parse(s); E.pages = d.pages; E.objs = d.objs; E.vals = d.vals; E.sel = null; E.editing = null;
  layout(); thumbs(); renderProps();
}

/* ----- open / close ----- */
async function openEditor(file, tool = 'select', fill = false) {
  if (!isPdf(file)) return toast('Choose a PDF.');
  const bytes = await u8(file); let pdf;
  try { pdf = await openPdfjs(bytes, file.name); } catch (e) { if (e?.message === 'load') libFail(); else toast('Couldn’t open that PDF.'); return; }
  resetE(); E.bytes = bytes; E.pdf = pdf; E.name = baseName(file.name);
  for (let i = 0; i < pdf.numPages; i++) { const pg = await pdf.getPage(i + 1); E.pages.push({ id: uid(), src: 'main', idx: i, base: pg.rotate, rot: 0, view: [...pg.view] }); }
  E.fillMode = fill;
  try { E.xfa = !!(await pdf.getMetadata()).info?.IsXFAPresent; } catch {}
  await loadForm(bytes);
  setFillUI(fill);
  $('pe-fillcount').textContent = E.fields.length ? `${E.fields.length} boxes · click one and type, Tab for the next` : '';
  $('pe-empty').hidden = true; $('pe-app').hidden = false;
  $('pe-lock').hidden = !E.locked && !E.restricted;
  $('pe-lock').innerHTML = E.locked
    ? 'This PDF is password-protected or restricted, so changes can’t be saved. Run it through <a href="#unlock-pdf">Unlock PDF</a>, then open the unlocked copy here.'
    : E.fillMode ? 'This form has editing restrictions, but filling it in is allowed. Saving keeps it fillable.' : 'This PDF has editing restrictions, but filling in the form is allowed. Save keeps it as the original, fillable form. If you also add text, signatures, marks or page changes, Save makes a flattened copy instead (like printing to PDF).';
  setTool(tool); layout(); thumbs();
  if (E.fields.length) { toast(`${E.fields.length} fill-in field${E.fields.length > 1 ? 's' : ''} found. Click one to type.`); if (fill) setTimeout(() => { const pg = area.querySelector('.pe-page'); const top = [...(pg?.querySelectorAll('.ff') || [])].sort((x, y) => (parseFloat(x.style.top) - parseFloat(y.style.top)) || (parseFloat(x.style.left) - parseFloat(y.style.left)))[0]; top?.focus({ preventScroll: true }); }, 300); }
  else if (fill) { toast('This PDF has no fill-in boxes. Use More tools to type on it.', 6000); }
}
async function loadForm(bytes) {
  E.fields = []; E.vals = {};
  try {
    const P = await lib('pdflib'), d = await P.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    if (d.isEncrypted) return loadFormPdfjs();
    const pages = d.getPages(), refIdx = new Map(pages.map((pg, i) => [pg.ref.toString(), i])), annIdx = new Map();
    pages.forEach((pg, i) => { const an = pg.node.Annots(); if (an) for (let k = 0; k < an.size(); k++) { const r = an.get(k); if (r instanceof P.PDFRef) annIdx.set(r.toString(), i); } });
    for (const f of d.getForm().getFields()) {
      const kind = f instanceof P.PDFTextField ? 'text' : f instanceof P.PDFCheckBox ? 'check' : f instanceof P.PDFRadioGroup ? 'radio' : (f instanceof P.PDFDropdown || f instanceof P.PDFOptionList) ? 'drop' : null;
      if (!kind || f.isReadOnly()) continue;
      const name = f.getName(), opts = kind === 'radio' || kind === 'drop' ? f.getOptions() : [];
      const widgets = f.acroField.getWidgets().map((w, i) => {
        const r = w.getRectangle(), pr = w.P(), ref = d.context.getObjectRef(w.dict);
        const page = (pr && refIdx.get(pr.toString())) ?? (ref && annIdx.get(ref.toString()));
        return { page, rect: [r.x, r.y, r.x + r.width, r.y + r.height], on: opts[i] };
      }).filter(w => w.page != null);
      if (!widgets.length) continue;
      const al = kind === 'text' ? f.getAlignment?.() : 0;
      E.fields.push({ name, kind, options: opts.map(o => ({ v: o, t: o })), widgets, multi: kind === 'text' && f.isMultiline(), max: kind === 'text' ? f.getMaxLength() : undefined, comb: kind === 'text' && !!f.isCombed?.(), align: al || 0 });
      E.vals[name] = kind === 'text' ? (f.getText() || '') : kind === 'check' ? f.isChecked() : kind === 'radio' ? (f.getSelected() || '') : (f.getSelected()[0] || '');
    }
  } catch (e) { console.warn('form', e); }
}
/* Restricted (owner-password) PDFs: pdf-lib can't decrypt them, but PDF.js can,
   the same way Chrome's viewer does. Read fields from PDF.js widget annotations. */
async function loadFormPdfjs() {
  E.restricted = true;
  const perms = await E.pdf.getPermissions().catch(() => null), F = (await pdfjs()).PermissionFlag || { PRINT: 4, MODIFY_ANNOTATIONS: 32, FILL_INTERACTIVE_FORMS: 256 };
  E.perms = perms;
  const can = f => !perms || perms.includes(f);
  E.canFill = can(F.FILL_INTERACTIVE_FORMS) || can(F.MODIFY_ANNOTATIONS);
  E.canPrint = can(F.PRINT);
  if (!E.canFill && !E.canPrint) { E.locked = true; return; }
  const byName = new Map();
  for (let i = 0; i < E.pdf.numPages; i++) {
    let anns; try { anns = await (await E.pdf.getPage(i + 1)).getAnnotations(); } catch { continue; }
    for (const a of anns) {
      if (a.subtype !== 'Widget' || a.readOnly || a.hidden || a.pushButton || !a.fieldName) continue;
      const kind = a.fieldType === 'Tx' ? 'text' : a.fieldType === 'Btn' ? (a.radioButton ? 'radio' : a.checkBox ? 'check' : null) : a.fieldType === 'Ch' ? 'drop' : null;
      if (!kind || (kind === 'drop' && a.multiSelect)) continue;
      let f = byName.get(a.fieldName);
      if (!f) {
        f = { name: a.fieldName, kind, widgets: [], multi: !!a.multiLine, max: a.maxLen || undefined, comb: !!a.comb && a.maxLen > 0, align: a.textAlignment || 0,
          fs: a.defaultAppearanceData?.fontSize || 0, options: (a.options || []).map(o => ({ v: o.exportValue, t: o.displayValue ?? o.exportValue })), tip: a.alternativeText || '' };
        byName.set(a.fieldName, f); E.fields.push(f);
        const fv = a.fieldValue;
        E.vals[f.name] = kind === 'text' ? (fv ?? '') : kind === 'check' ? (fv != null && fv !== 'Off' && fv === a.exportValue) : kind === 'radio' ? (fv && fv !== 'Off' ? fv : '') : (Array.isArray(fv) ? fv[0] || '' : fv || '');
      }
      f.widgets.push({ page: i, rect: a.rect, on: kind === 'radio' ? a.buttonValue : kind === 'check' ? a.exportValue : undefined, id: a.id });
    }
  }
  if (!E.canFill) E.fields = [];
}
const PE_SUB = $('pe-sub').textContent;
function setFillUI(on) {
  $('pe-app').classList.toggle('fill', on);
  $('pe-h1').textContent = on ? 'Fill PDF form' : 'PDF editor';
  $('pe-sub').textContent = on ? 'Click a box and type. Tab moves to the next box. Save when you’re done.' : PE_SUB;
}
async function closeEditor() {
  if (E.objs.length && !await confirmBox('Close this PDF?', 'Your changes that haven’t been saved will be lost.', 'Close')) return;
  resetE(); setFillUI(false); area.innerHTML = ''; $('pe-thlist').innerHTML = ''; $('pe-app').hidden = true; $('pe-empty').hidden = false;
}
dropZone($('pe-file'), ([f]) => f && openEditor(f));
dropZone($('fl-file'), async ([f]) => { if (!f) return; location.hash = 'pdf-editor'; await openEditor(f, 'select', true); });
dropZone($('rd-file'), async ([f]) => { if (!f) return; location.hash = 'pdf-editor'; await openEditor(f, 'rd'); });

/* ----- layout & painting ----- */
let io = null, thio = null, lastW = 0;
function scaleOf(p) { const [dw] = dims(p), fit = Math.min(Math.max(280, area.clientWidth - 30), 900); return fit / dw * E.zoom; }
function layout() {
  io?.disconnect(); lastW = area.clientWidth;
  io = new IntersectionObserver(es => es.forEach(x => { if (x.isIntersecting) paint(x.target); }), { root: area, rootMargin: '800px 0px' });
  area.innerHTML = E.pages.map((p, i) => { const s = scaleOf(p), [dw, dh] = dims(p); return `<div class="pe-page" data-pid="${p.id}" data-s="${s}" style="width:${dw * s}px;height:${dh * s}px"><canvas></canvas><div class="pe-ov"></div><div class="pe-ff"></div><span class="pe-num">${i + 1} / ${E.pages.length}</span></div>`; }).join('');
  area.querySelectorAll('.pe-page').forEach(el => { io.observe(el); drawFields(el); drawObjs(el.dataset.pid); });
  $('pe-zoomv').textContent = Math.round(E.zoom * 100) + '%';
}
async function paint(el) {
  const p = ent(el.dataset.pid); if (!p) return;
  const s = +el.dataset.s, key = s + ':' + tot(p); if (el.dataset.painted === key) return; el.dataset.painted = key;
  const c = el.querySelector('canvas'), dpr = Math.min(2, devicePixelRatio || 1);
  if (p.src === 'blank') { const [dw, dh] = dims(p); c.width = dw * s * dpr; c.height = dh * s * dpr; const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); return; }
  try { const pg = await srcPdf(p).getPage(p.idx + 1), tmp = document.createElement('canvas'); await renderTo(pg, s * dpr, tot(p), tmp); c.width = tmp.width; c.height = tmp.height; c.getContext('2d').drawImage(tmp, 0, 0); tmp.width = 0; }
  catch { el.dataset.painted = ''; }
}
function drawFields(el) {
  const p = ent(el.dataset.pid), box = el.querySelector('.pe-ff'), s = +el.dataset.s; box.innerHTML = '';
  if (p.src !== 'main') return;
  for (const f of E.fields) for (const w of f.widgets) {
    if (w.page !== p.idx) continue;
    const a = toDisp(p, w.rect[0], w.rect[1]), b = toDisp(p, w.rect[2], w.rect[3]);
    const x = Math.min(a[0], b[0]) * s, y = Math.min(a[1], b[1]) * s, wd = Math.abs(a[0] - b[0]) * s, ht = Math.abs(a[1] - b[1]) * s;
    let e;
    if (f.kind === 'text') { e = document.createElement(f.multi ? 'textarea' : 'input'); e.value = E.vals[f.name] ?? ''; if (f.max) e.maxLength = f.max; }
    else if (f.kind === 'check' && E.restricted) { e = document.createElement('input'); e.type = 'checkbox'; e.checked = !!E.vals[f.name]; }
    else if (f.kind === 'check') { e = document.createElement('input'); e.type = 'checkbox'; e.checked = !!E.vals[f.name]; }
    else if (f.kind === 'radio') { e = document.createElement('input'); e.type = 'radio'; e.name = 'pe-r-' + f.name; e.value = w.on ?? ''; e.checked = E.vals[f.name] === w.on; }
    else { e = document.createElement('select'); e.innerHTML = [{ v: '', t: '' }, ...f.options].map(o => `<option value="${esc(o.v)}" ${o.v === E.vals[f.name] ? 'selected' : ''}>${esc(o.t)}</option>`).join(''); }
    const label = niceName(f);
    e.className = 'ff ff-' + f.kind; e.dataset.field = f.name; e.title = label; e.setAttribute('aria-label', label); e.autocomplete = 'off';
    let fs = f.fs ? f.fs * s : Math.min(ht * 0.62, 13 * s); fs = Math.max(8, Math.min(fs, ht * 0.85 || fs));
    Object.assign(e.style, { left: x + 'px', top: y + 'px', width: wd + 'px', height: ht + 'px', fontSize: fs + 'px' });
    if (f.kind === 'text') {
      e.style.textAlign = ['left', 'center', 'right'][f.align] || 'left';
      if (f.comb && f.max && !f.multi) {
        const cell = wd / f.max, cw = 0.6 * fs;
        Object.assign(e.style, { fontFamily: '"Courier New", Courier, monospace', letterSpacing: Math.max(0, cell - cw) + 'px', paddingLeft: Math.max(0, (cell - cw) / 2) + 'px', paddingRight: 0, textAlign: 'left' });
      }
    }
    box.appendChild(e);
  }
}
function niceName(f) {
  if (f.tip) return f.tip.replace(/\s+/g, ' ').trim().slice(0, 140);
  const last = f.name.split('.').pop().replace(/\[\d+\]$/, '');
  return last.replace(/^Pt\d+Line\w*?_/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2') || f.name;
}
area.addEventListener('input', e => setVal(e.target));
area.addEventListener('change', e => setVal(e.target));
function setVal(t) {
  const name = t.dataset?.field; if (name == null) return;
  const v = t.type === 'checkbox' ? t.checked : t.type === 'radio' ? (t.checked ? t.value : E.vals[name]) : t.value;
  E.vals[name] = v;
  area.querySelectorAll('.ff').forEach(o => { if (o === t || o.dataset.field !== name) return; if (o.type === 'checkbox') o.checked = !!v; else if (o.type === 'radio') o.checked = o.value === v; else o.value = v; });
}

/* ----- objects ----- */
function objHtml(o, s) {
  const sel = E.sel === o.id ? ' sel' : '', id = `data-oid="${o.id}"`;
  const box = `left:${o.x * s}px;top:${o.y * s}px;width:${o.w * s}px;height:${o.h * s}px`;
  const h = sel ? '<i class="h" aria-hidden="true"></i>' : '';
  if (o.type === 'text') { const [ff] = FONTS[o.font] || FONTS.Helvetica; return `<div class="ob text${sel}" ${id} style="left:${o.x * s}px;top:${o.y * s}px;font:${o.bold ? 700 : 400} ${o.size * s}px/1.2 ${ff};color:${esc(o.color)}">${esc(o.text) || '&#8203;'}</div>`; }
  if (o.type === 'img' || o.type === 'sig') return `<div class="ob img${sel}" ${id} style="${box}"><img src="${E.imgs[o.img]?.url || ''}" alt="" draggable="false">${h}</div>`;
  if (o.type === 'hl') return `<div class="ob hl${sel}" ${id} style="${box};background:${esc(o.color)}">${h}</div>`;
  if (o.type === 'wo' || o.type === 'rd') return `<div class="ob ${o.type}${sel}" ${id} style="${box}" title="${o.type === 'rd' ? 'Redaction' : 'White out'}">${h}</div>`;
  if (o.type === 'ink') {
    const xs = o.pts.map(q => q[0]), ys = o.pts.map(q => q[1]), pad = o.w + 2, x = Math.min(...xs) - pad, y = Math.min(...ys) - pad, w = Math.max(...xs) - x + pad, hh = Math.max(...ys) - y + pad;
    return `<svg class="ob ink${sel}" ${id} style="left:${x * s}px;top:${y * s}px;width:${w * s}px;height:${hh * s}px" viewBox="${x} ${y} ${w} ${hh}"><polyline points="${o.pts.map(q => q.join(',')).join(' ')}" fill="none" stroke="${esc(o.color)}" stroke-width="${o.w}" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
  }
  return '';
}
function drawObjs(pid) {
  const el = area.querySelector(`.pe-page[data-pid="${pid}"]`); if (!el) return;
  const ov = el.querySelector('.pe-ov'), s = +el.dataset.s;
  const ed = ov.querySelector('.ob.editing'); if (ed) { ed.blur(); if (!ed.isConnected) return; }
  ov.innerHTML = E.objs.filter(o => o.pg === pid).map(o => objHtml(o, s)).join('');
  ov.querySelectorAll('.ob.text').forEach(t => { const o = obj(t.dataset.oid); if (o) { o.w = t.offsetWidth / s; o.h = t.offsetHeight / s; } });
}
function select(id) {
  const prev = E.sel && obj(E.sel); E.sel = id;
  if (prev && prev.id !== id) drawObjs(prev.pg);
  const o = id && obj(id); if (o) drawObjs(o.pg);
  renderProps();
}
function delSel() { const o = E.sel && obj(E.sel); if (!o) return; snap(); E.objs = E.objs.filter(q => q !== o); E.sel = null; drawObjs(o.pg); renderProps(); }
function editText(o) {
  const el = area.querySelector(`.ob[data-oid="${o.id}"]`); if (!el) return;
  E.editing = o.id; E.sel = o.id;
  try { el.contentEditable = 'plaintext-only'; } catch { el.contentEditable = 'true'; }
  if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
  el.classList.add('editing', 'sel'); el.focus();
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(false); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(r);
  const s = +(el.closest('.pe-page')?.dataset.s || 1);
  const inp = () => { o.text = el.innerText.replace(/\u200b/g, '').replace(/\n$/, ''); o.w = el.offsetWidth / s; o.h = el.offsetHeight / s; };
  const kd = ev => { if (ev.key === 'Escape') { ev.preventDefault(); el.blur(); } ev.stopPropagation(); };
  const done = () => {
    el.removeEventListener('input', inp); el.removeEventListener('blur', done); el.removeEventListener('keydown', kd);
    E.editing = null; el.classList.remove('editing'); el.contentEditable = 'false'; inp();
    if (!o.text.trim()) { E.objs = E.objs.filter(q => q !== o); E.sel = null; }
    drawObjs(o.pg); renderProps();
  };
  el.addEventListener('input', inp); el.addEventListener('blur', done); el.addEventListener('keydown', kd);
}

/* ----- pointer interaction on pages ----- */
area.addEventListener('pointerdown', e => {
  if (e.button > 0) return;
  const pgEl = e.target.closest('.pe-page'); if (!pgEl || e.target.closest('.ff')) return;
  const p = ent(pgEl.dataset.pid), s = +pgEl.dataset.s, R = pgEl.getBoundingClientRect();
  E.cur = p.id; markCurThumb();
  const at = ev => [(ev.clientX - R.left) / s, (ev.clientY - R.top) / s];
  const [x0, y0] = at(e), obEl = e.target.closest('.ob'), o = obEl && obj(obEl.dataset.oid), t = E.tool;
  if (o && o.id === E.editing) return;
  if (E.editing) { e.preventDefault(); area.querySelector('.ob.editing')?.blur(); return; }
  const drag = (move, end) => {
    const mv = ev => move(at(ev));
    const up = ev => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); end?.(at(ev)); };
    addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up);
  };
  if (t === 'draw') {
    e.preventDefault(); snap();
    const n = { id: uid(), pg: p.id, type: 'ink', pts: [[x0, y0]], color: props.ink, w: props.inkW }; E.objs.push(n); drawObjs(p.id);
    drag(([x, y]) => { const l = n.pts.at(-1); if (Math.hypot(x - l[0], y - l[1]) > 0.8) { n.pts.push([x, y]); drawObjs(p.id); } }, () => { if (n.pts.length < 2) n.pts.push([x0 + 0.2, y0 + 0.2]); drawObjs(p.id); });
    return;
  }
  if (t === 'hl' || t === 'wo' || t === 'rd') {
    e.preventDefault(); snap();
    const n = { id: uid(), pg: p.id, type: t, x: x0, y: y0, w: 0, h: 0, color: t === 'hl' ? props.hl : undefined }; E.objs.push(n);
    drag(([x, y]) => { n.x = Math.min(x, x0); n.y = Math.min(y, y0); n.w = Math.abs(x - x0); n.h = Math.abs(y - y0); drawObjs(p.id); },
      () => { if (n.w < 2 || n.h < 2) { E.objs = E.objs.filter(q => q !== n); E.hist.pop(); } drawObjs(p.id); });
    return;
  }
  if ((t === 'text' || t === 'check') && !(o && o.type === 'text')) {
    e.preventDefault(); snap();
    const size = t === 'check' ? Math.max(props.size, 14) : props.size;
    const n = t === 'check'
      ? { id: uid(), pg: p.id, type: 'text', x: x0 - size * 0.45, y: y0 - size * 0.62, text: props.mark, size, font: 'Check', bold: false, color: props.color }
      : { id: uid(), pg: p.id, type: 'text', x: x0, y: y0 - size * 0.62, text: '', size, font: props.font, bold: props.bold, color: props.color };
    E.objs.push(n); E.sel = n.id; drawObjs(p.id); renderProps();
    if (t === 'text') editText(n);
    return;
  }
  if ((t === 'sign' || t === 'image') && !o) {
    const im = t === 'sign' ? E.sig : E.pendingImg;
    if (!im) { if (t === 'sign') sigDialog(); else $('pe-imgfile').click(); return; }
    e.preventDefault(); snap();
    const m = E.imgs[im], w = t === 'sign' ? 150 : Math.min(240, m.w * 0.75), h = w * m.h / m.w;
    const n = { id: uid(), pg: p.id, type: t === 'sign' ? 'sig' : 'img', img: im, x: x0 - w / 2, y: y0 - h / 2, w, h }; E.objs.push(n);
    if (t === 'image') E.pendingImg = null;
    setTool('select'); select(n.id);
    return;
  }
  if (!o) { select(null); return; }
  e.preventDefault(); select(o.id);
  const handle = e.target.classList.contains('h'), st = JSON.parse(JSON.stringify(o)); let moved = false; snap();
  drag(([x, y]) => {
    const dx = x - x0, dy = y - y0; if (!moved && Math.abs(dx) + Math.abs(dy) < 1) return; moved = true;
    if (handle) { o.w = Math.max(6, st.w + dx); o.h = (o.type === 'img' || o.type === 'sig') ? o.w * st.h / st.w : Math.max(3, st.h + dy); }
    else if (o.type === 'ink') o.pts = st.pts.map(([a, b]) => [a + dx, b + dy]);
    else { o.x = st.x + dx; o.y = st.y + dy; }
    drawObjs(p.id);
  }, () => { if (!moved) E.hist.pop(); });
});
area.addEventListener('dblclick', e => { const ob = e.target.closest('.ob.text'); if (ob) { const o = obj(ob.dataset.oid); if (o && o.font !== 'Check') { snap(); editText(o); } } });
document.addEventListener('keydown', e => {
  if (location.hash.slice(1) !== 'pdf-editor' || !E.pdf || $('dlg').open) return;
  if (E.editing || e.target.closest?.('input,textarea,select,[contenteditable]')) return;
  if ((e.key === 'Delete' || e.key === 'Backspace') && E.sel) { e.preventDefault(); delSel(); }
  else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); undo(); }
  else if (e.key === 'Escape') select(null);
  else if (E.sel && e.key.startsWith('Arrow')) { const o = obj(E.sel); if (!o || o.type === 'ink') return; e.preventDefault(); const d = e.shiftKey ? 10 : 1; snap(); if (e.key === 'ArrowLeft') o.x -= d; if (e.key === 'ArrowRight') o.x += d; if (e.key === 'ArrowUp') o.y -= d; if (e.key === 'ArrowDown') o.y += d; drawObjs(o.pg); }
});

/* ----- toolbar & properties ----- */
$('pe-tools').innerHTML = TOOLS.map(([k, l, d]) => `<button type="button" data-petool="${k}" aria-pressed="false"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>${l}</button>`).join('');
function setTool(t) {
  E.tool = t; area.dataset.tool = t;
  document.querySelectorAll('[data-petool]').forEach(b => b.setAttribute('aria-pressed', b.dataset.petool === t));
  $('pe-find').hidden = t !== 'rd';
  if (t !== 'select') select(null); else renderProps();
}
function renderProps() {
  const o = E.sel && obj(E.sel), k = o ? kindOf(o) : E.tool, keys = TYPEKEYS[k] || [];
  const val = key => o && keys.includes(key) ? o[PMAP[key]] : props[key];
  const sw = (key, list) => list.map(c => `<button type="button" class="sw" data-pp="${key}" data-v="${c}" style="background:${c}" aria-label="Color" aria-pressed="${val(key) === c}"></button>`).join('');
  const parts = [];
  const tips = { select: 'Click to select, drag to move. Double-click text to edit. Delete removes.', text: 'Click anywhere on a page to type.', check: 'Click to stamp a mark.', sign: E.sig ? 'Click a page to place your signature.' : '', image: E.pendingImg ? 'Click a page to place the image.' : 'Choose an image, then click a page.', draw: 'Drag to draw.', hl: 'Drag over text to highlight it.', wo: 'Drag to cover content with white, then type over it.', rd: 'Drag boxes over anything to hide, or search below.' };
  if (keys.includes('font')) parts.push(`<select data-pp="font" aria-label="Font">${['Helvetica', 'Times', 'Courier'].map(f => `<option ${val('font') === f ? 'selected' : ''}>${f}</option>`).join('')}</select>`);
  if (keys.includes('size')) parts.push(`<select data-pp="size" aria-label="Size">${[8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48].map(n => `<option value="${n}" ${Math.round(val('size')) === n ? 'selected' : ''}>${n} pt</option>`).join('')}</select>`);
  if (keys.includes('bold')) parts.push(`<button type="button" class="chip" data-pp="bold" data-v="${!val('bold')}" aria-pressed="${!!val('bold')}" style="font-weight:700">B</button>`);
  if (keys.includes('mark')) parts.push(MARKS.map(m => `<button type="button" class="chip" data-pp="mark" data-v="${m}" aria-pressed="${val('mark') === m}">${m}</button>`).join(''));
  if (keys.includes('color')) parts.push(sw('color', COLORS));
  if (keys.includes('ink')) parts.push(sw('ink', COLORS), `<select data-pp="inkW" aria-label="Line width">${[1, 2, 3, 5, 8].map(n => `<option value="${n}" ${val('inkW') === n ? 'selected' : ''}>${n} pt line</option>`).join('')}</select>`);
  if (keys.includes('hl')) parts.push(sw('hl', HLS));
  if (k === 'sign' || (o && o.type === 'sig')) parts.push(`<button type="button" class="b sm ghost" data-act="pe-sig">${E.sig ? 'Change signature' : 'Create signature'}</button>`);
  if (k === 'image') parts.push(`<button type="button" class="b sm ghost" data-act="pe-pickimg">Choose image</button>`);
  if (o) parts.push(`<span class="fill"></span>${o.type === 'text' && o.font !== 'Check' ? '<button type="button" class="b sm ghost" data-act="pe-edittext">Edit text</button>' : ''}<button type="button" class="b sm ghost" data-act="pe-del">Delete</button>`);
  else if (tips[k]) parts.push(`<span class="small muted">${tips[k]}</span>`);
  if (!o && E.fields.length && k === 'select') parts.push(`<span class="small muted">· ${E.fields.length} form field${E.fields.length > 1 ? 's' : ''} to fill</span>`);
  $('pe-props').innerHTML = parts.join('');
}
function setProp(key, v) {
  if (key === 'size' || key === 'inkW') v = +v; if (key === 'bold') v = v === true || v === 'true';
  props[key] = v; ls.set('pe.props', props);
  const o = E.sel && obj(E.sel);
  if (o && (TYPEKEYS[kindOf(o)] || []).includes(key)) { snap(); o[PMAP[key]] = v; drawObjs(o.pg); }
  renderProps();
}
$('pe-props').addEventListener('click', e => { const b = e.target.closest('button[data-pp]'); if (b) setProp(b.dataset.pp, b.dataset.v); });
$('pe-props').addEventListener('change', e => { const s = e.target.closest('select[data-pp]'); if (s) setProp(s.dataset.pp, s.value); });

/* ----- images & signatures ----- */
async function addImage(src, isFile) {
  const url = isFile ? URL.createObjectURL(src) : src;
  try {
    const im = new Image(); im.src = url; await im.decode();
    let w = im.naturalWidth, h = im.naturalHeight; const k = Math.min(1, 1800 / Math.max(w, h)); w = Math.max(1, Math.round(w * k)); h = Math.max(1, Math.round(h * k));
    const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(im, 0, 0, w, h);
    const jpg = isFile && /jpe?g/i.test(src.type), id = uid();
    E.imgs[id] = { url: c.toDataURL(jpg ? 'image/jpeg' : 'image/png', 0.9), type: jpg ? 'jpg' : 'png', w, h };
    return id;
  } catch { toast('Couldn’t read that image.'); return null; }
  finally { if (isFile) URL.revokeObjectURL(url); }
}
$('pe-imgfile').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; if (!f) return; const id = await addImage(f, true); if (id) { E.pendingImg = id; setTool('image'); toast('Now click a page to place the image.'); } });
const SIGFONTS = ['Dancing Script', 'Great Vibes', 'Caveat'];
let sigs = ls.get('pe.sigs', []);
function trim(c) {
  const w = c.width, h = c.height, d = c.getContext('2d').getImageData(0, 0, w, h).data; let a = w, b = h, cc = -1, dd = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 12) { if (x < a) a = x; if (x > cc) cc = x; if (y < b) b = y; if (y > dd) dd = y; }
  if (cc < 0) return null;
  const o = document.createElement('canvas'); o.width = cc - a + 9; o.height = dd - b + 9; o.getContext('2d').drawImage(c, a - 4, b - 4, o.width, o.height, 0, 0, o.width, o.height); return o;
}
async function sigDialog() {
  let mode = 'draw', font = 0, up = null, chosen = null;
  const body = `<div class="chips"><button type="button" class="chip" data-sg="draw" aria-pressed="true">Draw</button><button type="button" class="chip" data-sg="type" aria-pressed="false">Type</button><button type="button" class="chip" data-sg="upload" aria-pressed="false">Upload</button></div>
    <div id="sg-draw" style="margin-top:12px"><canvas id="sg-pad" width="900" height="300" class="sgpad" aria-label="Signature pad"></canvas><div class="row" style="margin-top:6px"><span class="tiny muted fill">Sign with your mouse, finger or stylus.</span><button type="button" class="b sm ghost" id="sg-clear">Clear</button></div></div>
    <div id="sg-type" hidden style="margin-top:12px"><input id="sg-name" type="text" placeholder="Type your name" aria-label="Your name"><div class="chips" style="margin-top:8px">${SIGFONTS.map((f, i) => `<button type="button" class="chip" data-sgf="${i}" aria-pressed="${i === 0}" style="font-family:'${f}',cursive;font-size:22px">Signature</button>`).join('')}</div></div>
    <div id="sg-up" hidden style="margin-top:12px"><input id="sg-file" type="file" accept="image/png,image/jpeg,image/webp" aria-label="Signature image"><p class="tiny muted">A photo of your signature on white paper works. The white background is removed.</p></div>
    ${sigs.length ? `<p class="small" style="margin:14px 0 6px"><b>Saved signatures</b></p><div class="row">${sigs.map((s, i) => `<button type="button" class="sgsaved" data-sgs="${i}"><img src="${s}" alt="Saved signature ${i + 1}"></button>`).join('')}<button type="button" class="b sm ghost" id="sg-forget">Forget saved</button></div>` : ''}
    <label class="check"><input type="checkbox" id="sg-keep" checked> Remember on this device</label>`;
  const url = await dialog({ title: 'Your signature', ok: 'Use signature', wide: true, body, onOpen: {
    init: d => {
      const pad = $('sg-pad'), x = pad.getContext('2d'); x.lineWidth = 5; x.lineCap = x.lineJoin = 'round'; x.strokeStyle = '#111';
      let down = false;
      const pt = ev => { const r = pad.getBoundingClientRect(); return [(ev.clientX - r.left) * pad.width / r.width, (ev.clientY - r.top) * pad.height / r.height]; };
      pad.onpointerdown = ev => { down = true; pad.setPointerCapture(ev.pointerId); const [a, b] = pt(ev); x.beginPath(); x.moveTo(a, b); x.lineTo(a + 0.1, b + 0.1); x.stroke(); };
      pad.onpointermove = ev => { if (!down) return; const [a, b] = pt(ev); x.lineTo(a, b); x.stroke(); };
      pad.onpointerup = pad.onpointercancel = () => { down = false; };
      $('sg-clear').onclick = () => x.clearRect(0, 0, pad.width, pad.height);
      d.querySelectorAll('[data-sg]').forEach(b => b.onclick = () => { mode = b.dataset.sg; d.querySelectorAll('[data-sg]').forEach(z => z.setAttribute('aria-pressed', z === b)); $('sg-draw').hidden = mode !== 'draw'; $('sg-type').hidden = mode !== 'type'; $('sg-up').hidden = mode !== 'upload'; });
      d.querySelectorAll('[data-sgf]').forEach(b => b.onclick = () => { font = +b.dataset.sgf; d.querySelectorAll('[data-sgf]').forEach(z => z.setAttribute('aria-pressed', z === b)); });
      d.querySelectorAll('[data-sgs]').forEach(b => b.onclick = () => { chosen = sigs[+b.dataset.sgs]; $('dlg-ok').click(); });
      $('sg-forget')?.addEventListener('click', () => { sigs = []; ls.set('pe.sigs', sigs); $('sg-forget').parentElement.previousElementSibling.remove(); $('sg-forget').parentElement.remove(); });
      $('sg-file').onchange = async () => {
        const f = $('sg-file').files[0]; if (!f) return; const u = URL.createObjectURL(f);
        try { const im = new Image(); im.src = u; await im.decode(); const k = Math.min(1, 900 / im.naturalWidth); const c = document.createElement('canvas'); c.width = im.naturalWidth * k; c.height = im.naturalHeight * k; const cx = c.getContext('2d'); cx.drawImage(im, 0, 0, c.width, c.height); const id = cx.getImageData(0, 0, c.width, c.height), px = id.data; for (let i = 0; i < px.length; i += 4) { const l = (px[i] + px[i + 1] + px[i + 2]) / 3; if (l > 200) px[i + 3] = 0; else if (l > 140) px[i + 3] = Math.round((200 - l) / 60 * 255); } cx.putImageData(id, 0, 0); up = c; }
        catch { toast('Couldn’t read that image.'); } finally { URL.revokeObjectURL(u); }
      };
    },
    validate: () => {
      if (chosen) return chosen;
      let c;
      if (mode === 'draw') c = trim($('sg-pad'));
      else if (mode === 'upload') c = up && trim(up);
      else {
        const name = $('sg-name').value.trim(); if (!name) { toast('Type your name.'); return false; }
        const t = document.createElement('canvas'); t.width = 1400; t.height = 260; const x = t.getContext('2d'); x.fillStyle = '#111'; x.font = `120px "${SIGFONTS[font]}", cursive`; x.textBaseline = 'middle'; x.fillText(name, 20, 130); c = trim(t);
      }
      if (!c) { toast(mode === 'draw' ? 'Draw your signature first.' : 'Add a signature first.'); return false; }
      const u = c.toDataURL('image/png');
      if ($('sg-keep').checked && !sigs.includes(u)) { sigs = [u, ...sigs].slice(0, 4); ls.set('pe.sigs', sigs); }
      return u;
    }
  } });
  if (!url) return;
  const id = await addImage(url, false); if (!id) return;
  E.sig = id;
  const o = E.sel && obj(E.sel);
  if (o && o.type === 'sig') { snap(); const m = E.imgs[id]; o.img = id; o.h = o.w * m.h / m.w; drawObjs(o.pg); }
  else { setTool('sign'); toast('Click on the page where you want to sign.'); }
  renderProps();
}
document.addEventListener('mouseover', e => { if (e.target.closest?.('[data-sgf]')) SIGFONTS.forEach(f => document.fonts?.load(`40px "${f}"`)); }, { once: true });

/* ----- thumbnails & organizing ----- */
function thumbs() {
  thio?.disconnect();
  thio = new IntersectionObserver(es => es.forEach(x => { if (x.isIntersecting) paintThumb(x.target); }), { root: $('pe-thumbs'), rootMargin: '400px' });
  $('pe-thlist').innerHTML = E.pages.map((p, i) => `<li class="th${p.id === E.cur ? ' cur' : ''}" draggable="true" data-pid="${p.id}"><button type="button" class="thimg" data-pejump="${p.id}" aria-label="Go to page ${i + 1}"><canvas width="110" height="140"></canvas></button><span class="tiny">${i + 1}</span><span class="thb"><button type="button" class="ib" data-perot="${p.id}:-90" aria-label="Rotate page ${i + 1} left" title="Rotate left">↺</button><button type="button" class="ib" data-perot="${p.id}:90" aria-label="Rotate page ${i + 1} right" title="Rotate right">↻</button><button type="button" class="ib" data-pedup="${p.id}" aria-label="Duplicate page ${i + 1}" title="Duplicate">⧉</button><button type="button" class="ib" data-pedel="${p.id}" aria-label="Delete page ${i + 1}" title="Delete">✕</button></span></li>`).join('');
  $('pe-thlist').querySelectorAll('.th').forEach(li => thio.observe(li));
}
async function paintThumb(li) {
  const p = ent(li.dataset.pid), c = li.querySelector('canvas'); if (!p || li.dataset.painted) return; li.dataset.painted = 1;
  const [dw, dh] = dims(p), s = 110 / dw;
  if (p.src === 'blank') { c.width = 110; c.height = Math.round(dh * s); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); return; }
  try { const pg = await srcPdf(p).getPage(p.idx + 1), t = document.createElement('canvas'); await renderTo(pg, s * 1.5, tot(p), t); c.width = t.width; c.height = t.height; c.getContext('2d').drawImage(t, 0, 0); } catch {}
}
const markCurThumb = () => $('pe-thlist').querySelectorAll('.th').forEach(li => li.classList.toggle('cur', li.dataset.pid === E.cur));
function rotateEntry(p, d) {
  const old = { ...p }; p.rot = ((p.rot + d) % 360 + 360) % 360;
  const map = (x, y) => { const q = toPdf(old, x, y); return toDisp(p, q[0], q[1]); };
  E.objs.filter(o => o.pg === p.id).forEach(o => {
    if (o.type === 'ink') o.pts = o.pts.map(([x, y]) => map(x, y));
    else if (o.type === 'hl' || o.type === 'wo' || o.type === 'rd') { const a = map(o.x, o.y), b = map(o.x + o.w, o.y + o.h); o.x = Math.min(a[0], b[0]); o.y = Math.min(a[1], b[1]); o.w = Math.abs(a[0] - b[0]); o.h = Math.abs(a[1] - b[1]); }
    else { const c = map(o.x + o.w / 2, o.y + o.h / 2); o.x = c[0] - o.w / 2; o.y = c[1] - o.h / 2; }
  });
}
const curIndex = () => { const i = E.pages.findIndex(p => p.id === E.cur); return i < 0 ? E.pages.length - 1 : i; };
let thDrag = null;
const thl = $('pe-thlist');
thl.addEventListener('dragstart', e => { const li = e.target.closest('.th'); if (!li) return; thDrag = li.dataset.pid; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', thDrag); });
thl.addEventListener('dragover', e => { const li = e.target.closest('.th'); if (!thDrag || !li || li.dataset.pid === thDrag) return; e.preventDefault(); thl.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after')); const r = li.getBoundingClientRect(); li.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-before' : 'drop-after'); });
thl.addEventListener('dragend', () => { thDrag = null; thl.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after')); });
thl.addEventListener('drop', e => {
  e.preventDefault(); const li = thl.querySelector('.drop-before,.drop-after'); if (!li || !thDrag) return;
  const before = li.classList.contains('drop-before'), mv = ent(thDrag); snap();
  E.pages = E.pages.filter(p => p !== mv); let i = E.pages.findIndex(p => p.id === li.dataset.pid); if (!before) i++;
  E.pages.splice(i, 0, mv); thDrag = null; layout(); thumbs();
});
thl.addEventListener('click', async e => {
  let b;
  if ((b = e.target.closest('[data-pejump]'))) { E.cur = b.dataset.pejump; markCurThumb(); area.querySelector(`.pe-page[data-pid="${b.dataset.pejump}"]`)?.scrollIntoView({ block: 'start' }); return; }
  if ((b = e.target.closest('[data-perot]'))) { const [id, d] = b.dataset.perot.split(':'); snap(); rotateEntry(ent(id), +d); layout(); thumbs(); return; }
  if ((b = e.target.closest('[data-pedup]'))) { const p = ent(b.dataset.pedup); snap(); const n = { ...structuredClone(p), id: uid() }; E.pages.splice(E.pages.indexOf(p) + 1, 0, n); E.objs.filter(o => o.pg === p.id).forEach(o => E.objs.push({ ...structuredClone(o), id: uid(), pg: n.id })); layout(); thumbs(); return; }
  if ((b = e.target.closest('[data-pedel]'))) { if (E.pages.length < 2) return toast('A PDF needs at least one page.'); const p = ent(b.dataset.pedel); snap(); E.pages = E.pages.filter(q => q !== p); E.objs = E.objs.filter(o => o.pg !== p.id); layout(); thumbs(); toast('Page deleted. Undo brings it back.'); }
});
$('pe-addfile').addEventListener('change', async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!isPdf(f)) return;
  const bytes = await u8(f); let pdf; try { pdf = await openPdfjs(bytes, f.name); } catch { return toast('Couldn’t open that PDF.'); }
  try { const P = await lib('pdflib'); if ((await P.PDFDocument.load(bytes, { ignoreEncryption: true })).isEncrypted) return toast('That PDF is locked. Unlock it first.'); } catch { return toast('Couldn’t open that PDF.'); }
  const xid = uid(); E.extra[xid] = { bytes, pdf }; snap();
  const at = curIndex() + 1, add = [];
  for (let i = 0; i < pdf.numPages; i++) { const pg = await pdf.getPage(i + 1); add.push({ id: uid(), src: xid, idx: i, base: pg.rotate, rot: 0, view: [...pg.view] }); }
  E.pages.splice(at, 0, ...add); layout(); thumbs(); toast(`Added ${add.length} page${add.length > 1 ? 's' : ''}.`);
});

/* ----- find & redact ----- */
async function findRedact(kind) {
  if (kind === 'clear') { if (!E.objs.some(o => o.type === 'rd')) return; snap(); E.objs = E.objs.filter(o => o.type !== 'rd'); E.pages.forEach(p => drawObjs(p.id)); return; }
  let re; const q = $('pe-q').value.trim();
  if (kind === 'email') re = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
  else if (kind === 'phone') re = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
  else if (kind === 'id') re = /\b\d{3}-\d{2}-\d{4}\b|\b[A-Z]{0,2}\d{6,}\b/g;
  else { if (!q) return toast('Type a word or phrase to find.'); re = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'); }
  snap(); let n = 0; const mctx = document.createElement('canvas').getContext('2d'); mctx.font = '100px Helvetica, Arial, sans-serif';
  for (const p of E.pages) {
    if (p.src === 'blank') continue;
    const tc = await (await srcPdf(p).getPage(p.idx + 1)).getTextContent();
    for (const it of tc.items) {
      if (!it.str) continue;
      const tr = it.transform, fs = Math.hypot(tr[2], tr[3]) || it.height || 10, horiz = Math.abs(tr[1]) < 1e-3 && Math.abs(tr[2]) < 1e-3;
      for (const m of it.str.matchAll(re)) {
        if (!m[0]) continue;
        let x1 = tr[4], x2 = tr[4] + (it.width || fs);
        if (horiz) { const k = it.width / (mctx.measureText(it.str).width || 1); x1 = tr[4] + mctx.measureText(it.str.slice(0, m.index)).width * k; x2 = tr[4] + mctx.measureText(it.str.slice(0, m.index + m[0].length)).width * k; }
        const a = toDisp(p, x1, tr[5] - fs * 0.25), b = toDisp(p, x2, tr[5] + fs * 0.92);
        E.objs.push({ id: uid(), pg: p.id, type: 'rd', x: Math.min(a[0], b[0]) - 2, y: Math.min(a[1], b[1]) - 1, w: Math.abs(a[0] - b[0]) + 4, h: Math.abs(a[1] - b[1]) + 2 }); n++;
      }
    }
  }
  if (!n) { E.hist.pop(); toast('No matches found. Scanned pages have no text to search; drag boxes instead.'); }
  else { E.pages.forEach(p => drawObjs(p.id)); toast(`Marked ${n} spot${n > 1 ? 's' : ''} for redaction. Check them, then Save PDF.`); }
}

/* ----- saving ----- */
const FKEY = o => o.font === 'Check' ? 'ZapfDingbats' : o.font === 'Times' ? (o.bold ? 'TimesRomanBold' : 'TimesRoman') : o.font === 'Courier' ? (o.bold ? 'CourierBold' : 'Courier') : (o.bold ? 'HelveticaBold' : 'Helvetica');
const encodable = (s, f) => Array.from(s).map(ch => { try { f.encodeText(ch); return ch; } catch { return '?'; } }).join('');
async function build(v) {
  const P = await lib('pdflib');
  const doc = await P.PDFDocument.load(E.bytes, { ignoreEncryption: true });
  if (doc.isEncrypted) throw new Error('This PDF is locked.');
  const hasRd = E.objs.some(o => o.type === 'rd');
  let needApp = false;
  if (E.fields.length) {
    const form = doc.getForm();
    for (const f of E.fields) {
      try {
        const fld = form.getField(f.name), val = E.vals[f.name];
        if (fld instanceof P.PDFTextField) fld.setText(val ? String(val) : undefined);
        else if (fld instanceof P.PDFCheckBox) val ? fld.check() : fld.uncheck();
        else if (fld instanceof P.PDFRadioGroup) { if (val) fld.select(val); }
        else if (fld instanceof P.PDFDropdown || fld instanceof P.PDFOptionList) { if (val) fld.select(val); else fld.clear(); }
      } catch (e) { console.warn('field', f.name, e); }
    }
    try { form.updateFieldAppearances(); } catch (e) { needApp = true; console.warn(e); }
    if (needApp) form.acroForm.dict.set(P.PDFName.of('NeedAppearances'), P.PDFBool.True);
    else if (v.flat || hasRd) { try { form.flatten(); } catch (e) { console.warn(e); } }
  }
  /* assemble pages in the new order */
  const orig = doc.getPages(), used = new Set(), extras = {}, final = [];
  for (const p of E.pages) {
    let pg;
    if (p.src === 'main') { if (!used.has(p.idx)) { pg = orig[p.idx]; used.add(p.idx); } else [pg] = await doc.copyPages(doc, [p.idx]); }
    else if (p.src === 'blank') { pg = doc.addPage([p.view[2] - p.view[0], p.view[3] - p.view[1]]); doc.removePage(doc.getPageCount() - 1); }
    else { extras[p.src] ||= await P.PDFDocument.load(E.extra[p.src].bytes, { ignoreEncryption: true }); [pg] = await doc.copyPages(extras[p.src], [p.idx]); }
    final.push([p, pg]);
  }
  for (let i = doc.getPageCount() - 1; i >= 0; i--) doc.removePage(i);
  final.forEach(([, pg], i) => doc.insertPage(i, pg));
  /* draw additions */
  const fonts = {}, font = async k => fonts[k] ||= await doc.embedFont(P.StandardFonts[k]);
  const imgs = {}, embed = async id => imgs[id] ||= (E.imgs[id].type === 'jpg' ? await doc.embedJpg(dataBytes(E.imgs[id].url)) : await doc.embedPng(dataBytes(E.imgs[id].url)));
  const N = final.length;
  for (const [i, [p, pg]] of final.entries()) {
    const r = tot(p), rot = P.degrees(r), [dw, dh] = dims(p);
    pg.setRotation(P.degrees(r));
    for (const o of E.objs.filter(q => q.pg === p.id && q.type !== 'rd')) {
      if (o.type === 'text') {
        const f = await font(FKEY(o)), asc = (FONTS[o.font] || FONTS.Helvetica)[1];
        o.text.split('\n').forEach((ln, k) => { if (!ln) return; const [x, y] = toPdf(p, o.x, o.y + o.size * (asc + 1.2 * k)); pg.drawText(encodable(ln.replace(/\t/g, '    '), f), { x, y, size: o.size, font: f, color: rgb(P, o.color), rotate: rot }); });
      } else if (o.type === 'img' || o.type === 'sig') {
        const [x, y] = toPdf(p, o.x, o.y + o.h); pg.drawImage(await embed(o.img), { x, y, width: o.w, height: o.h, rotate: rot });
      } else if (o.type === 'hl' || o.type === 'wo') {
        const [x, y] = toPdf(p, o.x, o.y + o.h);
        pg.drawRectangle({ x, y, width: o.w, height: o.h, rotate: rot, color: rgb(P, o.type === 'wo' ? '#ffffff' : o.color), opacity: o.type === 'hl' ? 0.4 : 1, ...(o.type === 'hl' ? { blendMode: P.BlendMode.Multiply } : {}) });
      } else if (o.type === 'ink') {
        const pts = o.pts.length > 1 ? o.pts : [o.pts[0], [o.pts[0][0] + 0.2, o.pts[0][1] + 0.2]];
        for (let k = 1; k < pts.length; k++) { const a = toPdf(p, ...pts[k - 1]), b = toPdf(p, ...pts[k]); pg.drawLine({ start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, thickness: o.w, color: rgb(P, o.color), lineCap: P.LineCapStyle.Round }); }
      }
    }
    if (v.wm) {
      const f = await font('HelveticaBold'), txt = encodable(v.wm, f), size = Math.min(dw, dh) * 0.11, tw = f.widthOfTextAtSize(txt, size), c = Math.SQRT1_2;
      const ax = dw / 2 - c * tw / 2 + c * size * 0.35, ay = dh / 2 + c * tw / 2 + c * size * 0.35, [x, y] = toPdf(p, ax, ay);
      pg.drawText(txt, { x, y, size, font: f, color: P.rgb(0.55, 0.55, 0.55), opacity: 0.22, rotate: P.degrees(r + 45) });
    }
    if (v.num) {
      const f = await font('Helvetica'), txt = `${i + 1} / ${N}`, tw = f.widthOfTextAtSize(txt, 10), [x, y] = toPdf(p, dw / 2 - tw / 2, dh - 22);
      pg.drawText(txt, { x, y, size: 10, font: f, color: P.rgb(0.25, 0.25, 0.25), rotate: rot });
    }
  }
  let bytes = await doc.save({ useObjectStreams: true, updateFieldAppearances: !needApp });
  /* redaction: rebuild affected pages as images so the hidden content is gone */
  const rdPages = final.map(([p], i) => [p, i]).filter(([p]) => E.objs.some(o => o.pg === p.id && o.type === 'rd'));
  if (rdPages.length) {
    const L = await pdfjs(), pdf = await L.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise, d2 = await P.PDFDocument.load(bytes);
    for (const [p, i] of rdPages) {
      const page = await pdf.getPage(i + 1), c = document.createElement('canvas'), vp = await renderTo(page, 200 / 72, 0, c), x = c.getContext('2d');
      x.fillStyle = '#000';
      for (const o of E.objs.filter(q => q.pg === p.id && q.type === 'rd')) {
        const pts = [[o.x, o.y], [o.x + o.w, o.y + o.h]].map(([a, b]) => vp.convertToViewportPoint(...toPdf(p, a, b)));
        x.fillRect(Math.min(pts[0][0], pts[1][0]), Math.min(pts[0][1], pts[1][1]), Math.abs(pts[0][0] - pts[1][0]), Math.abs(pts[0][1] - pts[1][1]));
      }
      const img = await d2.embedJpg(await (await blobOf(c, 'image/jpeg', 0.9)).arrayBuffer());
      const W = p.view[2] - p.view[0], H = p.view[3] - p.view[1], np = d2.insertPage(i, [W, H]);
      np.drawImage(img, { x: 0, y: 0, width: W, height: H }); np.setRotation(P.degrees(tot(p))); d2.removePage(i + 1);
      c.width = c.height = 0;
    }
    bytes = await d2.save({ useObjectStreams: true });
  }
  return bytes;
}
async function saveDlg() {
  if (E.locked) return toast('This PDF is locked. Run it through Unlock PDF first, then open the unlocked copy.');
  if (E.restricted) return saveRestricted();
  if (E.editing) area.querySelector('.ob.editing')?.blur();
  const rd = E.objs.filter(o => o.type === 'rd').length;
  const v = await dialog({ title: 'Save PDF', ok: 'Save', body: `<label class="f" for="ps-name">File name</label><input id="ps-name" type="text" value="${esc(E.name)}-edited.pdf">
    ${E.fields.length ? `<label class="check"><input type="checkbox" id="ps-flat" ${rd ? 'checked disabled' : ''}> Flatten the form so answers can't be changed</label>` : ''}
    <label class="check"><input type="checkbox" id="ps-num"> Add page numbers</label>
    <label class="f" for="ps-wm">Watermark (optional)</label><input id="ps-wm" type="text" placeholder="e.g. DRAFT or ANSWER KEY">
    ${rd ? `<p class="warn">${rd} redaction box${rd > 1 ? 'es' : ''}. Pages with redactions are rebuilt as images so what's under the boxes is permanently removed. Text on those pages can't be selected afterward.</p>` : ''}`,
    onOpen: { validate: () => ({ name: $('ps-name').value.trim(), flat: !!$('ps-flat')?.checked, num: $('ps-num').checked, wm: $('ps-wm').value.trim() }) } });
  if (!v) return;
  $('pe-save').disabled = true; toast('Building your PDF…');
  try { const out = await build(v); await save(pdfName(v.name || E.name, '-edited'), new Blob([out], { type: 'application/pdf' })); }
  catch (err) { console.error(err); toast('Couldn’t save this PDF. ' + (err?.message || '')); }
  $('pe-save').disabled = false;
}

/* Restricted PDFs: write answers with PDF.js into the original form (stays fillable).
   Extra edits need a new document, so those are saved as a flattened, printed-style copy. */
const pageStructureChanged = () => E.pages.length !== E.pdf.numPages || E.pages.some((p, i) => p.src !== 'main' || p.idx !== i || p.rot);
function storeValues(pdf) {
  for (const f of E.fields) {
    const v = E.vals[f.name];
    for (const w of f.widgets) {
      if (f.kind === 'text') pdf.annotationStorage.setValue(w.id, { value: String(v ?? '') });
      else if (f.kind === 'check') pdf.annotationStorage.setValue(w.id, { value: !!v });
      else if (f.kind === 'radio') pdf.annotationStorage.setValue(w.id, { value: v === w.on });
      else pdf.annotationStorage.setValue(w.id, { value: v || '' });
    }
  }
}
async function saveRestricted() {
  if (E.editing) area.querySelector('.ob.editing')?.blur();
  const extras = E.objs.length > 0 || pageStructureChanged();
  if (extras && !E.canPrint) return toast('This PDF’s restrictions don’t allow a flattened copy. You can fill in the form fields and save, but not add other changes.');
  const v = await dialog({ title: 'Save PDF', ok: 'Save', body: `<label class="f" for="ps-name">File name</label><input id="ps-name" type="text" value="${esc(E.name)}-filled.pdf">
    ${E.canPrint ? `<label class="check"><input type="checkbox" id="ps-flat" ${extras ? 'checked disabled' : ''}> Save a flattened copy (answers can’t be changed)</label>
    <label class="check"><input type="checkbox" id="ps-num"> Add page numbers</label>
    <label class="f" for="ps-wm">Watermark (optional)</label><input id="ps-wm" type="text" placeholder="e.g. DRAFT">` : ''}
    ${E.xfa ? '<p class="warn">This is an Adobe XFA form (common for government forms). The fillable copy shows your answers in Chrome, Edge, Firefox and Preview, but Adobe Reader may show it blank. To print, email or upload it, turn on the flattened copy.</p>' : ''}
    <p class="small muted">${extras ? 'You added text, marks or page changes, so this saves as a flattened copy: each page becomes an image, like printing to PDF.' : `Leave “flattened” off to keep the original form, so the answers can still be changed later${E.xfa ? '' : ' in Chrome, Edge or Adobe Reader'}.`}</p>`,
    onOpen: { validate: () => ({ name: $('ps-name').value.trim(), flat: !!$('ps-flat')?.checked, num: !!$('ps-num')?.checked, wm: $('ps-wm')?.value.trim() || '' }) } });
  if (!v) return;
  $('pe-save').disabled = true; toast('Building your PDF…');
  try {
    storeValues(E.pdf);
    let out = await E.pdf.saveDocument();
    if (v.flat || v.num || v.wm || extras) {
      const L = await pdfjs(), filled = await L.getDocument({ data: out.slice(), isEvalSupported: false }).promise;
      const P = await lib('pdflib'), d = await P.PDFDocument.create(), dpi = 170;
      for (let i = 1; i <= filled.numPages; i++) {
        const pg = await filled.getPage(i), c = document.createElement('canvas');
        await renderTo(pg, dpi / 72, 0, c);
        const img = await d.embedJpg(await (await blobOf(c, 'image/jpeg', 0.85)).arrayBuffer());
        const [x0, y0, x1, y1] = pg.view, np = d.addPage([x1 - x0, y1 - y0]);
        np.setMediaBox(x0, y0, x1 - x0, y1 - y0);
        np.drawImage(img, { x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
        np.setRotation(P.degrees(pg.rotate));
        c.width = c.height = 0;
      }
      const flatBytes = await d.save();
      const keep = { bytes: E.bytes, fields: E.fields };
      E.bytes = flatBytes; E.fields = [];
      try { out = await build({ ...v, flat: false }); } finally { Object.assign(E, keep); }
    }
    await save(pdfName(v.name || E.name, '-filled'), new Blob([out], { type: 'application/pdf' }));
  } catch (err) { console.error(err); toast('Couldn’t save this PDF. ' + (err?.message || '')); }
  $('pe-save').disabled = false;
}

/* ----- buttons ----- */
document.addEventListener('click', e => {
  const t = e.target.closest('[data-petool]'); if (t) { const k = t.dataset.petool; setTool(k); if (k === 'sign' && !E.sig) sigDialog(); if (k === 'image' && !E.pendingImg) $('pe-imgfile').click(); return; }
  const r = e.target.closest('[data-perd]'); if (r) { findRedact(r.dataset.perd).catch(() => toast('Couldn’t search this PDF.')); return; }
  const a = e.target.closest('[data-act]')?.dataset.act; if (!a || !a.startsWith('pe-')) return;
  if (a === 'pe-undo') undo();
  if (a === 'pe-del') delSel();
  if (a === 'pe-edittext') { const o = obj(E.sel); if (o) { snap(); editText(o); } }
  if (a === 'pe-sig') sigDialog();
  if (a === 'pe-pickimg') $('pe-imgfile').click();
  if (a === 'pe-zin' || a === 'pe-zout') { const f = area.scrollTop / Math.max(1, area.scrollHeight); E.zoom = Math.min(3, Math.max(0.5, E.zoom + (a === 'pe-zin' ? 0.25 : -0.25))); layout(); area.scrollTop = f * area.scrollHeight; }
  if (a === 'pe-thumbs') $('pe-body').classList.toggle('thumbs');
  if (a === 'pe-close') closeEditor();
  if (a === 'pe-full') { E.fillMode = false; setFillUI(false); setTool('select'); layout(); thumbs(); }
  if (a === 'pe-save') saveDlg();
  if (a === 'pe-blank') { const ref = E.pages[curIndex()], [w, h] = ref ? [ref.view[2] - ref.view[0], ref.view[3] - ref.view[1]] : [612, 792]; snap(); const n = { id: uid(), src: 'blank', idx: 0, base: 0, rot: ref ? ref.rot + ref.base : 0, view: [0, 0, w, h] }; E.pages.splice(curIndex() + 1, 0, n); E.cur = n.id; layout(); thumbs(); }
  if (a === 'pe-addpdf') $('pe-addfile').click();
});
new ResizeObserver(() => { if (E.pdf && area.clientWidth && Math.abs(area.clientWidth - lastW) > 40) layout(); }).observe(area);
onShow['pdf-editor'] = () => { if (E.pdf) { layout(); thumbs(); } };

/* test hooks */
window.SK.pdf = { E, openEditor, build, toPdf, toDisp };
S.current && onShow[S.current()]?.();
})();
