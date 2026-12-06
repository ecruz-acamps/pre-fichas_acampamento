// Integração com o Quadrante (sistema de gestão das missões do acampamento).
//
// Configurações → Integração com o Quadrante (admin): gerar e revogar a chave.
// API (chamada pelo servidor do Quadrante, com "Authorization: Bearer <chave>"):
//   GET  /api/integracao/v1/status                              confere a chave; devolve versão, modalidades e tribos
//   PUT  /api/integracao/v1/missoes/:missaoId                   cria ou atualiza o acampamento da missão
//   PUT  /api/integracao/v1/missoes/:missaoId/participantes     "Liberar Evangelização": quem está nas fichas da missão
//                                                               sai da fila (participou, com a tribo); quem saiu das
//                                                               fichas volta para a fila (só registros feitos pelo Quadrante)
import { MODALIDADES } from '../../shared/opcoes.js'
import { transacao } from '../db.js'
import { carregarMarca } from '../marca.js'
import { licencaAtivada } from '../licenca.js'
import { casarTribo } from '../importacao.js'
import { chaveDoCabecalho, cpfLimpo, gerarChave, hashChave, triboSemPrefixo } from '../integracao.js'
import { nomeAcampamento, registrarParticipacao, removerParticipacao, validarAcampamento } from './acampamentos.js'

const MAX_PARTICIPANTES = 3000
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
    const { rows: ini } = await pool.query('select modalidade, numero from integracao_inicio')
    return { disponivel: true, chaves: rows, acampamentosLigados: ligados, inicio: Object.fromEntries(ini.map((r) => [r.modalidade, r.numero])) }
  })

  // A partir de qual edição de cada modalidade sincronizar (vazio = todas)
  app.put('/api/admin/integracao/inicio', adminLigada(), async (req, reply) => {
    const entrada = req.body?.inicio
    if (!entrada || typeof entrada !== 'object') return reply.code(400).send({ mensagem: 'Envie "inicio".' })
    const validas = new Set(MODALIDADES.map((m) => m.valor))
    const lista = []
    for (const [mod, n] of Object.entries(entrada)) {
      if (!validas.has(mod)) return reply.code(400).send({ mensagem: `Modalidade desconhecida: ${mod}.` })
      if (n === null || n === '') continue
      const num = Number(n)
      if (!Number.isInteger(num) || num < 1 || num > 9999) return reply.code(400).send({ mensagem: 'Use o número da edição (de 1 a 9999) ou deixe vazio.' })
      lista.push([mod, num])
    }
    await transacao(pool, async (db) => {
      await db.query('delete from integracao_inicio')
      for (const [mod, num] of lista) await db.query('insert into integracao_inicio (modalidade, numero, alterado_por) values ($1, $2, $3)', [mod, num, req.usuario.id])
    })
    req.log.info({ usuario: req.usuario.id, inicio: Object.fromEntries(lista) }, 'início da sincronização com o Quadrante alterado')
    return { ok: true, inicio: Object.fromEntries(lista) }
  })
  /** Edição anterior ao início escolhido para a modalidade? Devolve a mensagem, ou null. */
  async function antesDoInicio(modalidade, numero) {
    const { rows: [i] } = await pool.query('select numero from integracao_inicio where modalidade = $1', [modalidade])
    if (!i || numero >= i.numero) return null
    return `O ${nomeAcampamento({ numero, modalidade })} é anterior ao início da sincronização (${nomeAcampamento({ numero: i.numero, modalidade })}): a missão foi ignorada e nada mudou nas pré-fichas.`
  }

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
    const ignorar = await antesDoInicio(v.modalidade, v.numero)
    if (ignorar) return { acao: 'ignorado', mensagem: ignorar }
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
    if (!a) return reply.code(404).send({ mensagem: 'A missão ainda não tem acampamento aqui. Sincronize a missão primeiro (missões anteriores ao início da sincronização, em Configurações → Integração com o Quadrante, são ignoradas).' })
    const ignorar = await antesDoInicio(a.modalidade, a.numero)
    if (ignorar) return reply.code(409).send({ mensagem: ignorar })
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
        if (!f) { relatorio.naoEncontrados.push({ cpf: p.cpf, nome: p.nome }); continue }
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
}
