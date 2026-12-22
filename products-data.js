// Helper: parse a published Google Sheet CSV export into the productos.html data shape.
// Not a UI component — plain business logic, safe to import from the DC logic class.

export function parseCsv(text) {
  // Minimal RFC4180 CSV parser: handles quoted fields, escaped quotes, commas/newlines inside quotes.
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else { inQuotes = false; }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  if (!rows.length) return [];
  const header = rows[0].map((h) => h.trim());
  return rows.slice(1)
    .filter((r) => r.some((v) => v.trim() !== ''))
    .map((r) => {
      const obj = {};
      header.forEach((h, idx) => { obj[h] = (r[idx] || '').trim(); });
      return obj;
    });
}

// Normalizes an image URL from the sheet into something an <img src> can actually render.
// A Google Drive "Share" link (…/file/d/ID/view, open?id=ID, uc?id=ID) points at a viewer
// PAGE, not the image file, so it never renders. Rewrite it to Drive's direct thumbnail
// endpoint so the client can just paste the normal Drive share link and have it work.
// (The Drive file must be shared as "Anyone with the link".) Any other URL is left as-is.
export function normalizeImageUrl(url) {
  const u = (url || '').trim();
  if (!u) return '';
  if (/drive\.google\.com/.test(u)) {
    const m = u.match(/\/file\/d\/([\w-]+)/) || u.match(/[?&]id=([\w-]+)/);
    if (m) return 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1000';
  }
  return u;
}

// Clasifica cada producto como "medicamento" (Especialidades Farmacéuticas) o "dispositivo"
// (Dispositivos Médicos), a partir de la columna opcional "tipo" de la planilla.
// Si la planilla todavía no tiene esa columna, se usa como respaldo el principio activo
// cuando dice "Dispositivo" (ej. "N/A (Dispositivo)").
export function normalizeTipo(tipo, principioEs) {
  const t = (tipo || '').trim().toLowerCase();
  if (t) return t.startsWith('disp') ? 'dispositivo' : 'medicamento';
  return /dispositivo/i.test(principioEs || '') ? 'dispositivo' : 'medicamento';
}

// Groups flat sheet rows (one per product) into the category/items tree productos.html renders,
// preserving the order categories and items first appear in.
export function rowsToCategories(records) {
  const order = [];
  const byKey = {};
  for (const r of records) {
    const key = r.category_key || r.category_es || r.title;
    if (!byKey[key]) {
      byKey[key] = { key, category: { es: r.category_es || key, en: r.category_en || r.category_es || key }, items: [] };
      order.push(key);
    }
    byKey[key].items.push({
      title: r.title,
      status: (r.status || '').trim() || undefined,
      pdf: (r.pdf_url || '').trim(),
      // GTIN (código de producto). Es un dato distinto del GLN (código de ubicación/empresa),
      // por eso se lee solo de la columna "gtin": una columna "gln" de la planilla se ignora.
      gtin: (r.gtin || '').trim(),
      tipo: normalizeTipo(r.tipo, r.principio_es),
      image: normalizeImageUrl(r.image_url),
      principio: { es: r.principio_es || '', en: r.principio_en || r.principio_es || '' },
      presentacion: { es: r.presentacion_es || '', en: r.presentacion_en || r.presentacion_es || '' },
      indicaciones: { es: r.indicaciones_es || '', en: r.indicaciones_en || r.indicaciones_es || '' },
      almacenamiento: { es: r.almacenamiento_es || '', en: r.almacenamiento_en || r.almacenamiento_es || '' }
    });
  }
  return order.map((k) => byKey[k]);
}

export async function fetchSheetData(csvUrl) {
  const res = await fetch(csvUrl, { cache: 'no-store' });
  if (!res.ok) throw new Error('Sheet fetch failed: ' + res.status);
  const text = await res.text();
  const records = parseCsv(text);
  const cats = rowsToCategories(records);
  if (!cats.length) throw new Error('Sheet returned no rows');
  return cats;
}

// Only http(s) links are clickable; a bare domain ("www.kedrion.com") gets https://.
function normalizeWebsiteUrl(url) {
  const u = (url || '').trim();
  if (/^https?:\/\/\S+$/i.test(u)) return u;
  return /^([\p{L}\p{N}-]+\.)+\p{L}{2,}([/?#]\S*)?$/u.test(u) ? 'https://' + u : '';
}

// Partners ("socios" tab). Columns used: name, logo_url, website_url (others are ignored).
// Returns [] for a valid sheet with no partners; throws if the response is not that sheet.
export async function fetchPartners(csvUrl) {
  const res = await fetch(csvUrl, { cache: 'no-store' });
  if (!res.ok) throw new Error('Partners fetch failed: ' + res.status);
  const text = await res.text();
  // parseCsv only returns data rows, so the header is checked here (rejects e.g. a sign-in page).
  const header = text.split(/[\r\n]/)[0].split(',').map((h) => h.replace(/"/g, '').trim());
  if (!header.includes('name')) throw new Error('Partners response is not the expected CSV');
  return parseCsv(text)
    .filter((r) => r.name)
    .map((r) => ({
      name: r.name,
      logo: normalizeImageUrl(r.logo_url),
      website: normalizeWebsiteUrl(r.website_url)
    }));
}
