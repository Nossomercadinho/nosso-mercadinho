import { ORIGEM_FECHAMENTO_PDV, diaPdv, modoTestePdv } from '../domain/pdv-operacao';
import db from '../database/database';
import { integrarFechamentoFinanceiro } from './fechamento-financeiro.service';
import { transacaoCaixa } from './caixas.service';
import { escopoLojaSql } from './escopo-lojas.service';

export class ErroValidacaoFechamento extends Error {}

// A conferência detalhada pertence ao snapshot auditado do fechamento.
// Mantém o contrato das tabelas existentes e os lançamentos antigos intactos.
function comConferencia(row: any) {
  if (!row) return row;
  const { detalhesConferencia, ...fechamento } = row;
  if (detalhesConferencia) {
    const snapshot = JSON.parse(detalhesConferencia);
    if (snapshot.caixa?.versao === 1) fechamento.caixa = snapshot.caixa;
  }
  return fechamento;
}

function calcularConferencia(valor: any) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) {
    throw new ErroValidacaoFechamento('Informe os valores da conferência de caixa.');
  }
  const caixa: any = { versao: 1 };
  const centavos: any = {};
  for (const campo of ['inicial', 'final', 'retiradas', 'itau', 'pagbank']) {
    const bruto = valor[campo];
    const numero = Number(bruto);
    if (bruto == null || !['number', 'string'].includes(typeof bruto) || String(bruto).trim() === ''
      || !Number.isFinite(numero) || numero < 0 || !Number.isSafeInteger(Math.round(numero * 100))) {
      throw new ErroValidacaoFechamento(`Valor inválido em ${campo}.`);
    }
    centavos[campo] = Math.round(numero * 100);
    caixa[campo] = centavos[campo] / 100;
  }
  const dinheiro = centavos.final - centavos.inicial + centavos.retiradas;
  const total = dinheiro + centavos.itau + centavos.pagbank;
  if (!Number.isSafeInteger(dinheiro) || !Number.isSafeInteger(total)) {
    throw new ErroValidacaoFechamento('Valores da conferência excedem o limite permitido.');
  }
  return { caixa, dinheiro: dinheiro / 100, total: total / 100 };
}

function run(sql: string, params: any[] = []) {
  return new Promise<{ lastID: number; changes: number }>((resolve, reject) => {
    db.run(sql, params, function (err) {
      if (err) return reject(err);
      resolve({ lastID: this.lastID, changes: this.changes });
    });
  });
}

function get<T = any>(sql: string, params: any[] = []) {
  return new Promise<T | undefined>((resolve, reject) => {
    db.get(sql, params, (err, row) => {
      if (err) return reject(err);
      resolve(row as T | undefined);
    });
  });
}

function all<T = any>(sql: string, params: any[] = []) {
  return new Promise<T[]>((resolve, reject) => {
    db.all(sql, params, (err, rows) => {
      if (err) return reject(err);
      resolve(rows as T[]);
    });
  });
}

export async function garantirEstruturaFechamento() {
  await run(`
    CREATE TABLE IF NOT EXISTS fechamentos_diarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      data_referencia TEXT NOT NULL,
      loja_id INTEGER NOT NULL,
      dinheiro REAL NOT NULL DEFAULT 0,
      pix REAL NOT NULL DEFAULT 0,
      debito REAL NOT NULL DEFAULT 0,
      credito REAL NOT NULL DEFAULT 0,
      a_prazo REAL NOT NULL DEFAULT 0,
      outros REAL NOT NULL DEFAULT 0,
      total_informado REAL NOT NULL DEFAULT 0,
      executor_id INTEGER,
      usuario_id INTEGER,
      observacao TEXT,
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
      atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(data_referencia, loja_id),
      FOREIGN KEY (loja_id) REFERENCES lojas(id),
      FOREIGN KEY (executor_id) REFERENCES executores(id),
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    )
  `);

  await run(`
    CREATE TABLE IF NOT EXISTS fechamentos_diarios_historico (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fechamento_id INTEGER NOT NULL,
      usuario_id INTEGER,
      motivo TEXT,
      dados_antes TEXT,
      dados_depois TEXT NOT NULL,
      criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (fechamento_id) REFERENCES fechamentos_diarios(id),
      FOREIGN KEY (usuario_id) REFERENCES usuarios(id)
    )
  `);
}

export async function listarFechamentos(lojaId: number, inicio?: string, fim?: string) {
  await garantirEstruturaFechamento();
  const where = ['f.loja_id = ?'];
  const params: any[] = [lojaId];

  if (inicio) {
    where.push('f.data_referencia >= ?');
    params.push(inicio);
  }
  if (fim) {
    where.push('f.data_referencia <= ?');
    params.push(fim);
  }

  const linhas = await all<any>(`
    SELECT
      f.id,
      (SELECT h.dados_depois FROM fechamentos_diarios_historico h
       WHERE h.fechamento_id = f.id ORDER BY h.id DESC LIMIT 1) AS detalhesConferencia,
      f.data_referencia AS dataReferencia,
      f.loja_id AS lojaId,
      l.nome AS lojaNome,
      f.dinheiro,
      f.pix,
      f.debito,
      f.credito,
      f.a_prazo AS aPrazo,
      f.outros,
      f.total_informado AS totalInformado,
      f.executor_id AS executorId,
      e.nome AS executorNome,
      f.usuario_id AS usuarioId,
      u.nome AS usuarioNome,
      f.observacao,
      f.criado_em AS criadoEm,
      f.atualizado_em AS atualizadoEm
    FROM fechamentos_diarios f
    LEFT JOIN lojas l ON l.id = f.loja_id
    LEFT JOIN executores e ON e.id = f.executor_id
    LEFT JOIN usuarios u ON u.id = f.usuario_id
    WHERE ${where.join(' AND ')}
    ORDER BY f.data_referencia DESC, f.id DESC
    LIMIT 366
  `, params);
  return linhas.map(comConferencia);
}

export async function buscarFechamento(data: string, lojaId: number) {
  await garantirEstruturaFechamento();
  const linha = await get<any>(`
    SELECT
      f.id,
      (SELECT h.dados_depois FROM fechamentos_diarios_historico h
       WHERE h.fechamento_id = f.id ORDER BY h.id DESC LIMIT 1) AS detalhesConferencia,
      f.data_referencia AS dataReferencia,
      f.loja_id AS lojaId,
      l.nome AS lojaNome,
      f.dinheiro,
      f.pix,
      f.debito,
      f.credito,
      f.a_prazo AS aPrazo,
      f.outros,
      f.total_informado AS totalInformado,
      f.executor_id AS executorId,
      e.nome AS executorNome,
      f.usuario_id AS usuarioId,
      u.nome AS usuarioNome,
      f.observacao,
      f.criado_em AS criadoEm,
      f.atualizado_em AS atualizadoEm
    FROM fechamentos_diarios f
    LEFT JOIN lojas l ON l.id = f.loja_id
    LEFT JOIN executores e ON e.id = f.executor_id
    LEFT JOIN usuarios u ON u.id = f.usuario_id
    WHERE f.data_referencia = ? AND f.loja_id = ?
    LIMIT 1
  `, [data, lojaId]);
  return comConferencia(linha);
}

export async function salvarFechamento(dados: any) {
  await garantirEstruturaFechamento();
  return transacaoCaixa(async () => {
    const atual = await buscarFechamento(dados.dataReferencia, dados.lojaId);
    if (!dados.origemPdv && (String(atual?.observacao || '').startsWith(ORIGEM_FECHAMENTO_PDV) || String(dados.observacao || '').startsWith(ORIGEM_FECHAMENTO_PDV))) {
      throw new ErroValidacaoFechamento('Fechamento automático do PDV: consulte o histórico de caixas. Não altere manualmente.');
    }
    if (!dados.origemPdv) {
      const sessoes = await all<any>(`SELECT cs.aberto_em AS abertoEm FROM caixas_sessoes cs
        WHERE cs.loja_id=? AND cs.status='ABERTO' AND EXISTS (SELECT 1 FROM auditoria_operacoes a
        WHERE a.modulo='PDV' AND a.acao='ABERTURA_PDV_MATRIZ' AND a.entidade='caixas_sessoes' AND a.entidade_id=cs.id)`, [dados.lojaId]);
      if (sessoes.some(s=>diaPdv(s.abertoEm)===dados.dataReferencia && !modoTestePdv(s.abertoEm))) throw new ErroValidacaoFechamento('PDV aberto nesta data. O fechamento será registrado automaticamente no encerramento.');
    }
    const fechamento = await gravarFechamento(dados, atual);
    const historicoMensal = dados.origemPdv ? null : await registrarFaturamentoMensal(fechamento, atual, dados.usuarioId);
    return { ...fechamento, historicoMensal };
  });
}

const dataOperacional = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });

function datasDaCompetencia(ano: number, mes: number) {
  const data = new Date(Date.UTC(ano, mes, 0));
  const iso = () => data.toISOString().slice(0, 10);
  const diaUtil = () => data.getUTCDay() !== 0 && data.getUTCDay() !== 6
    && !['01-01', '05-01', '11-02'].includes(iso().slice(5));
  const ultimoDia = iso();
  while (!diaUtil()) data.setUTCDate(data.getUTCDate() - 1);
  const ultimoDiaUtil = iso();
  do {
    data.setUTCDate(data.getUTCDate() + 1);
  } while (!diaUtil());
  return { ultimoDia, ultimoDiaUtil, dataLancamento: iso() };
}

export async function sincronizarFaturamentoMensal(ano: number, usuarioId: number, agora = new Date()) {
  const hoje = dataOperacional.format(agora);
  const competencias = [
    { ano: ano - 1, mes: 12 },
    ...Array.from({ length: 12 }, (_, i) => ({ ano, mes: i + 1 })),
  ];
  await transacaoCaixa(async () => {
    for (const competencia of competencias) {
      const { ano, mes } = competencia;
      if (ano < 2026 || (ano === 2026 && mes < 11)) continue;
      const { ultimoDia, ultimoDiaUtil, dataLancamento } = datasDaCompetencia(ano, mes);
      if (hoje < dataLancamento) break;
      await run(
        `INSERT INTO faturamento_mensal (loja_id, ano, mes, valor_centavos, atualizado_por, atualizado_em)
         SELECT f.loja_id, ?, ?, CAST(SUM(ROUND(f.total_informado * 100)) AS BIGINT), ?, ?
         FROM fechamentos_diarios f
         JOIN lojas l ON l.id = f.loja_id AND l.ativo = 1
         JOIN fechamentos_diarios final ON final.loja_id = f.loja_id AND final.data_referencia = ?
         WHERE f.data_referencia BETWEEN ? AND ? AND ${escopoLojaSql('f.loja_id')}
           AND COALESCE(f.observacao, '') NOT LIKE '[PDV-AUTOMATICO]%'
           AND COALESCE(final.observacao, '') NOT LIKE '[PDV-AUTOMATICO]%'
           AND NOT EXISTS (SELECT 1 FROM faturamento_mensal m WHERE m.loja_id = f.loja_id AND m.ano = ? AND m.mes = ?)
         GROUP BY f.loja_id
         HAVING SUM(ROUND(f.total_informado * 100)) BETWEEN 0 AND 999999999999
         ON CONFLICT (loja_id, ano, mes) DO NOTHING`,
        [ano, mes, usuarioId, agora.toISOString(), ultimoDiaUtil, `${ultimoDia.slice(0, 7)}-01`, ultimoDia, ano, mes],
      );
    }
  });
}

async function registrarFaturamentoMensal(
  fechamento: { dataReferencia: string; lojaId: number; totalInformado: number | string },
  anterior: { totalInformado: number | string } | undefined,
  usuarioId: number | null,
) {
  const { dataReferencia, lojaId } = fechamento;
  const competencia = dataReferencia.slice(0, 7);
  if (competencia < '2026-11') return null;

  const [ano, mes] = competencia.split('-').map(Number);
  const { ultimoDia, ultimoDiaUtil, dataLancamento } = datasDaCompetencia(ano, mes);
  if (dataOperacional.format(new Date()) < dataLancamento) {
    return dataReferencia === ultimoDiaUtil ? 'aguardando' : null;
  }
  const fechamentoFinal = dataReferencia === ultimoDiaUtil;
  if (!fechamentoFinal && !await get(
    `SELECT id FROM fechamentos_diarios WHERE loja_id = ? AND data_referencia = ? AND COALESCE(observacao, '') NOT LIKE '[PDV-AUTOMATICO]%'`,
    [lojaId, ultimoDiaUtil],
  )) return null;

  const totais = await all<{ total: number | string }>(
    `SELECT total_informado AS total FROM fechamentos_diarios
     WHERE loja_id = ? AND data_referencia BETWEEN ? AND ? AND COALESCE(observacao, '') NOT LIKE '[PDV-AUTOMATICO]%'`,
    [lojaId, `${competencia}-01`, ultimoDia],
  );
  const centavos = totais.reduce((soma, { total }) => soma + Math.round(Number(total) * 100), 0);
  if (!Number.isSafeInteger(centavos) || centavos < 0 || centavos > 999_999_999_999) {
    return 'valor-invalido';
  }

  const agora = new Date().toISOString();
  const totalAnterior = centavos - Math.round(Number(fechamento.totalInformado) * 100)
    + Math.round(Number(anterior?.totalInformado ?? 0) * 100);
  if (anterior || !fechamentoFinal) {
    // Preserva valores lançados manualmente que divergem da soma anterior.
    const atualizado = await run(
      `UPDATE faturamento_mensal
       SET valor_centavos = ?, atualizado_por = ?, atualizado_em = ?
       WHERE loja_id = ? AND ano = ? AND mes = ? AND valor_centavos = ?`,
      [centavos, usuarioId, agora, lojaId, ano, mes, totalAnterior],
    );
    if (atualizado.changes) return 'registrado';
  }
  if (!fechamentoFinal) {
    const existente = await get(
      'SELECT id FROM faturamento_mensal WHERE loja_id = ? AND ano = ? AND mes = ?',
      [lojaId, ano, mes],
    );
    return existente ? 'ja-informado' : null;
  }
  const resultado = await run(
    `INSERT INTO faturamento_mensal (loja_id, ano, mes, valor_centavos, atualizado_por, atualizado_em)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (loja_id, ano, mes) DO NOTHING`,
    [lojaId, ano, mes, centavos, usuarioId, agora],
  );
  return resultado.changes ? 'registrado' : 'ja-informado';
}

async function gravarFechamento(dados: any, atual: Awaited<ReturnType<typeof buscarFechamento>>) {
  if (atual && String(dados.motivoAlteracao || '').trim().length < 5) {
    throw new ErroValidacaoFechamento('Para alterar um fechamento já salvo, informe um motivo com pelo menos 5 caracteres.');
  }
  let conferencia: ReturnType<typeof calcularConferencia> | null = null;
  if (dados.caixa !== undefined) {
    const loja = await get<any>('SELECT tipo FROM lojas WHERE id = ? AND ativo = 1', [dados.lojaId]);
    if (loja?.tipo !== 'MATRIZ') throw new ErroValidacaoFechamento('A conferência de caixa é exclusiva da Matriz.');
    conferencia = calcularConferencia(dados.caixa);
    dados = { ...dados, dinheiro: conferencia.dinheiro, pix: 0, debito: 0, credito: 0, aPrazo: 0, outros: 0 };
  } else if (atual?.caixa) {
    throw new ErroValidacaoFechamento('Atualize a página para alterar os valores da conferência de caixa.');
  }
  const total = ['dinheiro','pix','debito','credito','aPrazo','outros']
    .reduce((s, k) => s + Number(dados[k] || 0), 0);
  const totalArredondado = conferencia?.total ?? Math.round((total + Number.EPSILON) * 100) / 100;

  if (!atual) {
    const r = await run(`
      INSERT INTO fechamentos_diarios (
        data_referencia, loja_id, dinheiro, pix, debito, credito,
        a_prazo, outros, total_informado, executor_id, usuario_id, observacao
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      dados.dataReferencia, dados.lojaId, dados.dinheiro, dados.pix,
      dados.debito, dados.credito, dados.aPrazo, dados.outros,
      totalArredondado, dados.executorId || null, dados.usuarioId || null,
      dados.observacao || null
    ]);

    const criado = { ...await buscarFechamento(dados.dataReferencia, dados.lojaId), ...(conferencia ? { caixa: conferencia.caixa } : {}) };
    await run(`
      INSERT INTO fechamentos_diarios_historico
        (fechamento_id, usuario_id, motivo, dados_depois)
      VALUES (?, ?, ?, ?)
    `, [r.lastID, dados.usuarioId || null, 'LANÇAMENTO INICIAL', JSON.stringify(criado)]);
    if (!dados.origemPdv) {
      const integrado = await integrarFechamentoFinanceiro(criado, dados.usuarioId);
      if (integrado.estado === 'conflito') throw new ErroValidacaoFechamento('Já existe um fechamento no Financeiro para esta data com outro valor. Confira o lançamento antes de alterar.');
    }
    return criado;
  }

  await run(`
    UPDATE fechamentos_diarios
    SET dinheiro = ?, pix = ?, debito = ?, credito = ?, a_prazo = ?,
        outros = ?, total_informado = ?, executor_id = ?, usuario_id = ?,
        observacao = ?, atualizado_em = CURRENT_TIMESTAMP
    WHERE id = ?
  `, [
    dados.dinheiro, dados.pix, dados.debito, dados.credito, dados.aPrazo,
    dados.outros, totalArredondado, dados.executorId || null,
    dados.usuarioId || null, dados.observacao || null, atual.id
  ]);

  const depois = { ...await buscarFechamento(dados.dataReferencia, dados.lojaId), ...(conferencia ? { caixa: conferencia.caixa } : {}) };
  await run(`
    INSERT INTO fechamentos_diarios_historico
      (fechamento_id, usuario_id, motivo, dados_antes, dados_depois)
    VALUES (?, ?, ?, ?, ?)
  `, [
    atual.id, dados.usuarioId || null,
    dados.motivoAlteracao || 'ALTERAÇÃO MANUAL',
    JSON.stringify(atual), JSON.stringify(depois)
  ]);
  if (!dados.origemPdv) {
    const integrado = await integrarFechamentoFinanceiro(depois, dados.usuarioId);
    if (integrado.estado === 'conflito') throw new ErroValidacaoFechamento('Já existe um fechamento no Financeiro para esta data com outro valor. Confira o lançamento antes de alterar.');
  }
  return depois;
}

export async function listarExecutores() {
  return all<any>(`
    SELECT id, codigo, nome
    FROM executores
    WHERE ativo = 1
    ORDER BY nome
  `);
}
