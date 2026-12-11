// Integração com o Quadrante (sistema de gestão das missões do acampamento).
//
// Configurações → Integração com o Quadrante (admin): gerar e revogar a chave.
// API (chamada pelo servidor do Quadrante, com "Authorization: Bearer <chave>"):
//   GET  /api/integracao/v1/status                              confere a chave; devolve versão, modalidades e tribos
//   PUT  /api/integracao/v1/missoes/:missaoId                   cria ou atualiza o acampamento da missão
//   PUT  /api/integracao/v1/missoes/:missaoId/participantes     "Liberar Evangelização": quem está nas fichas da missão
//                                                               sai da fila (participou, com a tribo); quem saiu das
//                                                               fichas volta para a fila (só registros feitos pelo Quadrante)
//   POST /api/integracao/v1/missoes/:missaoId/conferir-cpf      ficha online do Quadrante: o CPF tem pré-ficha? (nome,
//                                                               status e se é da modalidade do acampamento da missão)
//   POST /api/integracao/v1/fotos/consultar                     quais pessoas do Quadrante têm foto na conta daqui
//                                                               (pelo CPF; sem CPF, pelo nome + telefone, se só um casar)
//   GET  /api/integracao/v1/fotos/:id                           a foto (JPEG) de uma conta devolvida na consulta
import { MODALIDADES } from '../../shared/opcoes.js'
import { transacao } from '../db.js'
import { carregarMarca } from '../marca.js'
import { licencaAtivada } from '../licenca.js'
import { casarTribo } from '../importacao.js'
import { chaveDoCabecalho, cpfLimpo, gerarChave, hashChave, nomeComparavel, telefoneFinal, triboSemPrefixo } from '../integracao.js'
import { cabecalhosFoto, lerFoto } from '../foto.js'
import { nomeAcampamento, registrarParticipacao, removerParticipacao, validarAcampamento } from './acampamentos.js'

const MAX_PARTICIPANTES = 3000
const MAX_PESSOAS_FOTO = 5000
const NOTA = ' (pelo Quadrante)'

export default async function rotasIntegracao(app) {
  const { pool } = app
  // liga/desliga por acampamento no painel central (INTEGRACAO_QUADRANTE no .env); lido a cada requisição
  const ligada = () => app.config.integracaoQuadrante === true
  const DESLIGADA = 'A integração com o Quadrante está desligada neste acampamento (o responsável liga no painel central da VM).'

  // ---------------------------------------------------------------- tela de configurações (admin)
  const admin = () => ({ onRequest: [app.exigirAdmin] })
  const adminLigada = () => ({ onRequest: [app.exigirAdmin, async (req, reply) => {
    if (!ligada()) return reply.code(403).send({ mensagem: DESLIGADA })
  }] })

  app.get('/api/admin/integracao', admin(), async () => {
    if (!ligada()) return { disponivel: false }
    const { rows } = await pool.query(
      `select k.id, k.nome, k.prefixo, k.criado_em, k.ultimo_uso_em, u.nome as criado_por
         from integracao_chaves k left join usuarios u on u.id = k.criado_por
        where k.revogada_em is null order by k.criado_em desc`)
    const { rows: [{ ligados }] } = await pool.query(
      'select count(*)::int ligados from acampamentos where quadrante_missao_id is not null')
    return { disponivel: true, chaves: rows, acampamentosLigados: ligados }
  })

  // Gera uma chave nova (a anterior deixa de valer). A chave só aparece nesta resposta.
  app.post('/api/admin/integracao/chave', { ...adminLigada(), config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req) => {
    const { chave, hash, prefixo } = gerarChave()
    await transacao(pool, async (db) => {
      await db.query('update integracao_chaves set revogada_em = now() where revogada_em is null')
      await db.query('insert into integracao_chaves (chave_hash, prefixo, criado_por) values ($1, $2, $3)', [hash, prefixo, req.usuario.id])
    })
    req.log.info({ usuario: req.usuario.id }, 'chave de integração do Quadrante gerada')
    return { chave, prefixo }
  })

  app.delete('/api/admin/integracao/chave', adminLigada(), async (req) => {
    const r = await pool.query('update integracao_chaves set revogada_em = now() where revogada_em is null')
    req.log.info({ usuario: req.usuario.id }, 'chave de integração do Quadrante revogada')
    return { ok: true, revogadas: r.rowCount }
  })

  // ---------------------------------------------------------------- API do Quadrante
  const exigirChave = async (req, reply) => {
    if (!ligada()) return reply.code(404).send({ mensagem: DESLIGADA })
    const chave = chaveDoCabecalho(req.headers.authorization)
    if (!chave) return reply.code(401).send({ mensagem: 'Chave de integração ausente ou inválida.' })
    const { rows: [k] } = await pool.query(
      'update integracao_chaves set ultimo_uso_em = now() where chave_hash = $1 and revogada_em is null returning id',
      [hashChave(chave)])
    if (!k) return reply.code(401).send({ mensagem: 'Chave de integração inválida ou revogada. Gere outra em Configurações → Integração com o Quadrante.' })
    if (!(await licencaAtivada(pool))) return reply.code(403).send({ mensagem: 'O sistema de pré-fichas ainda não foi ativado.' })
  }
  const api = (max = 60) => ({ onRequest: [exigirChave], config: { rateLimit: { max, timeWindow: '1 minute' } } })
  const missaoId = (req) => {
    const n = Number(req.params.missaoId)
    return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : null
  }

  app.get('/api/integracao/v1/status', api(), async () => {
    const marca = await carregarMarca(pool)
    return {
      ok: true,
      acampamento: marca.nome,
      modalidades: MODALIDADES.map((m) => m.valor),
      tribos: marca.tribos.map((t) => t.nome),
    }
  })

  // Cria ou atualiza o acampamento da missão. Se já existe um acampamento com o mesmo número e modalidade
  // (cadastrado à mão), ele é ligado à missão em vez de duplicar.
  app.put('/api/integracao/v1/missoes/:missaoId', api(), async (req, reply) => {
    const id = missaoId(req)
    if (!id) return reply.code(400).send({ mensagem: 'Missão inválida.' })
    const corpo = { ...req.body, modalidade: String(req.body?.modalidade ?? '').toLowerCase() }
    const v = validarAcampamento(corpo)
    if (v.erro) return reply.code(400).send({ mensagem: v.erro })
    try {
      return await transacao(pool, async (db) => {
        const { rows: [ligado] } = await db.query('select * from acampamentos where quadrante_missao_id = $1 for update', [id])
        const { rows: [igual] } = await db.query(
          'select * from acampamentos where modalidade = $1 and numero = $2 for update', [v.modalidade, v.numero])
        if (igual && igual.quadrante_missao_id && igual.quadrante_missao_id !== id) {
          const e = new Error('conflito'); e.mensagem = `O ${nomeAcampamento(v)} já está ligado a outra missão do Quadrante.`; throw e
        }
        if (ligado) {
          if (igual && igual.id !== ligado.id) {
            const e = new Error('conflito'); e.mensagem = `Já existe o ${nomeAcampamento(v)} aqui. Ajuste o número ou a modalidade da missão.`; throw e
          }
          const { rows: [a] } = await db.query(
            `update acampamentos set numero = $1, modalidade = $2, data_inicio = $3, data_fim = $4 where id = $5 returning *`,
            [v.numero, v.modalidade, v.data_inicio, v.data_fim, ligado.id])
          return { acao: 'atualizado', acampamento: a, nome: nomeAcampamento(a) }
        }
        if (igual) {
          const { rows: [a] } = await db.query(
            `update acampamentos set quadrante_missao_id = $1,
               data_inicio = coalesce($2, data_inicio), data_fim = coalesce($3, data_fim) where id = $4 returning *`,
            [id, v.data_inicio, v.data_fim, igual.id])
          return { acao: 'ligado', acampamento: a, nome: nomeAcampamento(a) }
        }
        const { rows: [a] } = await db.query(
          `insert into acampamentos (numero, modalidade, data_inicio, data_fim, observacao, quadrante_missao_id)
           values ($1, $2, $3, $4, 'Criado pelo Quadrante', $5) returning *`,
          [v.numero, v.modalidade, v.data_inicio, v.data_fim, id])
        reply.code(201)
        return { acao: 'criado', acampamento: a, nome: nomeAcampamento(a) }
      })
    } catch (e) {
      if (e.mensagem) return reply.code(409).send({ mensagem: e.mensagem })
      throw e
    }
  })

  // "Liberar Evangelização" no Quadrante: a lista completa de quem está nas fichas da missão.
  app.put('/api/integracao/v1/missoes/:missaoId/participantes', { ...api(20), bodyLimit: 1024 * 1024 }, async (req, reply) => {
    const id = missaoId(req)
    if (!id) return reply.code(400).send({ mensagem: 'Missão inválida.' })
    const lista = req.body?.participantes
    if (!Array.isArray(lista) || lista.length > MAX_PARTICIPANTES) {
      return reply.code(400).send({ mensagem: `Envie "participantes" (no máximo ${MAX_PARTICIPANTES}).` })
    }
    const { rows: [a] } = await pool.query('select * from acampamentos where quadrante_missao_id = $1', [id])
    if (!a) return reply.code(404).send({ mensagem: 'A missão ainda não tem acampamento aqui. Sincronize a missão primeiro.' })
    const marca = await carregarMarca(pool)
    const nomesTribos = marca.tribos.map((t) => t.nome)

    const relatorio = {
      acampamento: nomeAcampamento(a),
      tiradosDaFila: [], triboAtualizada: [], semMudanca: 0, voltaramParaFila: [],
      naoEncontrados: [], cpfInvalido: [], tribosDesconhecidas: [],
    }
    // um por CPF (o último vale)
    const porCpf = new Map()
    for (const p of lista) {
      const nome = String(p?.nome ?? '').trim().slice(0, 150) || '(sem nome)'
      const cpf = cpfLimpo(p?.cpf)
      if (!cpf) { relatorio.cpfInvalido.push({ nome }); continue }
      porCpf.set(cpf, { cpf, nome, tribo: String(p?.tribo ?? '').trim().slice(0, 40) })
    }

    await transacao(pool, async (db) => {
      await db.query('select id from acampamentos where id = $1 for update', [a.id])   // um envio por vez para o mesmo acampamento
      const mantidas = new Set()
      const semPreficha = []
      for (const p of porCpf.values()) {
        // a pré-ficha da pessoa: a que já está neste acampamento; senão a que está na fila (a mais antiga);
        // senão a mais recente (desistiu/participou)
        const { rows: [f] } = await db.query(
          `select f.id, f.nome_completo from pre_fichas f
             left join participacoes pa on pa.pre_ficha_id = f.id and pa.acampamento_id = $2
            where f.cpf = $1
            order by (pa.pre_ficha_id is not null) desc,
                     (f.status in ('aguardando','em_contato','confirmado')) desc,
                     case when f.status in ('aguardando','em_contato','confirmado') then f.entrada_fila_em end asc,
                     f.created_at desc
            limit 1`, [p.cpf, a.id])
        if (!f) {
          // sem pré-ficha com este CPF: sugere pré-fichas com o mesmo nome (CPF digitado errado) e registra a pessoa
          // no acampamento como participante sem pré-ficha
          const { rows: talvez } = await db.query(
            `select nome_completo as nome, cpf from pre_fichas
              where chave_local(nome_completo) = chave_local($1) and cpf is distinct from $2
              order by (status in ('aguardando','em_contato','confirmado')) desc, created_at desc limit 3`, [p.nome, p.cpf])
          let tribo = null
          if (p.tribo) tribo = casarTribo(triboSemPrefixo(p.tribo), nomesTribos)
          await db.query(
            `insert into participantes_sem_preficha (acampamento_id, cpf, nome, tribo) values ($1, $2, $3, $4)
             on conflict (acampamento_id, cpf) do update set nome = excluded.nome, tribo = excluded.tribo`,
            [a.id, p.cpf, p.nome, tribo])
          semPreficha.push(p.cpf)
          relatorio.naoEncontrados.push({ cpf: p.cpf, nome: p.nome, talvez })
          continue
        }
        mantidas.add(f.id)
        let tribo = null
        if (p.tribo) {
          tribo = casarTribo(triboSemPrefixo(p.tribo), nomesTribos)
          if (!tribo && !relatorio.tribosDesconhecidas.includes(p.tribo)) relatorio.tribosDesconhecidas.push(p.tribo)
        }
        const r = await registrarParticipacao(db, { acampamento: a, fichaId: f.id, tribo, usuarioId: null, marca, origem: 'quadrante', sufixoNota: NOTA })
        const quem = { cpf: p.cpf, nome: f.nome_completo }
        if (r.novo) relatorio.tiradosDaFila.push(quem)
        else if (r.mudouTribo) relatorio.triboAtualizada.push({ ...quem, tribo })
        else relatorio.semMudanca++
      }
      // participantes sem pré-ficha: a lista é a deste envio (quem saiu das fichas ou ganhou pré-ficha sai dela)
      await db.query('delete from participantes_sem_preficha where acampamento_id = $1 and not (cpf = any($2::text[]))', [a.id, semPreficha])
      // quem o Quadrante registrou antes e não está mais nas fichas volta para a fila
      const { rows: sairam } = await db.query(
        `select pa.pre_ficha_id, f.nome_completo, f.cpf from participacoes pa join pre_fichas f on f.id = pa.pre_ficha_id
          where pa.acampamento_id = $1 and pa.origem = 'quadrante'`, [a.id])
      for (const s of sairam) {
        if (mantidas.has(s.pre_ficha_id)) continue
        await removerParticipacao(db, { acampamento: a, fichaId: s.pre_ficha_id, usuarioId: null, sufixoNota: NOTA })
        relatorio.voltaramParaFila.push({ cpf: s.cpf, nome: s.nome_completo })
      }
    })
    req.log.info({ missao: id, acampamento: a.id, tirados: relatorio.tiradosDaFila.length,
      voltaram: relatorio.voltaramParaFila.length, naoEncontrados: relatorio.naoEncontrados.length }, 'participantes enviados pelo Quadrante')
    return relatorio
  })

  // Ficha online do Quadrante: antes de aceitar a ficha, o Quadrante confere se o CPF tem pré-ficha.
  // CPF vai no corpo (não na URL, para não cair em logs). Devolve só o necessário para a conferência.
  const ORDEM_STATUS = ['participou', 'confirmado', 'em_contato', 'aguardando', 'retirado', 'desistiu']
  app.post('/api/integracao/v1/missoes/:missaoId/conferir-cpf', api(120), async (req, reply) => {
    const id = missaoId(req)
    const cpf = cpfLimpo(req.body?.cpf)
    if (!id || !cpf) return reply.code(400).send({ mensagem: 'Missão ou CPF inválido.' })
    const { rows: [acamp] } = await pool.query('select modalidade from acampamentos where quadrante_missao_id = $1', [id])
    const { rows } = await pool.query(
      `select nome_completo, status, modalidade, (cpf = $1) as titular from pre_fichas
        where cpf = $1 or conjuge_cpf = $1 order by created_at desc, id desc`, [cpf])
    if (!rows.length) return { encontrada: false, acampamento_ligado: Boolean(acamp) }
    // prefere a pré-ficha da modalidade do acampamento e, dentro dela, a mais "viva" (fila/confirmada)
    const peso = (r) => (acamp && r.modalidade === acamp.modalidade ? 0 : 100) + ORDEM_STATUS.indexOf(r.status)
    const melhor = [...rows].sort((a, b) => peso(a) - peso(b))[0]
    return {
      encontrada: true,
      acampamento_ligado: Boolean(acamp),
      nome: melhor.titular ? melhor.nome_completo : null,   // CPF do cônjuge: o nome da pré-ficha é o do titular
      status: melhor.status,
      modalidade: melhor.modalidade,
      mesma_modalidade: acamp ? melhor.modalidade === acamp.modalidade : null,
    }
  })
  // ---------------------------------------------------------------- fotos dos servos (Quadrante)
  // O Quadrante manda as pessoas dele (ref = id lá, CPF, nome, telefone) e recebe só as que têm foto na conta daqui.
  // Pelo CPF da conta; sem CPF, pelo nome igual (sem acento) E mesmo telefone, e só se uma única conta casar.
  app.post('/api/integracao/v1/fotos/consultar', { ...api(30), bodyLimit: 2 * 1024 * 1024 }, async (req, reply) => {
    const pessoas = req.body?.pessoas
    if (!Array.isArray(pessoas) || pessoas.length > MAX_PESSOAS_FOTO) {
      return reply.code(400).send({ mensagem: `Envie a lista "pessoas" (até ${MAX_PESSOAS_FOTO}).` })
    }
    const { rows } = await pool.query(
      `select p.id, p.cpf, coalesce(p.nome, p.dados->>'nome_completo') as nome, p.dados->>'telefone' as telefone,
              (extract(epoch from pf.atualizado_em) * 1000)::bigint as versao
         from participantes p join participantes_fotos pf on pf.participante_id = p.id`)
    const porCpf = new Map(rows.map((r) => [r.cpf, r]))
    const porNomeTel = new Map()
    for (const r of rows) {
      const tel = telefoneFinal(r.telefone); const nome = nomeComparavel(r.nome)
      if (!tel || !nome) continue
      const k = `${nome}|${tel}`
      porNomeTel.set(k, porNomeTel.has(k) ? null : r)   // null = mais de uma conta: ambíguo, não usa
    }
    const fotos = []
    for (const p of pessoas) {
      const ref = typeof p?.ref === 'number' || typeof p?.ref === 'string' ? p.ref : null
      if (ref === null) continue
      const cpf = cpfLimpo(p.cpf)
      let achou = cpf ? porCpf.get(cpf) : undefined
      if (!achou) {
        const tel = telefoneFinal(p.telefone); const nome = nomeComparavel(p.nome)
        if (tel && nome) achou = porNomeTel.get(`${nome}|${tel}`) ?? undefined
      }
      if (achou) fotos.push({ ref, id: Number(achou.id), versao: Number(achou.versao), por: cpf && porCpf.get(cpf) ? 'cpf' : 'nome_telefone' })
    }
    return { fotos }
  })

  app.get('/api/integracao/v1/fotos/:id', api(600), async (req, reply) => {
    const id = Number(req.params.id)
    if (!Number.isSafeInteger(id) || id <= 0) return reply.code(400).send({ mensagem: 'Foto inválida.' })
    const f = await lerFoto(pool, id)
    if (!f) return reply.code(404).send({ mensagem: 'Sem foto.' })
    return cabecalhosFoto(reply, f.atualizado_em).send(f.dados)
  })
}
