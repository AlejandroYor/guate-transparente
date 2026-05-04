const express = require('express');
const cors    = require('cors');
const cron    = require('node-cron');
const { query, queryOne, run } = require('./db');
const { runScrape, getStatus } = require('./scrapers/index');

const app  = express();
const PORT = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());
app.use((req, _res, next) => {
  console.log(`${new Date().toISOString().slice(11,19)} ${req.method} ${req.path}`);
  next();
});

/* ─── /api/stats ─────────────────────────────────────────────────────────── */
app.get('/api/stats', (_req, res) => {
  const total_contratos = queryOne('SELECT COUNT(*) as n FROM contratos').n;
  const monto_total     = queryOne('SELECT COALESCE(SUM(monto),0) as s FROM contratos').s;
  const alto_riesgo     = queryOne('SELECT COUNT(*) as n FROM contratos WHERE riesgo >= 20').n;
  const monto_riesgo    = queryOne('SELECT COALESCE(SUM(monto),0) as s FROM contratos WHERE riesgo >= 20').s;
  const alertas_activas = queryOne("SELECT COUNT(*) as n FROM alertas WHERE resuelta=0").n;
  const alertas_crit    = queryOne("SELECT COUNT(*) as n FROM alertas WHERE resuelta=0 AND severidad='critical'").n;
  const ultima_act      = queryOne('SELECT MAX(actualizado_en) as t FROM contratos').t;

  res.json({
    total_contratos, monto_total,
    contratos_riesgo_alto: alto_riesgo, monto_riesgo,
    alertas_activas, alertas_criticas: alertas_crit,
    ahorro_potencial: Math.round(monto_riesgo * 0.25),
    ultima_actualizacion: ultima_act || new Date().toISOString(),
  });
});

/* ─── /api/contratos ─────────────────────────────────────────────────────── */
app.get('/api/contratos', (req, res) => {
  const { q='', modalidad='', ministerio='', sort='riesgo', order='desc', page=1, limit=50, riesgo_min=0 } = req.query;
  const offset = (Number(page)-1) * Number(limit);

  const conds = []; const params = [];
  if (q)          { conds.push('(nog LIKE ? OR descripcion LIKE ? OR contratista LIKE ? OR ministerio LIKE ?)'); const l=`%${q}%`; params.push(l,l,l,l); }
  if (modalidad)  { conds.push('modalidad=?'); params.push(modalidad); }
  if (ministerio) { conds.push('ministerio LIKE ?'); params.push(`%${ministerio}%`); }
  if (Number(riesgo_min)>0) { conds.push('riesgo>=?'); params.push(Number(riesgo_min)); }

  const where  = conds.length ? 'WHERE '+conds.join(' AND ') : '';
  const col    = {riesgo:'riesgo',monto:'monto',fecha:'fecha',nog:'nog'}[sort] || 'riesgo';
  const dir    = order==='asc' ? 'ASC' : 'DESC';

  const total = queryOne(`SELECT COUNT(*) as n FROM contratos ${where}`, ...params).n;
  const rows  = query(
    `SELECT nog,ministerio,descripcion,contratista,nit,monto,modalidad,fecha,departamento,riesgo,flags,url_fuente
     FROM contratos ${where} ORDER BY ${col} ${dir} LIMIT ? OFFSET ?`,
    ...params, Number(limit), offset
  );

  res.json({ total, page:Number(page), limit:Number(limit), data: rows.map(r=>({...r, flags:JSON.parse(r.flags||'[]')})) });
});

/* ─── /api/contratos/:nog ────────────────────────────────────────────────── */
app.get('/api/contratos/:nog', (req, res) => {
  const row = queryOne('SELECT * FROM contratos WHERE nog=?', req.params.nog);
  if (!row) return res.status(404).json({ error: 'Contrato no encontrado' });

  const contratista  = row.nit ? queryOne('SELECT * FROM contratistas WHERE nit=?', row.nit) : null;
  const relacionados = row.nit
    ? query('SELECT nog,descripcion,monto,modalidad,fecha,riesgo FROM contratos WHERE nit=? AND nog!=? ORDER BY fecha DESC LIMIT 10', row.nit, row.nog)
    : [];

  res.json({
    ...row, flags: JSON.parse(row.flags||'[]'),
    contratista: contratista ? { ...contratista, alertas: JSON.parse(contratista.alertas||'[]'), nits_relacionados: JSON.parse(contratista.nits_relacionados||'[]') } : null,
    otros_contratos: relacionados,
  });
});

/* ─── /api/contratistas ──────────────────────────────────────────────────── */
app.get('/api/contratistas', (req, res) => {
  const { q='', sort='riesgo', page=1, limit=30 } = req.query;
  const offset = (Number(page)-1)*Number(limit);
  const where  = q ? 'WHERE nombre LIKE ? OR nit LIKE ?' : '';
  const params = q ? [`%${q}%`,`%${q}%`] : [];
  const col    = {riesgo:'riesgo',monto:'monto_total',contratos:'total_contratos'}[sort]||'riesgo';

  const total = queryOne(`SELECT COUNT(*) as n FROM contratistas ${where}`, ...params).n;
  const rows  = query(
    `SELECT nit,nombre,fecha_registro,total_contratos,monto_total,contratos_directos,licitaciones_ganadas,riesgo,alertas
     FROM contratistas ${where} ORDER BY ${col} DESC LIMIT ? OFFSET ?`,
    ...params, Number(limit), offset
  );
  res.json({ total, page:Number(page), limit:Number(limit), data: rows.map(r=>({...r,alertas:JSON.parse(r.alertas||'[]')})) });
});

/* ─── /api/contratistas/:nit ─────────────────────────────────────────────── */
app.get('/api/contratistas/:nit', (req, res) => {
  const row = queryOne('SELECT * FROM contratistas WHERE nit=?', req.params.nit);
  if (!row) return res.status(404).json({ error: 'Contratista no encontrado' });

  const contratos = query('SELECT nog,ministerio,descripcion,monto,modalidad,fecha,riesgo FROM contratos WHERE nit=? ORDER BY fecha DESC', req.params.nit);
  const alertas   = query('SELECT * FROM alertas WHERE nit=? ORDER BY fecha_detectada DESC', req.params.nit);

  res.json({
    ...row,
    alertas: alertas.map(a=>({...a, nogs:JSON.parse(a.nogs||'[]')})),
    nits_relacionados: JSON.parse(row.nits_relacionados||'[]'),
    contratos,
  });
});

/* ─── /api/alertas ───────────────────────────────────────────────────────── */
app.get('/api/alertas', (req, res) => {
  const { severidad='', resuelta='0', page=1, limit=50 } = req.query;
  const offset = (Number(page)-1)*Number(limit);
  const conds  = ['resuelta=?']; const params = [Number(resuelta)];
  if (severidad) { conds.push('severidad=?'); params.push(severidad); }
  const where = 'WHERE '+conds.join(' AND ');
  const total = queryOne(`SELECT COUNT(*) as n FROM alertas ${where}`, ...params).n;
  const rows  = query(
    `SELECT * FROM alertas ${where}
     ORDER BY CASE severidad WHEN 'critical' THEN 1 WHEN 'high' THEN 2 WHEN 'medium' THEN 3 ELSE 4 END, fecha_detectada DESC
     LIMIT ? OFFSET ?`,
    ...params, Number(limit), offset
  );
  res.json({ total, page:Number(page), limit:Number(limit), data: rows.map(r=>({...r,nogs:JSON.parse(r.nogs||'[]')})) });
});

/* ─── /api/ministerios ───────────────────────────────────────────────────── */
app.get('/api/ministerios', (_req, res) => {
  const rows = query('SELECT * FROM ministerios ORDER BY riesgo DESC');
  res.json({ data: rows });
});

/* ─── /api/red/:nit ──────────────────────────────────────────────────────── */
app.get('/api/red/:nit', (req, res) => {
  const { nit } = req.params;
  const nodos = new Map();
  const enlaces = [];

  const empresa = queryOne('SELECT * FROM contratistas WHERE nit=?', nit);
  if (empresa) {
    nodos.set(nit, { nit: empresa.nit, nombre: empresa.nombre, riesgo: empresa.riesgo, monto_total: empresa.monto_total, tipo: 'empresa' });
    const relacionados = JSON.parse(empresa.nits_relacionados || '[]');
    for (const nitRel of relacionados) {
      const rel = queryOne('SELECT * FROM contratistas WHERE nit=?', nitRel);
      if (rel) {
        nodos.set(nitRel, { nit: rel.nit, nombre: rel.nombre, riesgo: rel.riesgo, tipo: 'empresa' });
        enlaces.push({ origen: nit, destino: nitRel, tipo: 'socios_comunes' });
      }
    }
  }

  const ministeriosContratos = query('SELECT DISTINCT ministerio FROM contratos WHERE nit=?', nit);
  for (const { ministerio } of ministeriosContratos) {
    const id = `min_${ministerio.slice(0,20)}`;
    if (!nodos.has(id)) nodos.set(id, { id, nombre: ministerio, tipo: 'ministerio' });
    enlaces.push({ origen: nit, destino: id, tipo: 'contrato' });
  }

  res.json({ nodos: Array.from(nodos.values()), enlaces });
});

/* ─── /api/scrape ────────────────────────────────────────────────────────── */
app.post('/api/scrape', (req, res) => {
  const { maxPaginas=10, anio, soloGuatecompras=false } = req.body || {};
  runScrape({ maxPaginas, anio, soloGuatecompras }).catch(console.error);
  res.json({ ok: true, message: 'Scrape iniciado' });
});

app.get('/api/scrape/status', (_req, res) => res.json(getStatus()));
app.get('/api/scrape/logs', (_req, res) => res.json({ data: query('SELECT * FROM scrape_log ORDER BY rowid DESC LIMIT 20') }));
app.get('/api/health', (_req, res) => res.json({ status: 'ok', contratos: queryOne('SELECT COUNT(*) as n FROM contratos').n, ts: new Date().toISOString() }));

/* ─── Scheduler ──────────────────────────────────────────────────────────── */
cron.schedule('0 */6 * * *', () => {
  console.log('[CRON] Scrape automático...');
  runScrape({ maxPaginas: 20 });
});

/* ─── Start ──────────────────────────────────────────────────────────────── */
app.listen(PORT, () => {
  console.log(`
╔══════════════════════════════════════════╗
║  GuateTransparente API  :${PORT}             ║
║  SQLite: node:sqlite (built-in Node 22+) ║
║  Scraping: cada 6 horas                  ║
╚══════════════════════════════════════════╝`);
});
