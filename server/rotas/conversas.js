// Conversas pelo WhatsApp: recebe as mensagens (aviso da Evolution) e deixa a equipe ler e responder no painel.
// Só funciona com o WhatsApp ligado pelo painel central E a opção "Conversas pelo WhatsApp" ligada nas Configurações.
// Quem vê uma conversa: admin e equipe, todas; coordenador, só as ligadas a pré-fichas do seu núcleo (como as fichas).
import { segredoConfere, lerEvento, gravarRecebida } from '../conversas.js'
import { nucleosDoUsuario, filtroEscopo } from '../escopo.js'
import { carregarMarca } from '../marca.js'

const TEL = /^55\d{10,11}$/

export default async function rotasConversas(app) {
  const { pool, config } = app
  const ligado = async () => !!config.whatsapp && (await carregarMarca(pool)).whatsappConversas === true
  const desligado = (reply) => reply.code(404).send({ mensagem: 'As conversas pelo WhatsApp estão desligadas (Configurações → Conversas pelo WhatsApp).' })
  const logado = () => ({ onRequest: [app.exigirLogin], config: { rateLimit: { max: 240, timeWindow: '1 minute' } } })

  // Aviso da Evolution: mensagem nova. Responde sempre 200 rápido (a Evolution não precisa saber o que foi feito).
  app.post('/api/whatsapp/evento/:segredo', { bodyLimit: 24 * 1024 * 1024, config: { rateLimit: { max: 600, timeWindow: '1 minute' } } }, async (req, reply) => {
    if (!config.whatsapp || !segredoConfere(config.whatsapp.token, req.params.segredo)) return reply.code(404).send({ mensagem: 'Não encontrado.' })
    if (req.body?.instance && req.body.instance !== config.whatsapp.instancia) return reply.code(404).send({ mensagem: 'Não encontrado.' })
    if (!(await ligado())) return { ok: true, ignorado: true }
    const ev = lerEvento(req.body)
    if (!ev) return { ok: true, ignorado: true }
    await gravarRecebida(pool, ev)
    return { ok: true }
  })

  // Telefones que o usuário pode ver (null = todos)
  async function podeVer(usuario, telefone) {
    const escopo = await nucleosDoUsuario(pool, usuario)
    if (escopo === null) return true
    const { rows } = await pool.query(`select 1 from whatsapp_mensagens m join pre_fichas p on p.id = m.pre_ficha_id
      where m.telefone = $1 and ${filtroEscopo(2)} limit 1`, [telefone, escopo])
    return rows.length > 0
  }

  app.get('/api/admin/conversas', logado(), async (req, reply) => {
    if (!(await ligado())) return desligado(reply)
    const escopo = await nucleosDoUsuario(pool, req.usuario)
    const { rows } = await pool.query(`
      with ult as (
        select distinct on (m.telefone) m.telefone, m.id, m.direcao, m.tipo, m.texto, m.criado_em,
          (select pre_ficha_id from whatsapp_mensagens x where x.telefone = m.telefone and x.pre_ficha_id is not null order by x.id desc limit 1) as pre_ficha_id,
          (select nome_contato from whatsapp_mensagens x where x.telefone = m.telefone and x.nome_contato is not null order by x.id desc limit 1) as nome_contato,
          (select count(*) from whatsapp_mensagens x where x.telefone = m.telefone and x.direcao = 'entrada' and not x.lida)::int as nao_lidas
        from whatsapp_mensagens m order by m.telefone, m.id desc)
      select u.*, p.nome_completo, p.modalidade, p.status,
        coalesce((select array_agg(n.nome order by n.nome) from ficha_nucleos fn join nucleos n on n.id = fn.nucleo_id where fn.pre_ficha_id = p.id), '{}') as nucleos
      from ult u left join pre_fichas p on p.id = u.pre_ficha_id
      where $1::bigint[] is null or (p.id is not null and ${filtroEscopo(1)})
      order by u.id desc limit 300`, [escopo])
    return rows.map((r) => ({ telefone: r.telefone, nome: r.nome_completo ?? r.nome_contato ?? null, contato: r.nome_contato, preFichaId: r.pre_ficha_id,
      modalidade: r.modalidade, status: r.status, nucleos: r.nucleos, naoLidas: r.nao_lidas,
      ultima: { direcao: r.direcao, tipo: r.tipo, texto: r.texto, em: r.criado_em } }))
  })

  app.get('/api/admin/conversas/:telefone', logado(), async (req, reply) => {
    if (!(await ligado())) return desligado(reply)
    const tel = String(req.params.telefone)
    if (!TEL.test(tel) || !(await podeVer(req.usuario, tel))) return reply.code(404).send({ mensagem: 'Conversa não encontrada.' })
    const { rows } = await pool.query(`select m.id, m.direcao, m.tipo, m.texto, m.midia is not null as tem_midia, m.midia_tipo, m.midia_nome, m.midia_apagada,
        m.criado_em, u.nome as usuario, m.fila_id, f.enviado_em, f.tentativas, f.erro
      from whatsapp_mensagens m left join usuarios u on u.id = m.usuario_id left join whatsapp_fila f on f.id = m.fila_id
      where m.telefone = $1 order by m.id desc limit 200`, [tel])
    await pool.query(`update whatsapp_mensagens set lida = true where telefone = $1 and direcao = 'entrada' and not lida`, [tel])
    return rows.reverse().map((m) => ({ id: m.id, direcao: m.direcao, tipo: m.tipo, texto: m.texto, midia: m.tem_midia ? { tipo: m.midia_tipo, nome: m.midia_nome } : null,
      midiaApagada: m.midia_apagada, em: m.criado_em, usuario: m.usuario,
      envio: m.direcao === 'saida' ? (m.enviado_em || !m.fila_id ? 'enviada' : m.tentativas >= 3 ? 'falhou' : 'na fila') : undefined }))
  })

  app.get('/api/admin/conversas/midia/:id', logado(), async (req, reply) => {
    if (!(await ligado())) return desligado(reply)
    const { rows: [m] } = await pool.query('select telefone, midia, midia_tipo, midia_nome from whatsapp_mensagens where id = $1 and midia is not null', [Number(req.params.id) || 0])
    if (!m || !(await podeVer(req.usuario, m.telefone))) return reply.code(404).send({ mensagem: 'Arquivo não encontrado (os arquivos são apagados depois de 30 dias).' })
    const inline = /^(audio|image)\//.test(m.midia_tipo) && m.midia_tipo !== 'image/svg+xml'
    return reply.header('Cache-Control', 'private, no-store')
      .header('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${m.midia_nome ?? 'arquivo'}"`)
      .type(inline ? m.midia_tipo : 'application/octet-stream').send(m.midia)
  })

  app.post('/api/admin/conversas/:telefone/responder', logado(), async (req, reply) => {
    if (!(await ligado())) return desligado(reply)
    const tel = String(req.params.telefone)
    const texto = typeof req.body?.texto === 'string' ? req.body.texto.trim() : ''
    if (!texto || texto.length > 1000) return reply.code(400).send({ mensagem: 'Escreva a mensagem (até 1000 caracteres).' })
    if (!TEL.test(tel) || !(await podeVer(req.usuario, tel))) return reply.code(404).send({ mensagem: 'Conversa não encontrada.' })
    const { rows: [f] } = await pool.query(`insert into whatsapp_fila (telefone, texto, motivo) values ($1, $2, 'conversa') returning id`, [tel, texto])
    const { rows: [ult] } = await pool.query('select pre_ficha_id from whatsapp_mensagens where telefone = $1 and pre_ficha_id is not null order by id desc limit 1', [tel])
    await pool.query(`insert into whatsapp_mensagens (telefone, pre_ficha_id, direcao, texto, usuario_id, fila_id, lida) values ($1, $2, 'saida', $3, $4, $5, true)`,
      [tel, ult?.pre_ficha_id ?? null, texto, req.usuario.id, f.id])
    return { ok: true }
  })
}
