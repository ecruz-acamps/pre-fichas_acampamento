// Conversas pelo WhatsApp (opcional: Configurações → "Conversas pelo WhatsApp").
// A Evolution avisa o servidor do acampamento quando chega mensagem (webhook). O endereço do aviso leva um segredo derivado
// da chave DESTE acampamento: só a Evolution (que conhece a chave) sabe o endereço. Mensagens de grupos e as enviadas
// pelo próprio número são ignoradas. Áudios, fotos e documentos ficam só no banco do acampamento e são apagados em 30 dias.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { carregarMarca } from './marca.js'
import { clienteWhatsapp } from './whatsapp.js'

export const DIAS_MIDIA = 30
const MAX_MIDIA = 16 * 1024 * 1024
const TIPOS_MIDIA = /^(audio|image|application)\/[a-z0-9.+-]+$/

export const segredoWebhook = (token) => createHmac('sha256', String(token)).update('prefichas-conversas').digest('hex')
export function segredoConfere(token, recebido) {
  const a = Buffer.from(segredoWebhook(token)), b = Buffer.from(String(recebido ?? ''))
  return a.length === b.length && timingSafeEqual(a, b)
}
/** Endereço que a Evolution chama: pela rede Docker do WhatsApp, o acampamento atende pelo nome da instância. */
export const urlWebhook = (config) => `http://${config.whatsapp.instancia}:${config.porta}/api/whatsapp/evento/${segredoWebhook(config.whatsapp.token)}`

/** Número (só dígitos, 55+DDD+número) de um JID individual do WhatsApp; grupos, listas e status → null. */
function foneDoJid(jid) {
  const m = /^(\d{12,13})@s\.whatsapp\.net$/.exec(String(jid ?? ''))
  return m && m[1].startsWith('55') ? m[1] : null
}
/** Chave para achar a pré-ficha: DDD + últimos 8 dígitos (o WhatsApp às vezes tira o 9 do celular). */
export const chaveFone = (fone) => { const d = String(fone ?? '').replace(/\D/g, '').replace(/^55/, ''); return d.length >= 10 ? d.slice(0, 2) + d.slice(-8) : null }

/** Mensagem recebida (evento messages.upsert da Evolution v2) → dados para gravar, ou null se for para ignorar. */
export function lerEvento(corpo) {
  if (!corpo || !/^messages[._]upsert$/i.test(String(corpo.event ?? ''))) return null
  const d = Array.isArray(corpo.data) ? corpo.data[0] : corpo.data
  const k = d?.key
  if (!k || k.fromMe) return null
  const telefone = [k.remoteJid, k.remoteJidAlt, k.senderPn, k.participantAlt].map(foneDoJid).find(Boolean)
  if (!telefone) return null
  const msg = d.message ?? {}
  const r = { evoId: String(k.id ?? '').slice(0, 100) || null, telefone, nome: d.pushName ? String(d.pushName).slice(0, 100) : null, tipo: 'outro', texto: null, midia: null, midiaTipo: null, midiaNome: null }
  const texto = msg.conversation ?? msg.extendedTextMessage?.text
  const midia = (m, tipo) => {
    r.tipo = tipo
    r.texto = m.caption ? String(m.caption).slice(0, 4000) : null
    const mt = String(m.mimetype ?? '').split(';')[0].trim().toLowerCase()
    const b64 = msg.base64 ?? d.base64
    if (b64 && TIPOS_MIDIA.test(mt)) {
      const buf = Buffer.from(String(b64), 'base64')
      if (buf.length > 0 && buf.length <= MAX_MIDIA) { r.midia = buf; r.midiaTipo = mt }
    }
    if (m.fileName) r.midiaNome = String(m.fileName).replace(/[\r\n"\\/]/g, '_').slice(0, 200)
  }
  if (texto) { r.tipo = 'texto'; r.texto = String(texto).slice(0, 4000) }
  else if (msg.audioMessage) midia(msg.audioMessage, 'audio')
  else if (msg.imageMessage) midia(msg.imageMessage, 'imagem')
  else if (msg.documentMessage || msg.documentWithCaptionMessage) midia(msg.documentMessage ?? msg.documentWithCaptionMessage.message?.documentMessage ?? {}, 'documento')
  else r.texto = '(mensagem de um tipo que o painel não mostra: veja no celular do acampamento)'
  return r
}

/** Pré-ficha ligada a um telefone: a mais recente ainda na fila (ou a mais recente de todas). */
export async function fichaDoTelefone(db, telefone) {
  const chave = chaveFone(telefone)
  if (!chave) return null
  const { rows } = await db.query(`select id, telefone, status from pre_fichas
    where right(regexp_replace(telefone, '\\D', '', 'g'), 8) = $1 order by (status in ('aguardando', 'em_contato', 'confirmado')) desc, id desc`, [chave.slice(2)])
  return rows.find((f) => chaveFone(f.telefone) === chave)?.id ?? null
}

export async function gravarRecebida(db, ev) {
  const fichaId = await fichaDoTelefone(db, ev.telefone)
  const { rows } = await db.query(`insert into whatsapp_mensagens (telefone, pre_ficha_id, direcao, tipo, texto, midia, midia_tipo, midia_nome, evo_id, nome_contato)
      values ($1, $2, 'entrada', $3, $4, $5, $6, $7, $8, $9) on conflict (evo_id) do nothing returning id`,
  [ev.telefone, fichaId, ev.tipo, ev.texto, ev.midia, ev.midiaTipo, ev.midiaNome, ev.evoId, ev.nome])
  return rows[0]?.id ?? null
}

/**
 * Mantém o aviso de mensagens (webhook) da Evolution igual à opção das Configurações e apaga os arquivos com mais de 30 dias.
 * Confere de tempos em tempos (padrão: a cada 2 minutos); só chama a Evolution quando a opção muda (ou na partida).
 */
export function iniciarConversas(pool, { config, log, cliente = clienteWhatsapp(config?.whatsapp), cada = 2 * 60000 } = {}) {
  if (!cliente) return async () => {}
  let aplicado = null, ocupado = false
  const rodar = async () => {
    if (ocupado) return
    ocupado = true
    try {
      const ligado = (await carregarMarca(pool)).whatsappConversas === true
      if (ligado !== aplicado) {
        await cliente.configurarWebhook(urlWebhook(config), ligado)
        aplicado = ligado
        log?.info?.({ ligado }, 'WhatsApp: aviso de mensagens recebidas atualizado')
      }
      await pool.query(`update whatsapp_mensagens set midia = null, midia_apagada = true where midia is not null and criado_em < now() - make_interval(days => ${DIAS_MIDIA})`)
    } catch (e) { log?.warn?.({ status: e?.status }, 'WhatsApp: não foi possível atualizar o aviso de mensagens') } finally { ocupado = false }
  }
  const t = setInterval(rodar, cada); t.unref?.()
  rodar()
  return async () => clearInterval(t)
}
