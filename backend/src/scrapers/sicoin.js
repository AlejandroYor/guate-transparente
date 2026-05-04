/**
 * Scraper de SICOIN — Sistema de Contabilidad Integrada
 * Ministerio de Finanzas Públicas de Guatemala
 *
 * SICOIN expone:
 *   - Ejecución presupuestaria por entidad/unidad ejecutora
 *   - Pagos realizados (devengado)
 *   - Modificaciones presupuestarias
 *
 * Portal: https://sicoin.minfin.gob.gt/
 * Transparencia: https://www.minfin.gob.gt/index.php/presupuesto/ejecucion-presupuestaria
 */

const axios = require('axios');
const axiosRetry = require('axios-retry').default;
const cheerio = require('cheerio');

const BASE_MINFIN = 'https://www.minfin.gob.gt';
const BASE_SICOIN = 'https://sicoin.minfin.gob.gt';

const client = axios.create({
  timeout: 30_000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36',
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'es-GT,es;q=0.9',
  },
});

axiosRetry(client, {
  retries: 3,
  retryDelay: axiosRetry.exponentialDelay,
});

/* ─── Mapeo de entidades SICOIN ──────────────────────────────────────────── */
const ENTIDADES_SICOIN = {
  '11': { nombre: 'Presidencia de la República', abrev: 'PRESI' },
  '12': { nombre: 'Ministerio de Relaciones Exteriores', abrev: 'MINEX' },
  '13': { nombre: 'Ministerio de Gobernación', abrev: 'MINGOB' },
  '14': { nombre: 'Ministerio de la Defensa Nacional', abrev: 'MINDEF' },
  '15': { nombre: 'Ministerio de Finanzas Públicas', abrev: 'MINFIN' },
  '16': { nombre: 'Ministerio de Educación', abrev: 'MINEDUC' },
  '17': { nombre: 'Ministerio de Salud Pública y Asistencia Social', abrev: 'MSPAS' },
  '18': { nombre: 'Ministerio de Trabajo y Previsión Social', abrev: 'MINTRAB' },
  '19': { nombre: 'Ministerio de Economía', abrev: 'MINECO' },
  '20': { nombre: 'Ministerio de Agricultura, Ganadería y Alimentación', abrev: 'MAGA' },
  '21': { nombre: 'Ministerio de Comunicaciones, Infraestructura y Vivienda', abrev: 'MICIVI' },
  '22': { nombre: 'Ministerio de Energía y Minas', abrev: 'MEM' },
  '23': { nombre: 'Ministerio de Ambiente y Recursos Naturales', abrev: 'MARN' },
  '29': { nombre: 'Ministerio de Desarrollo Social', abrev: 'MIDES' },
  '30': { nombre: 'Secretaría de Planificación y Programación', abrev: 'SEGEPLAN' },
};

/* ─── Scrape ejecución presupuestaria pública ────────────────────────────── */
async function scrapeEjecucionPresupuestaria(anio = new Date().getFullYear()) {
  const resultados = [];

  try {
    // Minfin publica reportes en su portal de transparencia
    const res = await client.get(`${BASE_MINFIN}/index.php/presupuesto/ejecucion-presupuestaria`, {
      params: { anio },
    });

    const $ = cheerio.load(res.data);

    // Buscar tabla de ejecución por entidad
    $('table tr').each((i, row) => {
      if (i === 0) return;
      const celdas = $(row).find('td');
      if (celdas.length < 5) return;

      const entidad     = $(celdas[0]).text().trim();
      const vigente     = parseMonto($(celdas[1]).text());
      const devengado   = parseMonto($(celdas[2]).text());
      const pagado      = parseMonto($(celdas[3]).text());
      const porcentaje  = parseFloat($(celdas[4]).text().replace('%', '')) || 0;

      if (!entidad || vigente === 0) return;

      resultados.push({
        entidad,
        presupuesto_vigente: vigente,
        devengado,
        pagado,
        porcentaje_ejecucion: porcentaje,
        anio,
      });
    });

  } catch (err) {
    console.warn('[SICOIN] Error scraping ejecución presupuestaria:', err.message);
  }

  return resultados;
}

/* ─── Scrape ejecución de entidad específica ─────────────────────────────── */
async function scrapeEntidad(codigoEntidad, anio = new Date().getFullYear()) {
  try {
    const res = await client.get(`${BASE_SICOIN}/reporteajaxgpep/ejecutivopresupuestal.jsf`, {
      params: {
        anio,
        entidad: codigoEntidad,
        formato: 'HTML',
      },
    });

    const $ = cheerio.load(res.data);
    const filas = [];

    $('table.tabla-ejecucion tr, table tr').each((i, row) => {
      if (i === 0) return;
      const celdas = $(row).find('td');
      if (celdas.length < 4) return;

      filas.push({
        programa:    $(celdas[0]).text().trim(),
        subprograma: $(celdas[1]).text().trim(),
        vigente:     parseMonto($(celdas[2]).text()),
        devengado:   parseMonto($(celdas[3]).text()),
      });
    });

    return { ok: true, entidad: ENTIDADES_SICOIN[codigoEntidad], filas };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

/* ─── Scrape pagos por unidad ejecutora ──────────────────────────────────── */
async function scrapePagos({ entidad, fechaInicio, fechaFin } = {}) {
  try {
    const res = await client.get(`${BASE_SICOIN}/reporteajaxgpep/pagos.jsf`, {
      params: { entidad, fechaInicio, fechaFin, formato: 'HTML' },
    });

    const $ = cheerio.load(res.data);
    const pagos = [];

    $('table tr').each((i, row) => {
      if (i === 0) return;
      const celdas = $(row).find('td');
      if (celdas.length < 5) return;

      pagos.push({
        fecha:       $(celdas[0]).text().trim(),
        beneficiario:$(celdas[1]).text().trim(),
        nit:         $(celdas[2]).text().trim().replace(/[^0-9-]/g, ''),
        monto:       parseMonto($(celdas[3]).text()),
        concepto:    $(celdas[4]).text().trim(),
      });
    });

    return { ok: true, pagos };
  } catch (err) {
    return { ok: false, error: err.message, pagos: [] };
  }
}

/* ─── Scrape todas las entidades disponibles ─────────────────────────────── */
async function scrapeTodasEntidades(anio = new Date().getFullYear()) {
  const resultados = [];

  for (const [codigo, info] of Object.entries(ENTIDADES_SICOIN)) {
    try {
      const res = await scrapeEntidad(codigo, anio);
      if (res.ok) {
        const totalVigente  = res.filas.reduce((s, f) => s + f.vigente,   0);
        const totalDevengado= res.filas.reduce((s, f) => s + f.devengado, 0);

        resultados.push({
          codigo,
          ...info,
          presupuesto: totalVigente,
          ejecutado:   totalDevengado,
          pct_ejecucion: totalVigente > 0 ? (totalDevengado / totalVigente) * 100 : 0,
          anio,
        });
      }
    } catch (_) {}

    await sleep(1000); // Rate limiting
  }

  return resultados;
}

function parseMonto(str) {
  if (!str) return 0;
  const clean = str.replace(/[Q\s,]/g, '').replace(/[^0-9.]/g, '');
  return parseFloat(clean) || 0;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

module.exports = {
  scrapeEjecucionPresupuestaria,
  scrapeEntidad,
  scrapePagos,
  scrapeTodasEntidades,
  ENTIDADES_SICOIN,
};
