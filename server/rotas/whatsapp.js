// WhatsApp do acampamento: o administrador conecta o número (QR code), vê a situação, desconecta e manda um teste.
// Só aparece se o painel central ligou o WhatsApp para este acampamento (WHATSAPP_* no .env).
import { clienteWhatsapp, foneWhatsapp } from '../whatsapp.js'
import { carregarMarca } from '../marca.js'

export default async function rotasWhatsapp(app) {
  const { pool, config } = app
  const soAdmin = () => ({ onRequest: [app.exigirLogin, app.exigirAdmin], config: { rateLimit: { max: 60, timeWindow: '1 minute' } } })
  const cliente = clienteWhatsapp(config.whatsapp, app.fetchWhatsapp ? { fetch: app.fetchWhatsapp } : {})
  const indisponivel = (reply) => reply.code(409).send({ mensagem: 'O WhatsApp não está ligado para este acampamento. Peça ao administrador da VM (painel central → Instâncias → WhatsApp).' })
  // 503 (e não 502): a Cloudflare troca as respostas 502 pela página de erro dela, e a mensagem se perderia
  const falhou = (reply, e) => {
    app.log.warn({ status: e?.status }, 'WhatsApp: Evolution não respondeu')
    if (e?.status === 404 || e?.status === 401) return reply.code(503).send({ mensagem: 'A instância de WhatsApp deste acampamento não existe na VM (ou a chave não confere). No painel central, em Instâncias → WhatsApp, clique em "desligar" e depois em "ligar" de novo.' })
    return reply.code(503).send({ mensagem: 'O serviço de WhatsApp da VM não respondeu. Tente de novo em instantes.' })
  }

  app.get('/api/admin/whatsapp', soAdmin(), async (req, reply) => {
    if (!cliente) return { disponivel: false }
    const fila = (await pool.query(`select count(*) filter (where enviado_em is null and tentativas < 3)::int as pendentes,
        count(*) filter (where enviado_em >= now() - interval '24 hours')::int as enviadas24h,
        count(*) filter (where enviado_em is null and tentativas >= 3 and criado_em >= now() - interval '7 days')::int as falhas7d from whatsapp_fila`)).rows[0]
    try {
      const estado = await cliente.estado()
      const perfil = estado === 'open' ? await cliente.perfil().catch(() => ({})) : {}
      return { disponivel: true, estado, numero: perfil.numero ?? null, nomePerfil: perfil.nome ?? null, fila }
    } catch (e) { return falhou(reply, e) }
  })

  app.post('/api/admin/whatsapp/conectar', soAdmin(), async (req, reply) => {
    if (!cliente) return indisponivel(reply)
    try {
      const r = await cliente.conectar()
      // só aceita imagem PNG/JPEG em base64 (vai direto para um <img>)
      if (r.qr && !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(r.qr)) return reply.code(503).send({ mensagem: 'Resposta inesperada do serviço de WhatsApp.' })
      return r
    } catch (e) { return falhou(reply, e) }
  })

  app.post('/api/admin/whatsapp/desconectar', soAdmin(), async (req, reply) => {
    if (!cliente) return indisponivel(reply)
    try { await cliente.desconectar(); req.log.info({ usuario: req.usuario.email }, 'WhatsApp do acampamento desconectado'); return { ok: true } } catch (e) { return falhou(reply, e) }
  })

  app.post('/api/admin/whatsapp/teste', soAdmin(), async (req, reply) => {
    if (!cliente) return indisponivel(reply)
    const fone = foneWhatsapp(req.body?.telefone)
    if (!fone) return reply.code(400).send({ mensagem: 'Informe um celular com DDD, por exemplo (48) 99999-0000.' })
    const marca = await carregarMarca(pool)
    await pool.query(`insert into whatsapp_fila (telefone, texto, motivo) values ($1, $2, 'teste')`,
      [fone, `Mensagem de teste do WhatsApp do ${marca.nome || 'acampamento'}. Se chegou, está tudo certo!`])
    return { ok: true, mensagem: 'Mensagem de teste na fila: ela sai em alguns segundos, se o WhatsApp estiver conectado.' }
  })
}
