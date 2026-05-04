const { query, queryOne, run, transaction } = require('../db');
const { scrapePaginado, scrapeProveedor } = require('./guatecompras');
const { scrapeTodasEntidades } = require('./sicoin');
const { calcularRiesgo, detectarAlertas } = require('../risk');

let scrapeStatus = {
  running: false, fase: null, progreso: 0,
  errores: 0, iniciado: null, finalizado: null,
};

function getStatus() { return { ...scrapeStatus }; }

function upsertContrato(c) {
  run(`
    INSERT INTO contratos (nog,ministerio,descripcion,contratista,nit,monto,modalidad,fecha,departamento,url_fuente,flags,riesgo)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(nog) DO UPDATE SET
      monto=excluded.monto, contratista=excluded.contratista, nit=excluded.nit,
      flags=excluded.flags, riesgo=excluded.riesgo, actualizado_en=datetime('now')
  `, c.nog, c.ministerio, c.descripcion, c.contratista, c.nit, c.monto,
     c.modalidad, c.fecha, c.departamento, c.url_fuente, c.flags, c.riesgo);
}

function upsertContratista(c) {
  run(`
    INSERT INTO contratistas (nit,nombre,fecha_registro,total_contratos,monto_total,contratos_directos,licitaciones_ganadas,riesgo,alertas)
    VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(nit) DO UPDATE SET
      nombre=excluded.nombre, total_contratos=excluded.total_contratos,
      monto_total=excluded.monto_total, contratos_directos=excluded.contratos_directos,
      licitaciones_ganadas=excluded.licitaciones_ganadas, riesgo=excluded.riesgo,
      actualizado_en=datetime('now')
  `, c.nit, c.nombre, c.fecha_registro, c.total_contratos, c.monto_total,
     c.contratos_directos, c.licitaciones_ganadas, c.riesgo, c.alertas);
}

async function runScrape({ anio, maxPaginas = 20, soloGuatecompras = false } = {}) {
  if (scrapeStatus.running) return { ok: false, message: 'Scrape en progreso' };

  scrapeStatus = { running: true, fase: 'guatecompras', progreso: 0, errores: 0, iniciado: new Date().toISOString(), finalizado: null };

  const logId = run(
    "INSERT INTO scrape_log (fuente,estado,mensaje) VALUES (?,?,?)",
    'guatecompras+sicoin', 'running', 'Iniciado'
  ).lastInsertRowid;

  try {
    console.log('[SCRAPER] Iniciando Guatecompras...');
    const { contratos, errores } = await scrapePaginado({
      maxPaginas,
      onProgreso: ({ pagina, acumulados }) => {
        scrapeStatus.progreso = acumulados;
        scrapeStatus.fase = `Guatecompras — pág ${pagina}`;
      },
    });

    transaction(() => {
      for (const c of contratos) {
        const contratista = c.nit ? queryOne('SELECT * FROM contratistas WHERE nit=?', c.nit) : null;
        const recientes   = c.nit ? query('SELECT * FROM contratos WHERE nit=? LIMIT 50', c.nit) : [];
        const { score, flags } = calcularRiesgo(c, contratista, recientes);
        upsertContrato({ ...c, flags: JSON.stringify(flags), riesgo: score });
      }
    });

    // Enriquecer contratistas
    scrapeStatus.fase = 'Enriqueciendo contratistas...';
    const nits = [...new Set(contratos.map(c => c.nit).filter(Boolean))].slice(0, 50);
    for (const nit of nits) {
      const prov = await scrapeProveedor(nit);
      if (prov.ok && prov.nombre) {
        const cs = query('SELECT * FROM contratos WHERE nit=?', nit);
        upsertContratista({
          nit, nombre: prov.nombre, fecha_registro: prov.fechaRegistro || null,
          total_contratos:     cs.length,
          monto_total:         cs.reduce((s, c) => s + c.monto, 0),
          contratos_directos:  cs.filter(c => c.modalidad === 'Compra Directa').length,
          licitaciones_ganadas:cs.filter(c => c.modalidad === 'Licitación Pública').length,
          riesgo:              Math.round(cs.reduce((s, c) => s + c.riesgo, 0) / (cs.length || 1)),
          alertas: '[]',
        });
      }
    }

    if (!soloGuatecompras) {
      scrapeStatus.fase = 'SICOIN...';
      const entidades = await scrapeTodasEntidades(anio || new Date().getFullYear());
      transaction(() => {
        for (const e of entidades) {
          run(`INSERT INTO ministerios (id,nombre,presupuesto,ejecutado,riesgo,contratos) VALUES (?,?,?,?,0,0)
               ON CONFLICT(id) DO UPDATE SET presupuesto=excluded.presupuesto, ejecutado=excluded.ejecutado, actualizado_en=datetime('now')`,
              e.codigo, e.nombre, e.presupuesto, e.ejecutado);
        }
      });
    }

    scrapeStatus.fase = 'Detectando alertas...';
    const alertasCreadas = detectarAlertas();

    run("UPDATE scrape_log SET estado=?,registros=?,errores=?,finalizado_en=datetime('now'),mensaje=? WHERE rowid=?",
        'completed', contratos.length, errores, `${alertasCreadas} alertas`, logId);

    scrapeStatus = { ...scrapeStatus, running: false, fase: 'completado', finalizado: new Date().toISOString(), errores };
    return { ok: true, contratos: contratos.length, errores, alertas: alertasCreadas };

  } catch (err) {
    console.error('[SCRAPER]', err.message);
    run("UPDATE scrape_log SET estado='error',mensaje=?,finalizado_en=datetime('now') WHERE rowid=?", err.message, logId);
    scrapeStatus = { ...scrapeStatus, running: false, fase: 'error', finalizado: new Date().toISOString() };
    return { ok: false, error: err.message };
  }
}

module.exports = { runScrape, getStatus };
