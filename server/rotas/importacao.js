// Importação de pré-fichas pela tela (Configurações → Importar pré-fichas). Só administrador.
//   1) simular: envia o arquivo (CSV ou Excel) e recebe o relatório, SEM gravar nada;
//   2) aplicar: confirma a importação do arquivo simulado (grava tudo numa única transação);
//   3) lotes / desfazer: lista as importações e desfaz uma.
import { randomBytes } from 'node:crypto'
import { transacao } from '../db.js'
import { aplicar, COLUNAS_DE_TIPO, COLUNAS_OBRIGATORIAS, desfazer, lerPlanilha, loteNovo, planejar, relatorios } from '../importacao.js'

const MAX_ARQUIVO = 40 * 1024 * 1024
const VALIDADE_MS = 30 * 60 * 1000
const RELATORIOS = ['quarentena.csv', 'ignoradas.csv', 'revisar.csv', 'resumo.txt']

export default async function rotasImportacao(app) {
  const { pool } = app
  const soAdmin = () => ({ onRequest: [app.exigirLogin, app.exigirAdmin] })
  // o arquivo chega como o próprio corpo da requisição (o navegador envia como application/octet-stream)
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: MAX_ARQUIVO }, (req, corpo, feito) => feito(null, corpo))

  // arquivos simulados esperando confirmação (só na memória, por administrador, 30 minutos)
  const pendentes = new Map()   // token -> { usuario, buffer, nome, expira, relatorios }
  const limpar = () => { const agora = Date.now(); for (const [t, p] of pendentes) if (p.expira < agora) pendentes.delete(t) }
  setInterval(limpar, 5 * 60 * 1000).unref()
  let importando = false

  app.post('/api/admin/importacao/simular', { ...soAdmin(), bodyLimit: MAX_ARQUIVO, config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    if (!Buffer.isBuffer(req.body) || req.body.length < 20) return reply.code(400).send({ mensagem: 'Envie um arquivo CSV ou Excel (.xlsx).' })
    let lido
    try { lido = lerPlanilha(req.body) } catch (e) { return reply.code(400).send({ mensagem: e.message }) }
    const faltam = [...COLUNAS_OBRIGATORIAS.filter((c) => !lido.cabecalho.includes(c)), ...(COLUNAS_DE_TIPO.some((c) => lido.cabecalho.includes(c)) ? [] : ['data da pré-ficha / aguardando acampamento / onde fui campista'])]
    if (faltam.length) {
      return reply.code(400).send({ mensagem: `Faltam colunas no arquivo: ${faltam.join(', ')}.`, faltam, encontradas: lido.cabecalho.filter(Boolean).slice(0, 80) })
    }
    if (!lido.registros.length) return reply.code(400).send({ mensagem: 'O arquivo não tem nenhuma linha de dados.' })
    const plano = await planejar(pool, lido.registros)
    limpar()
    for (const [t, p] of pendentes) if (p.usuario === req.usuario.id) pendentes.delete(t)      // um arquivo por administrador
    if (pendentes.size >= 5) return reply.code(429).send({ mensagem: 'Há simulações demais em andamento. Tente de novo em alguns minutos.' })
    const token = randomBytes(24).toString('base64url')
    const nome = String(req.headers['x-nome-arquivo'] ?? 'planilha').replace(/[^\w.\- ]/g, '_').slice(0, 120)
    pendentes.set(token, { usuario: req.usuario.id, buffer: req.body, nome, expira: Date.now() + VALIDADE_MS, relatorios: relatorios(plano) })
    req.log.info({ por: req.usuario.email, linhas: plano.resumo.linhas, importar: plano.resumo.importar }, 'Simulação de importação de fichas')
    return {
      token, arquivo: nome, resumo: plano.resumo,
      quarentena: plano.quarentena.slice(0, 30).map(({ valores, ...q }) => q), ignoradas: plano.ignoradas.slice(0, 10),
      edicoesNovas: plano.edicoesNovas.length, tribosNovas: plano.tribosNovas.map((t) => t.nome),
    }
  })

  app.get('/api/admin/importacao/relatorio/:nome', soAdmin(), async (req, reply) => {
    const p = pendentes.get(String(req.query.token ?? ''))
    if (!p || p.usuario !== req.usuario.id || p.expira < Date.now() || !RELATORIOS.includes(req.params.nome)) return reply.code(404).send({ mensagem: 'Relatório não encontrado (simule o arquivo de novo).' })
    reply.header('Content-Disposition', `attachment; filename="${req.params.nome}"`)
    reply.header('Cache-Control', 'no-store')
    return reply.type(req.params.nome.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'text/plain; charset=utf-8').send(p.relatorios[req.params.nome])
  })

  app.post('/api/admin/importacao/aplicar', { ...soAdmin(), config: { rateLimit: { max: 10, timeWindow: '1 hour' } } }, async (req, reply) => {
    const token = String(req.body?.token ?? '')
    const p = pendentes.get(token)
    if (!p || p.usuario !== req.usuario.id || p.expira < Date.now()) return reply.code(404).send({ mensagem: 'A simulação venceu ou não existe. Envie o arquivo de novo para simular.' })
    if (importando) return reply.code(409).send({ mensagem: 'Já há uma importação em andamento.' })
    importando = true
    try {
      // o plano é refeito agora: o sistema pode ter mudado desde a simulação (ex.: alguém já foi cadastrado)
      const plano = await planejar(pool, lerPlanilha(p.buffer).registros)
      if (!plano.importar.length) return reply.code(400).send({ mensagem: 'Não há nenhuma ficha nova para importar (todas já existem ou estão em quarentena).' })
      const lote = loteNovo()
      const resumo = await aplicar(pool, plano, { lote, arquivo: p.nome, por: req.usuario.email })
      pendentes.delete(token)
      req.log.info({ por: req.usuario.email, lote, fichas: resumo.gravadas }, 'Fichas importadas')
      const { ids, ...semIds } = resumo
      return { lote, resumo: semIds }
    } catch (e) {
      req.log.error({ err: e.message }, 'Falha ao importar fichas')
      return reply.code(500).send({ mensagem: `Não foi possível importar (nada foi gravado): ${e.message}` })
    } finally { importando = false }
  })

  app.get('/api/admin/importacao/lotes', soAdmin(), async () => {
    const { rows } = await pool.query(
      `select i.lote, i.criado_em, i.arquivo, i.por,
              (select count(*)::int from pre_fichas p where p.importada_lote = i.lote) as fichas,
              (select count(*)::int from pre_fichas p where p.importada_lote = i.lote
                  and (p.atualizado_em is not null or p.conjuge_id is not null
                       or (p.participante_id is not null and not exists (select 1 from participantes c where c.id = p.participante_id and c.importada_lote = i.lote and c.ultimo_login is null))
                       or exists (select 1 from pre_fichas_historico h where h.pre_ficha_id = p.id and h.tipo <> 'inscricao'))) as alteradas
         from importacoes i order by i.criado_em desc limit 50`)
    return rows
  })

  app.delete('/api/admin/importacao/lotes/:lote', { ...soAdmin(), config: { rateLimit: { max: 20, timeWindow: '1 hour' } } }, async (req, reply) => {
    const lote = String(req.params.lote)
    try {
      const r = await desfazer(pool, lote, { forcar: req.query.forcar === '1' })
      req.log.info({ por: req.usuario.email, lote, fichas: r.fichas }, 'Importação desfeita')
      return r
    } catch (e) {
      if (/não encontrado/.test(e.message)) return reply.code(404).send({ mensagem: e.message })
      if (/já foram alteradas/.test(e.message)) return reply.code(409).send({ mensagem: e.message, precisaForcar: true })
      throw e
    }
  })

  // ---------------- Pendências da importação: linhas que não entraram (corrigir e importar) e fichas para conferir
  // Campos da linha original que dá para corrigir na tela (o resto da linha fica como veio da planilha)
  const EDITAVEIS = ['nome', 'cpf', 'data de nascimento', 'sexo', 'estado civil', 'telefone', 'data da pre-ficha', 'aguardando acampamento',
    'onde fui campista', 'nome do conjuge', 'cpf do conjuge', 'cidade', 'estado', 'bairro']

  app.get('/api/admin/importacao/pendencias', soAdmin(), async () => {
    const { rows } = await pool.query(`
      select x.id, x.lote, x.tipo, x.linha, x.motivo, x.situacao, x.observacao, x.resolvido_em, u.nome as resolvido_por, x.pre_ficha_id,
             coalesce(p.nome_completo, x.valores->>'nome') as nome, coalesce(p.modalidade, x.valores->>'aguardando acampamento') as modalidade
        from importacao_pendencias x left join pre_fichas p on p.id = x.pre_ficha_id left join usuarios u on u.id = x.resolvido_por
       order by (x.situacao = 'pendente') desc, x.tipo desc, x.linha`)
    return rows
  })

  app.get('/api/admin/importacao/pendencias/:id', soAdmin(), async (req, reply) => {
    const { rows: [x] } = await pool.query('select id, lote, tipo, linha, motivo, situacao, valores, pre_ficha_id from importacao_pendencias where id = $1', [Number(req.params.id) || 0])
    if (!x) return reply.code(404).send({ mensagem: 'Pendência não encontrada.' })
    return { ...x, editaveis: EDITAVEIS }
  })

  // Corrige a linha e tenta importar de novo (mesmas regras da importação, no mesmo lote). Se ainda não der, diz o motivo.
  app.post('/api/admin/importacao/pendencias/:id/importar', { ...soAdmin(), config: { rateLimit: { max: 120, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { rows: [x] } = await pool.query(`select * from importacao_pendencias where id = $1 and tipo = 'quarentena' and situacao = 'pendente'`, [Number(req.params.id) || 0])
    if (!x) return reply.code(404).send({ mensagem: 'Pendência não encontrada (ou já resolvida).' })
    const valores = { ...(x.valores ?? {}) }
    for (const [k, v] of Object.entries(req.body?.valores ?? {})) {
      if (EDITAVEIS.includes(k) && typeof v === 'string' && v.length <= 2000) valores[k] = v.trim()
    }
    await pool.query('update importacao_pendencias set valores = $2 where id = $1', [x.id, JSON.stringify(valores)])   // guarda a correção mesmo se ainda não der
    if (importando) return reply.code(409).send({ mensagem: 'Há uma importação em andamento. Tente de novo em instantes.' })
    importando = true
    try {
      const plano = await planejar(pool, [{ numero: x.linha, valores }])
      if (plano.quarentena.length) return reply.code(400).send({ mensagem: `Ainda não dá para importar: ${plano.quarentena[0].motivo}` })
      if (plano.ignoradas.length) return reply.code(409).send({ mensagem: 'Já existe uma pré-ficha ativa com este CPF no sistema. Se for a mesma pessoa, descarte esta pendência.' })
      const r = await aplicar(pool, plano, { lote: x.lote, anexar: true, por: req.usuario.email })
      const fichaId = r.ids[0]
      const alertas = plano.importar[0].alertas
      await transacao(pool, async (db) => {
        await db.query(`update importacao_pendencias set situacao = 'importada', pre_ficha_id = $2, resolvido_por = $3, resolvido_em = now() where id = $1`, [x.id, fichaId, req.usuario.id])
        if (alertas.length) await db.query(`insert into importacao_pendencias (lote, tipo, linha, motivo, pre_ficha_id) values ($1, 'conferir', $2, $3, $4)`, [x.lote, x.linha, alertas.join('\n').slice(0, 2000), fichaId])
      })
      req.log.info({ por: req.usuario.email, lote: x.lote, linha: x.linha }, 'Pendência da importação corrigida e importada')
      return { ok: true, preFichaId: fichaId, tipo: plano.importar[0].tipo, alertas }
    } finally { importando = false }
  })

  app.post('/api/admin/importacao/pendencias/:id/resolver', soAdmin(), async (req, reply) => {
    const acao = req.body?.acao
    const obs = typeof req.body?.observacao === 'string' ? req.body.observacao.trim().slice(0, 500) : ''
    if (acao === 'descartar' && obs.length < 5) return reply.code(400).send({ mensagem: 'Escreva por que esta linha não será importada (pelo menos 5 caracteres).' })
    const situacao = { descartar: 'descartada', conferida: 'conferida', reabrir: 'pendente' }[acao]
    if (!situacao) return reply.code(400).send({ mensagem: 'Ação inválida.' })
    const tipoOk = { descartar: "tipo = 'quarentena' and situacao = 'pendente'", conferida: "tipo = 'conferir' and situacao = 'pendente'", reabrir: "situacao in ('descartada', 'conferida')" }[acao]
    const { rowCount } = await pool.query(`update importacao_pendencias set situacao = $2, observacao = nullif($3, ''),
        resolvido_por = case when $2 = 'pendente' then null else $4::bigint end, resolvido_em = case when $2 = 'pendente' then null else now() end
      where id = $1 and ${tipoOk}`, [Number(req.params.id) || 0, situacao, obs, req.usuario.id])
    if (!rowCount) return reply.code(404).send({ mensagem: 'Pendência não encontrada (ou já resolvida).' })
    return { ok: true }
  })
}
