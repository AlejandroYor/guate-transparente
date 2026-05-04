/**
 * Scrape datos reales de Guatecompras y guardar en DB.
 * Uso: NODE_PATH="C:\dev\guatetransparente-deps\node_modules" node --experimental-sqlite scripts/scrape_now.js
 *
 * Reutiliza un único browser para todos los términos de búsqueda.
 */
const path = require('path');
process.chdir(path.join(__dirname, '..'));

const { scrapePaginado, abrirBrowser: openBrowser } = require('../src/scrapers/guatecompras');
const { query, queryOne, run, transaction } = require('../src/db');
const { calcularRiesgo, detectarAlertas } = require('../src/risk');

// Términos de búsqueda para obtener variedad de contratos reales
const TERMINOS = [
  'pavimentacion',
  'medicamentos',
  'computadoras',
  'construccion',
  'alimentos',
  'equipo',
  'servicios',
];

function upsertContrato(c) {
  run(`
    INSERT INTO contratos (nog,ministerio,descripcion,contratista,nit,monto,modalidad,fecha,departamento,url_fuente,flags,riesgo)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(nog) DO UPDATE SET
      descripcion=excluded.descripcion,
      ministerio=excluded.ministerio,
      modalidad=excluded.modalidad,
      fecha=excluded.fecha,
      url_fuente=excluded.url_fuente,
      flags=excluded.flags,
      riesgo=excluded.riesgo,
      actualizado_en=datetime('now')
  `, c.nog, c.ministerio, c.descripcion, c.contratista, c.nit, c.monto,
     c.modalidad, c.fecha, c.departamento, c.url_fuente, c.flags, c.riesgo);
}

async function main() {
  console.log('=== Scrape Guatecompras (datos reales) ===\n');

  // Eliminar contratos con NOG falsos si existen
  const falsosAntes = queryOne("SELECT COUNT(*) as n FROM contratos WHERE nog LIKE 'NOG-%'").n;
  if (falsosAntes > 0) {
    run("DELETE FROM contratos WHERE nog LIKE 'NOG-%'");
    console.log(`Eliminados ${falsosAntes} contratos con NOG falso.\n`);
  }

  let totalInsertados = 0;
  let browser;

  try {
    // Abrir un único browser para todos los términos
    browser = await openBrowser();
    console.log('Browser abierto (Chrome headed — necesario para Turnstile)\n');

    for (const termino of TERMINOS) {
      console.log(`--- Buscando: "${termino}" ---`);

      const { contratos, errores } = await scrapePaginado({
        termino,
        maxPaginas: 2,
        browser,
        onProgreso: ({ pagina, acumulados }) => {
          process.stdout.write(`\r  Pág ${pagina}: ${acumulados} contratos...`);
        },
      });
      console.log(); // newline after progress

      if (errores > 0) console.warn(`  Errores: ${errores}`);

      if (contratos.length > 0) {
        transaction(() => {
          for (const c of contratos) {
            const recientes = c.nit ? query('SELECT * FROM contratos WHERE nit=? LIMIT 50', c.nit) : [];
            const { score, flags } = calcularRiesgo(c, null, recientes);
            upsertContrato({ ...c, flags: JSON.stringify(flags), riesgo: score });
          }
        });
        console.log(`  Guardados: ${contratos.length} contratos`);
        totalInsertados += contratos.length;
      } else {
        console.log(`  Sin resultados.`);
      }

      // Pequeña pausa entre búsquedas
      if (TERMINOS.indexOf(termino) < TERMINOS.length - 1) {
        await new Promise(r => setTimeout(r, 2000));
      }
    }
  } finally {
    if (browser) {
      await browser.close();
      console.log('\nBrowser cerrado.');
    }
  }

  // Detectar alertas
  console.log('\n--- Detectando alertas ---');
  const alertas = detectarAlertas();
  console.log(`Alertas detectadas: ${alertas}`);

  // Resumen final
  const stats = queryOne(`
    SELECT COUNT(*) as n,
           COUNT(CASE WHEN riesgo >= 20 THEN 1 END) as alto_riesgo,
           COUNT(CASE WHEN modalidad = 'Caso Especial' THEN 1 END) as emergencia
    FROM contratos
  `);

  console.log(`
=== Resultado ===
Total contratos en DB: ${stats.n}
Con señales de riesgo (≥20): ${stats.alto_riesgo}
Modalidad emergencia: ${stats.emergencia}
Alertas: ${alertas}
`);
}

main().catch(e => {
  console.error('FATAL:', e.message);
  process.exit(1);
});
