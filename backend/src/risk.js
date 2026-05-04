const { query, queryOne, run, transaction } = require('./db');

// Umbral real Guatemala (Ley de Contrataciones Decreto 57-92 + modificaciones)
const UMBRAL_LICITACION_GTQ = 900_000;   // Sobre este monto exige licitación pública
const UMBRAL_COTIZACION_GTQ = 90_000;    // Sobre este monto exige cotización

const DIAS_EMPRESA_MUY_NUEVA = 90;
const DIAS_EMPRESA_NUEVA     = 365;

/**
 * Calcula riesgo de corrupción para un contrato.
 * Score 0–100: mayor = más señales de irregularidad.
 */
function calcularRiesgo(contrato, contratista = null, contratosRecientes = []) {
  let score = 0;
  const flags = [];
  const detalle = {};

  /* 1. MODALIDAD — penalizar CD/Cotización cuando el monto exige licitación */
  const mod = (contrato.modalidad || '').toLowerCase();
  if (mod.includes('compra directa')) {
    if (contrato.monto > UMBRAL_LICITACION_GTQ) {
      score += 30; // CD con monto que exige licitación = señal fuerte
      flags.push('Compra directa con monto que exige licitación pública');
      detalle.modalidad = 30;
    } else if (contrato.monto > UMBRAL_COTIZACION_GTQ) {
      score += 20;
      flags.push('Compra directa con monto que exige cotización');
      detalle.modalidad = 20;
    } else {
      score += 8;
      detalle.modalidad = 8;
    }
  } else if (mod.includes('cotización')) {
    if (contrato.monto > UMBRAL_LICITACION_GTQ) {
      score += 22;
      flags.push('Cotización cuando monto exige licitación pública');
      detalle.modalidad = 22;
    } else {
      score += 5;
      detalle.modalidad = 5;
    }
  } else if (mod.includes('caso especial')) {
    score += 25;
    flags.push('Modalidad de emergencia — caso especial');
    detalle.modalidad = 25;
  }

  /* 2. EMPRESA NUEVA — días entre registro y fecha del contrato */
  if (contratista?.fecha_registro && contrato.fecha) {
    const dias = diasEntreContratoYRegistro(contratista.fecha_registro, contrato.fecha);
    if (dias >= 0 && dias < DIAS_EMPRESA_MUY_NUEVA) {
      score += 25;
      flags.push(`Empresa creada ${dias} días antes del contrato`);
      detalle.empresa_nueva = 25;
    } else if (dias >= 0 && dias < DIAS_EMPRESA_NUEVA) {
      score += 15;
      flags.push(`Empresa con ${Math.round(dias / 30)} meses al momento del contrato`);
      detalle.empresa_nueva = 15;
    }
  }

  /* 3. FRACCIONAMIENTO — múltiples contratos al mismo NIT+ministerio en 30 días */
  if (contrato.nit && contratosRecientes.length > 0) {
    const contratoMs = new Date(contrato.fecha).getTime();
    const mismaNIT   = contratosRecientes.filter(c =>
      c.nit === contrato.nit &&
      c.nog !== contrato.nog &&
      c.ministerio === contrato.ministerio
    );
    const ventana30 = mismaNIT.filter(c => {
      const diff = Math.abs(new Date(c.fecha).getTime() - contratoMs);
      return diff <= 30 * 86_400_000;
    });

    if (ventana30.length >= 4) {
      score += 25;
      const suma = ventana30.reduce((s, c) => s + (c.monto || 0), 0) + contrato.monto;
      flags.push(`Concentración severa: ${ventana30.length + 1} contratos en 30 días (Q${(suma / 1e6).toFixed(1)}M total)`);
      detalle.fraccionamiento = 25;
    } else if (ventana30.length >= 2) {
      score += 15;
      flags.push(`${ventana30.length + 1} contratos al mismo ministerio en 30 días`);
      detalle.fraccionamiento = 15;
    }
  }

  /* 4. MONOPOLIO / HISTORIAL SIN CONCURSO */
  if (contratista) {
    const total    = contratista.total_contratos || 0;
    const directas = contratista.contratos_directos || 0;
    const licit    = contratista.licitaciones_ganadas || 0;

    if (total >= 3 && licit === 0) {
      score += 12;
      flags.push('Sin ninguna licitación ganada — 100% adjudicaciones directas');
      detalle.monopolio = 12;
    } else if (total >= 5 && directas / total > 0.75) {
      score += 8;
      flags.push(`${Math.round((directas / total) * 100)}% de contratos sin proceso competitivo`);
      detalle.monopolio = 8;
    }
  }

  /* 5. RED EMPRESARIAL — socios compartidos */
  if (contratista) {
    const rel = JSON.parse(contratista.nits_relacionados || '[]');
    if (rel.length >= 3) {
      score += 12;
      flags.push(`Red empresarial: ${rel.length} empresas con socios comunes`);
      detalle.red = 12;
    } else if (rel.length >= 1) {
      score += 6;
      flags.push(`Vinculada a ${rel.length} empresa(s) contratista(s)`);
      detalle.red = 6;
    }
  }

  /* 6. TEMPORALIDAD ELECTORAL */
  const anioC = new Date(contrato.fecha).getFullYear();
  const mesC  = new Date(contrato.fecha).getMonth() + 1;
  const electoral = (anioC - 2019) % 4 === 0;
  if (electoral && mesC >= 5 && mesC <= 9) {
    score += 5;
    flags.push('Periodo electoral (mayo–septiembre año electoral)');
    detalle.temporal = 5;
  }
  if (electoral && mesC >= 11) {
    score += 4;
    flags.push('Fin de periodo de gobierno');
    detalle.temporal = (detalle.temporal || 0) + 4;
  }

  /* 7. MONTO DESPROPORCIONADO SIN CONCURSO */
  if (mod.includes('compra directa') && contrato.monto > UMBRAL_LICITACION_GTQ) {
    if (contrato.monto > 100_000_000) { score += 10; flags.push(`Q${(contrato.monto / 1e6).toFixed(0)}M sin licitación — monto muy elevado`); detalle.monto = 10; }
    else if (contrato.monto > 20_000_000)  { score += 7;  flags.push(`Q${(contrato.monto / 1e6).toFixed(0)}M sin licitación`); detalle.monto = 7; }
    else if (contrato.monto > 5_000_000)   { score += 4;  flags.push(`Q${(contrato.monto / 1e6).toFixed(1)}M sin licitación`); detalle.monto = 4; }
  }

  return { score: Math.min(100, Math.round(score)), flags, detalle };
}

function detectarAlertas() {
  let nuevas = 0;

  // Fraccionamiento: ≥3 contratos mismo NIT+ministerio en 7 días
  const rows = query(`
    SELECT nit, ministerio, COUNT(*) as n, SUM(monto) as total,
           GROUP_CONCAT(nog) as nogs, MIN(fecha) as f_min, MAX(fecha) as f_max
    FROM contratos
    WHERE nit IS NOT NULL AND nit != ''
    GROUP BY nit, ministerio
    HAVING n >= 3 AND (julianday(f_max) - julianday(f_min)) <= 7
  `);

  for (const row of rows) {
    const existe = queryOne(
      "SELECT id FROM alertas WHERE tipo='FRACCIONAMIENTO' AND nit=? AND ministerio=? AND resuelta=0",
      row.nit, row.ministerio
    );
    if (!existe) {
      run('INSERT INTO alertas (tipo,severidad,descripcion,ministerio,nit,nogs) VALUES (?,?,?,?,?,?)',
        'FRACCIONAMIENTO', 'critical',
        `${row.n} contratos de NIT ${row.nit} en ${row.ministerio} en 7 días. Total: Q${(row.total/1e6).toFixed(1)}M.`,
        row.ministerio, row.nit, JSON.stringify(row.nogs.split(',')));
      nuevas++;
    }
  }

  return nuevas;
}

function recalcularTodos() {
  const contratos = query('SELECT * FROM contratos');
  transaction(() => {
    for (const c of contratos) {
      const contratista = c.nit ? queryOne('SELECT * FROM contratistas WHERE nit=?', c.nit) : null;
      const recientes   = c.nit ? query('SELECT * FROM contratos WHERE nit=? AND nog!=?', c.nit, c.nog) : [];
      const { score, flags } = calcularRiesgo(c, contratista, recientes);
      run("UPDATE contratos SET riesgo=?, flags=?, actualizado_en=datetime('now') WHERE nog=?",
          score, JSON.stringify(flags), c.nog);
    }
  });
  return contratos.length;
}

function diasDesde(fechaStr) {
  if (!fechaStr) return 9999;
  return Math.floor((Date.now() - new Date(fechaStr).getTime()) / 86_400_000);
}

function diasEntreContratoYRegistro(fechaRegistro, fechaContrato) {
  if (!fechaRegistro || !fechaContrato) return 9999;
  return Math.floor((new Date(fechaContrato) - new Date(fechaRegistro)) / 86_400_000);
}

module.exports = { calcularRiesgo, detectarAlertas, recalcularTodos };
