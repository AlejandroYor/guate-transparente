const { query, queryOne, run, transaction } = require('./db');
const { calcularRiesgo, detectarAlertas } = require('./risk');

const CONTRATISTAS = [
  { nit:'12345678-9', nombre:'SERVICIOS INTEGRALES GUATEMALA S.A.',    fecha_registro:'2018-03-10', riesgo:92, rel:['87654321-0','11223344-5'] },
  { nit:'98765432-1', nombre:'CONSTRUCCIONES EL CERRO VERDE S.A.',     fecha_registro:'2023-12-19', riesgo:89, rel:['55443322-1'] },
  { nit:'55667789-0', nombre:'PROTMED SOLUCIONES S.A.',                fecha_registro:'2023-06-08', riesgo:94, rel:['44332211-8'] },
  { nit:'33445567-8', nombre:'VERDE TOTAL AMBIENTAL S.A.',             fecha_registro:'2017-09-22', riesgo:68, rel:['99887766-3'] },
  { nit:'77889901-2', nombre:'TECNO FUTURO GUATEMALA S.A.',            fecha_registro:'2022-01-15', riesgo:86, rel:['66554433-7','22334455-9','88990011-4'] },
  { nit:'87654321-0', nombre:'CONSERGUATE S.A.',                       fecha_registro:'2019-07-30', riesgo:85, rel:['12345678-9'] },
  { nit:'11223344-5', nombre:'SIG CONSTRUCCIONES GUATEMALA',           fecha_registro:'2020-02-14', riesgo:83, rel:['12345678-9'] },
  { nit:'44332211-8', nombre:'MEDIFAST GUATEMALA S.A.',                fecha_registro:'2023-04-01', riesgo:72, rel:['55667789-0'] },
  { nit:'22334455-1', nombre:'FARMACÉUTICA NACIONAL S.A.',             fecha_registro:'2005-11-15', riesgo:28, rel:[] },
  { nit:'66778899-3', nombre:'ALIMENTOS BÁSICOS DEL SUR S.A.',         fecha_registro:'2013-06-20', riesgo:35, rel:[] },
  { nit:'33221100-7', nombre:'AVIACIÓN TÉCNICA CENTROAMERICANA S.A.',  fecha_registro:'2008-04-12', riesgo:32, rel:[] },
  { nit:'55443322-1', nombre:'CERRO OBRAS GT S.A.',                    fecha_registro:'2022-11-05', riesgo:78, rel:['98765432-1'] },
  { nit:'66554433-7', nombre:'DIGITAL GT S.A.',                        fecha_registro:'2021-08-20', riesgo:70, rel:['77889901-2'] },
  { nit:'44556677-2', nombre:'TEXTIL Y SEGURIDAD GT LTDA.',            fecha_registro:'2021-03-11', riesgo:88, rel:[] },
];

const CONTRATOS_BASE = [
  { nog:'NOG-GT-2024-01847', ministerio:'Salud Pública y Asistencia Social',          descripcion:'Suministro equipo de protección individual — remanente COVID-19',              contratista:'PROTMED SOLUCIONES S.A.',               nit:'55667789-0', monto:45_200_000,  modalidad:'Compra Directa',     fecha:'2024-02-14', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-02231', ministerio:'Comunicaciones, Infraestructura y Vivienda', descripcion:'Pavimentación CA-11 tramo Chiquimula–Jocotán 24km',                           contratista:'CONSTRUCCIONES EL CERRO VERDE S.A.',    nit:'98765432-1', monto:120_500_000, modalidad:'Cotización',          fecha:'2024-01-09', departamento:'Chiquimula'     },
  { nog:'NOG-GT-2024-03015', ministerio:'Educación',                                  descripcion:'Tablets educativas Programa Digital 2024 — 85,000 unidades',                  contratista:'TECNO FUTURO GUATEMALA S.A.',           nit:'77889901-2', monto:67_800_000,  modalidad:'Compra Directa',     fecha:'2024-03-22', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-04128', ministerio:'Gobernación',                                descripcion:'Uniformes y equipo táctico PNC — Lote 2024-A',                                contratista:'TEXTIL Y SEGURIDAD GT LTDA.',           nit:'44556677-2', monto:17_900_000,  modalidad:'Compra Directa',     fecha:'2024-04-05', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-04129', ministerio:'Gobernación',                                descripcion:'Uniformes y equipo táctico PNC — Lote 2024-B',                                contratista:'TEXTIL Y SEGURIDAD GT LTDA.',           nit:'44556677-2', monto:17_900_000,  modalidad:'Compra Directa',     fecha:'2024-04-05', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-04130', ministerio:'Gobernación',                                descripcion:'Uniformes y equipo táctico PNC — Lote 2024-C',                                contratista:'TEXTIL Y SEGURIDAD GT LTDA.',           nit:'44556677-2', monto:17_900_000,  modalidad:'Compra Directa',     fecha:'2024-04-06', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-04131', ministerio:'Gobernación',                                descripcion:'Uniformes y equipo táctico PNC — Lote 2024-D',                                contratista:'TEXTIL Y SEGURIDAD GT LTDA.',           nit:'44556677-2', monto:17_900_000,  modalidad:'Compra Directa',     fecha:'2024-04-06', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-04132', ministerio:'Gobernación',                                descripcion:'Uniformes y equipo táctico PNC — Lote 2024-E',                                contratista:'TEXTIL Y SEGURIDAD GT LTDA.',           nit:'44556677-2', monto:17_900_000,  modalidad:'Compra Directa',     fecha:'2024-04-07', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-05602', ministerio:'Ambiente y Recursos Naturales',              descripcion:'Reforestación Sierra de los Cuchumatanes — 2M árboles nativas',              contratista:'VERDE TOTAL AMBIENTAL S.A.',            nit:'33445567-8', monto:28_300_000,  modalidad:'Licitación Pública',  fecha:'2024-05-18', departamento:'Huehuetenango'  },
  { nog:'NOG-GT-2024-06881', ministerio:'Salud Pública y Asistencia Social',          descripcion:'Medicamentos básicos IGSS — Lista esencial Q2 2024',                         contratista:'FARMACÉUTICA NACIONAL S.A.',            nit:'22334455-1', monto:156_000_000, modalidad:'Licitación Pública',  fecha:'2024-06-01', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-07304', ministerio:'Desarrollo Social',                          descripcion:'Bolsas de alimentos Programa Mi Familia Progresa Q3 2024',                   contratista:'ALIMENTOS BÁSICOS DEL SUR S.A.',        nit:'66778899-3', monto:94_500_000,  modalidad:'Cotización',          fecha:'2024-07-11', departamento:'Escuintla'      },
  { nog:'NOG-GT-2024-08550', ministerio:'Comunicaciones, Infraestructura y Vivienda', descripcion:'Puente vehicular Río Motagua — Km 142 CA-9',                                 contratista:'SERVICIOS INTEGRALES GUATEMALA S.A.',   nit:'12345678-9', monto:287_000_000, modalidad:'Licitación Pública',  fecha:'2024-08-03', departamento:'Zacapa'         },
  { nog:'NOG-GT-2024-09712', ministerio:'Secretaría de Planificación y Programación', descripcion:'Consultoría sistema GIS territorial — Licencias y capacitación',              contratista:'DIGITAL GT S.A.',                       nit:'66554433-7', monto:12_800_000,  modalidad:'Compra Directa',     fecha:'2024-09-14', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-10040', ministerio:'Defensa Nacional',                           descripcion:'Mantenimiento flota aérea — Helicópteros Bell 412',                          contratista:'AVIACIÓN TÉCNICA CENTROAMERICANA S.A.', nit:'33221100-7', monto:38_400_000,  modalidad:'Compra Directa',     fecha:'2024-10-02', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-11231', ministerio:'Comunicaciones, Infraestructura y Vivienda', descripcion:'Rehabilitación puente Río Negro — Carretera RN-14',                          contratista:'CONSERGUATE S.A.',                      nit:'87654321-0', monto:45_600_000,  modalidad:'Cotización',          fecha:'2024-07-25', departamento:'Baja Verapaz'   },
  { nog:'NOG-GT-2024-12004', ministerio:'Salud Pública y Asistencia Social',          descripcion:'Insumos médicos UCE Hospital Roosevelt — Q3 2024',                           contratista:'MEDIFAST GUATEMALA S.A.',               nit:'44332211-8', monto:8_900_000,   modalidad:'Compra Directa',     fecha:'2024-08-30', departamento:'Guatemala'      },
  { nog:'NOG-GT-2023-98812', ministerio:'Educación',                                  descripcion:'Libros de texto primaria — año lectivo 2024',                                contratista:'FARMACÉUTICA NACIONAL S.A.',            nit:'22334455-1', monto:234_000_000, modalidad:'Licitación Pública',  fecha:'2023-11-15', departamento:'Guatemala'      },
  { nog:'NOG-GT-2024-13450', ministerio:'Gobernación',                                descripcion:'Cámaras videovigilancia CCTV — Ciudad Guatemala zonas 1-6',                  contratista:'TECNO FUTURO GUATEMALA S.A.',           nit:'77889901-2', monto:54_200_000,  modalidad:'Compra Directa',     fecha:'2024-09-05', departamento:'Guatemala'      },
];

const MINISTERIOS = [
  { id:'17', nombre:'Salud Pública y Asistencia Social',          presupuesto:8_420_000_000,  ejecutado:7_891_000_000 },
  { id:'16', nombre:'Educación',                                  presupuesto:12_500_000_000, ejecutado:11_230_000_000 },
  { id:'21', nombre:'Comunicaciones, Infraestructura y Vivienda', presupuesto:6_800_000_000,  ejecutado:6_650_000_000 },
  { id:'13', nombre:'Gobernación',                                presupuesto:3_200_000_000,  ejecutado:3_190_000_000 },
  { id:'23', nombre:'Ambiente y Recursos Naturales',              presupuesto:890_000_000,    ejecutado:812_000_000   },
  { id:'30', nombre:'Secretaría de Planificación y Programación', presupuesto:1_200_000_000,  ejecutado:1_155_000_000 },
  { id:'29', nombre:'Desarrollo Social',                          presupuesto:2_100_000_000,  ejecutado:1_980_000_000 },
  { id:'14', nombre:'Defensa Nacional',                           presupuesto:1_850_000_000,  ejecutado:1_820_000_000 },
];

const ALERTAS = [
  { tipo:'FRACCIONAMIENTO', severidad:'critical', descripcion:'TEXTIL Y SEGURIDAD GT LTDA. recibió 5 contratos de Q17.9M en 48 horas — por debajo del umbral de licitación (Q18M). Suma total: Q89.5M.', ministerio:'Gobernación',                                nit:'44556677-2', nogs:['NOG-GT-2024-04128','NOG-GT-2024-04129','NOG-GT-2024-04130','NOG-GT-2024-04131','NOG-GT-2024-04132'] },
  { tipo:'RED EMPRESARIAL',  severidad:'critical', descripcion:'SERVICIOS INTEGRALES GT, CONSERGUATE y SIG CONSTRUCCIONES comparten socios. Contratos conjuntos 2024: Q432M.', ministerio:'Comunicaciones, Infraestructura y Vivienda', nit:'12345678-9', nogs:['NOG-GT-2024-08550','NOG-GT-2024-11231'] },
  { tipo:'PRECIO INFLADO',   severidad:'critical', descripcion:'Mascarillas KN95 adquiridas a Q85/unidad vs Q19/unidad de mercado. Diferencia estimada: Q33.2M.', ministerio:'Salud Pública y Asistencia Social',          nit:'55667789-0', nogs:['NOG-GT-2024-01847'] },
  { tipo:'EMPRESA NUEVA',    severidad:'critical', descripcion:'CONSTRUCCIONES EL CERRO VERDE inscrita el 19/12/2023 — 21 días antes de recibir contrato vial de Q120.5M.', ministerio:'Comunicaciones, Infraestructura y Vivienda', nit:'98765432-1', nogs:['NOG-GT-2024-02231'] },
  { tipo:'EMPRESA FANTASMA', severidad:'high',     descripcion:'TECNO FUTURO GUATEMALA registrada en dirección de local vacío zona 12. Empresas relacionadas sin declaraciones SAT 2022-2023.', ministerio:'Educación',                                  nit:'77889901-2', nogs:['NOG-GT-2024-03015','NOG-GT-2024-13450'] },
  { tipo:'MONOPOLIO',        severidad:'high',     descripcion:'VERDE TOTAL AMBIENTAL ganó el 100% de licitaciones ambientales del MARN en 3 años. Cero competidores en últimas 6 licitaciones.', ministerio:'Ambiente y Recursos Naturales',              nit:'33445567-8', nogs:['NOG-GT-2024-05602'] },
];

function seed() {
  console.log('[SEED] Contratistas...');
  transaction(() => {
    for (const c of CONTRATISTAS) {
      run(`INSERT OR REPLACE INTO contratistas (nit,nombre,fecha_registro,total_contratos,monto_total,contratos_directos,licitaciones_ganadas,riesgo,alertas,nits_relacionados)
           VALUES (?,?,?,0,0,0,0,?,'[]',?)`,
          c.nit, c.nombre, c.fecha_registro, c.riesgo, JSON.stringify(c.rel));
    }
  });

  console.log('[SEED] Contratos + scoring...');
  transaction(() => {
    for (const c of CONTRATOS_BASE) {
      const contratista = c.nit ? queryOne('SELECT * FROM contratistas WHERE nit=?', c.nit) : null;
      const recientes   = CONTRATOS_BASE.filter(x => x.nit === c.nit && x.nog !== c.nog);
      const { score, flags } = calcularRiesgo(c, contratista, recientes);
      run(`INSERT OR REPLACE INTO contratos (nog,ministerio,descripcion,contratista,nit,monto,modalidad,fecha,departamento,url_fuente,flags,riesgo)
           VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
          c.nog, c.ministerio, c.descripcion, c.contratista, c.nit, c.monto,
          c.modalidad, c.fecha, c.departamento||null,
          /^\d{7,12}$/.test(c.nog) ? `https://guatecompras.gt/concursos/detalleLlNegocio.aspx?nog=${c.nog}` : null,
          JSON.stringify(flags), score);
    }
  });

  console.log('[SEED] Actualizando estadísticas de contratistas...');
  transaction(() => {
    for (const c of CONTRATISTAS) {
      run(`UPDATE contratistas SET
             total_contratos      = (SELECT COUNT(*) FROM contratos WHERE contratos.nit = contratistas.nit),
             monto_total          = (SELECT COALESCE(SUM(monto),0) FROM contratos WHERE contratos.nit = contratistas.nit),
             contratos_directos   = (SELECT COUNT(*) FROM contratos WHERE contratos.nit = contratistas.nit AND modalidad = 'Compra Directa'),
             licitaciones_ganadas = (SELECT COUNT(*) FROM contratos WHERE contratos.nit = contratistas.nit AND modalidad = 'Licitación Pública')
           WHERE nit = ?`, c.nit);
    }
  });

  console.log('[SEED] Ministerios...');
  transaction(() => {
    for (const m of MINISTERIOS) {
      run('INSERT OR REPLACE INTO ministerios (id,nombre,presupuesto,ejecutado,riesgo,contratos) VALUES (?,?,?,?,0,0)',
          m.id, m.nombre, m.presupuesto, m.ejecutado);
    }
  });

  console.log('[SEED] Alertas...');
  transaction(() => {
    for (const a of ALERTAS) {
      run('INSERT OR IGNORE INTO alertas (tipo,severidad,descripcion,ministerio,nit,nogs) VALUES (?,?,?,?,?,?)',
          a.tipo, a.severidad, a.descripcion, a.ministerio, a.nit, JSON.stringify(a.nogs));
    }
  });

  const extras = detectarAlertas();

  console.log(`
[SEED] Listo:
  Contratos:    ${queryOne('SELECT COUNT(*) as n FROM contratos').n}
  Contratistas: ${queryOne('SELECT COUNT(*) as n FROM contratistas').n}
  Ministerios:  ${queryOne('SELECT COUNT(*) as n FROM ministerios').n}
  Alertas:      ${queryOne('SELECT COUNT(*) as n FROM alertas').n} (${extras} auto-detectadas)
  `);
}

seed();
