/**
 * Scraper de Guatecompras (guatecompras.gt)
 * Usa puppeteer-core + Chrome instalado en el sistema.
 * NOTA: requiere headed mode (headless:false) para que Turnstile auto-verifique.
 * El sitio usa ASP.NET WebForms con __doPostBack — no hay navegación real entre páginas.
 */

const puppeteer = require('puppeteer-core');

const CHROME_PATH = (() => {
  const paths = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ];
  const fs = require('fs');
  return paths.find(p => { try { return fs.existsSync(p); } catch { return false; } }) || null;
})();

const BASE = 'https://www.guatecompras.gt';
const SEARCH_URL = `${BASE}/concursos/consultaConAvanz.aspx`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function parseMonto(str) {
  if (!str) return 0;
  const clean = str.replace(/[Q\s]/g, '').replace(/,/g, '');
  return parseFloat(clean) || 0;
}

function normalizarFecha(str) {
  if (!str) return null;
  // dd.mes.yyyy → yyyy-mm-dd
  const meses = { enero:1, febrero:2, marzo:3, abril:4, mayo:5, junio:6, julio:7, agosto:8, septiembre:9, octubre:10, noviembre:11, diciembre:12 };
  const m = str.toLowerCase().match(/(\d{1,2})\.(\w+)\.(\d{4})/);
  if (m) {
    const mes = meses[m[2]] || 0;
    if (mes) return `${m[3]}-${String(mes).padStart(2,'0')}-${m[1].padStart(2,'0')}`;
  }
  const m2 = str.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m2) return `${m2[3]}-${m2[2].padStart(2,'0')}-${m2[1].padStart(2,'0')}`;
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  return str;
}

function quitarAcentos(s) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '');
}

function normalizarModalidad(raw) {
  if (!raw) return 'Desconocida';
  const upper = quitarAcentos(raw.toUpperCase().trim().replace(/\s+/g, ' '));
  const map = {
    'COTIZACION': 'Cotización',
    'COMPRA DIRECTA': 'Compra Directa',
    'LICITACION PUBLICA': 'Licitación Pública',
    'CONCURSO': 'Concurso',
    'SUBASTA ELECTRONICA': 'Subasta Electrónica',
    'CASO ESPECIAL': 'Caso Especial',
    'CONTRATO ABIERTO': 'Contrato Abierto',
    'ARRENDAMIENTO': 'Arrendamiento',
  };
  for (const [key, val] of Object.entries(map)) {
    if (upper.includes(key)) return val;
  }
  return raw.trim().slice(0, 50);
}

async function abrirBrowser() {
  if (!CHROME_PATH) throw new Error('Chrome no encontrado en el sistema');
  return puppeteer.launch({
    executablePath: CHROME_PATH,
    headless: false,  // Turnstile requiere headed para auto-verificar
    args: [
      '--no-sandbox', '--disable-gpu',
      '--window-size=1280,900',
      '--disable-blink-features=AutomationControlled',
    ],
    ignoreDefaultArgs: ['--enable-automation'],
  });
}

async function esperarTurnstile(page, maxSeg = 15) {
  for (let i = 0; i < maxSeg; i++) {
    await sleep(1000);
    let token = '';
    try { token = await page.evaluate(() => document.querySelector('[name="cf-turnstile-response"]')?.value || ''); }
    catch { return true; }  // iframe detached = verificado
    if (token.length > 10) return true;
  }
  return false;
}

async function extraerFilas(page) {
  return page.evaluate(() => {
    const table = document.getElementById('MasterGC_ContentBlockHolder_dgResultado');
    if (!table) return [];
    return [...table.querySelectorAll('tr')].slice(1).map(row => {
      const cells = [...row.querySelectorAll('td')];
      if (cells.length < 2) return null;

      const nogLink = row.querySelector('a[href*="nog="]');
      const href = nogLink?.href || '';
      const nog = (href.match(/nog=(\d+)/)?.[1]) ||
                  cells[0]?.textContent?.trim()?.match(/^\d{7,12}/)?.[0] || '';
      if (!nog) return null;

      const cell0Text = cells[0]?.innerText || cells[0]?.textContent || '';
      const cell1Text = cells[1]?.innerText || cells[1]?.textContent || '';
      const cell2Text = cells[2]?.textContent?.trim() || '';

      const lines1 = cell1Text.split('\n').map(l => l.trim()).filter(Boolean);
      const entidad = lines1[0] || '';
      const descripcion = lines1[lines1.length - 1] || entidad;

      const dates = cell0Text.match(/\d{1,2}\.\w+\.\d{4}/g) || [];
      const estado = cell0Text.match(/Adjudicado|Evaluación|Publicado|Desierto|Cancelado/i)?.[0] || '';

      return { nog, href, entidad, descripcion, modalidad: cell2Text, fecha: dates[0] || '', estado };
    }).filter(Boolean);
  });
}

async function siguientePagina(page) {
  // ASP.NET GridView pager: links with Page$Next or numbers
  const nextClicked = await page.evaluate(() => {
    // Look for ">" or "Siguiente" or last page number link
    const pagerRow = document.querySelector('tr.PaginacionFila, tr[class*="pager"], tr[class*="Pager"]');
    if (!pagerRow) return false;
    const links = [...pagerRow.querySelectorAll('a')];
    const nextLink = links.find(a => a.textContent.trim() === '>' || /siguiente/i.test(a.title));
    if (nextLink) { nextLink.click(); return true; }
    // If current page indicator is a span, next link is the span after it
    const currentSpan = pagerRow.querySelector('span');
    if (currentSpan?.nextElementSibling?.tagName === 'A') {
      currentSpan.nextElementSibling.click();
      return true;
    }
    return false;
  });
  return nextClicked;
}

/* ─── Scrape lista paginada con término de búsqueda ──────────────────────── */
async function scrapePaginado({ maxPaginas = 10, termino = '', onProgreso, browser: browserParam } = {}) {
  if (!CHROME_PATH) return { contratos: [], errores: 1, error: 'Chrome no encontrado' };

  const ownsbrowser = !browserParam;
  const browser = browserParam || await abrirBrowser();
  const contratos = [];
  let errores = 0;

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1280, height: 900 });
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'es-GT,es;q=0.9' });
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
    });

    console.log('[SCRAPER] Cargando Guatecompras...');
    await page.goto(SEARCH_URL, { waitUntil: 'networkidle2', timeout: 30_000 });

    console.log('[SCRAPER] Esperando Turnstile...');
    await esperarTurnstile(page);

    // Tipo de búsqueda y término
    const TEXT_SEL = '#MasterGC_ContentBlockHolder_txtTexto';
    await page.waitForSelector(TEXT_SEL, { timeout: 10_000 });
    if (termino) {
      await page.click(TEXT_SEL, { clickCount: 3 });
      await page.type(TEXT_SEL, termino);
    }

    // Buscar (simular mouse real)
    const btn = await page.$('#MasterGC_ContentBlockHolder_btnBuscar');
    const box = await btn.boundingBox();
    await page.mouse.move(box.x + box.width/2, box.y + box.height/2, { steps: 5 });
    await sleep(300);
    await btn.click();
    console.log('[SCRAPER] Buscando:', termino || '(todos)');

    // Esperar tabla de resultados
    const tablaEncontrada = await page.waitForSelector(
      '#MasterGC_ContentBlockHolder_dgResultado', { timeout: 20_000 }
    ).then(() => true).catch(() => false);

    if (!tablaEncontrada) {
      console.warn('[SCRAPER] No apareció tabla de resultados');
      return { contratos, errores: 1 };
    }
    await sleep(1000);

    for (let pag = 1; pag <= maxPaginas; pag++) {
      const filas = await extraerFilas(page);
      if (!filas.length) {
        console.log(`[SCRAPER] Pág ${pag}: sin filas, fin.`);
        break;
      }

      for (const f of filas) {
        contratos.push({
          nog:         f.nog,
          ministerio:  f.entidad,
          descripcion: f.descripcion,
          contratista: '',
          nit:         '',
          monto:       0,
          modalidad:   normalizarModalidad(f.modalidad),
          fecha:       normalizarFecha(f.fecha),
          estado:      f.estado,
          departamento: null,
          url_fuente:  f.href || `${BASE}/concursos/consultaConcurso.aspx?nog=${f.nog}&o=4`,
        });
      }

      if (onProgreso) onProgreso({ pagina: pag, acumulados: contratos.length });
      console.log(`[SCRAPER] Pág ${pag}: +${filas.length} → ${contratos.length} total`);

      if (pag < maxPaginas) {
        const hasNext = await siguientePagina(page);
        if (!hasNext) break;
        await sleep(2000);
        await page.waitForSelector('#MasterGC_ContentBlockHolder_dgResultado', { timeout: 12_000 }).catch(() => {});
        await sleep(1000);
      }
    }
  } catch (err) {
    console.error('[SCRAPER] Error:', err.message);
    errores++;
  } finally {
    if (ownsbrowser) await browser.close();
  }

  return { contratos, errores };
}

/* ─── Scrape detalle de un NOG específico ────────────────────────────────── */
async function scrapeDetalleNOG(nog) {
  const browser = await abrirBrowser();
  try {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      Object.defineProperty(navigator, 'webdriver', { get: () => false });
    });
    await page.goto(`${BASE}/concursos/consultaConcurso.aspx?nog=${nog}&o=4`, {
      waitUntil: 'networkidle2', timeout: 25_000,
    });
    const detalle = await page.evaluate(() => {
      const txt = (sel) => document.querySelector(sel)?.textContent?.trim() || '';
      return {
        ministerio:  txt('#lblEntidad')  || txt('.entidad') || txt('[id*="Entidad"]'),
        descripcion: txt('#lblDescripcion') || txt('[id*="Descripcion"]'),
        modalidad:   txt('#lblModalidad') || txt('[id*="Modalidad"]'),
        monto:       txt('#lblMonto') || txt('[id*="Monto"]'),
        fecha:       txt('#lblFechaAdj') || txt('[id*="Fecha"]'),
        contratista: txt('#lblProveedor') || txt('[id*="Proveedor"]'),
        nit:         txt('#lblNIT') || txt('[id*="NIT"]'),
        departamento:txt('#lblDepartamento') || txt('[id*="Departamento"]'),
      };
    });
    return { ok: true, nog, ...detalle, url_fuente: `${BASE}/concursos/consultaConcurso.aspx?nog=${nog}&o=4` };
  } catch (err) {
    return { ok: false, error: err.message, nog };
  } finally {
    await browser.close();
  }
}

async function scrapeProveedor(nit) {
  return { ok: false, nit, nombre: null, fechaRegistro: null };
}

module.exports = {
  abrirBrowser,
  scrapePaginado,
  scrapeDetalleNOG,
  scrapeProveedor,
  normalizarFecha,
  parseMonto,
  CHROME_PATH,
};
