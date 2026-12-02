// WhatsApp do acampamento (Evolution API na VM). Cada acampamento usa a SUA instância, com a chave dela, que só abre essa
// instância: o Padre Pio nunca manda pelo número da Santa Albertina. Quem liga/desliga é o painel central; quem conecta o
// número (QR code) é o administrador do acampamento.
//
// Envio devagar para reduzir o risco de bloqueio do número (a Evolution usa o WhatsApp Web, não a API oficial):
// uma mensagem por vez, intervalo aleatório entre elas e limite por dia.
import { carregarMarca } from './marca.js'
import { STATUS, rotuloDe } from '../shared/opcoes.js'

// Situações que geram mensagem no WhatsApp (as outras ficam só para o aviso no celular)
export const STATUS_WHATSAPP = new Set(['em_contato', 'confirmado'])
const MAX_TENTATIVAS = 3

/** Telefone brasileiro → 55 + DDD + número (só dígitos), ou null. */
export function foneWhatsapp(tel) {
  let d = String(tel ?? '').replace(/\D/g, '')
  if (d.startsWith('0')) d = d.replace(/^0+/, '')
  if (/^55\d{10,11}$/.test(d)) return d
  if (/^\d{10,11}$/.test(d)) return `55${d}`
  return null
}

export function clienteWhatsapp(cfg, { fetch: f = globalThis.fetch } = {}) {
  if (!cfg) return null
  const chamar = async (metodo, caminho, corpo) => {
    const r = await f(`${cfg.url}${caminho}`, {
      method: metodo, headers: { apikey: cfg.token, ...(corpo ? { 'Content-Type': 'application/json' } : {}) },
      body: corpo ? JSON.stringify(corpo) : undefined, signal: AbortSignal.timeout(20000),
    })
    const texto = await r.text()
    let dados = null
    try { dados = texto ? JSON.parse(texto) : null } catch { dados = { texto } }
    if (!r.ok) { const e = new Error(`Evolution respondeu ${r.status}`); e.status = r.status; e.dados = dados; throw e }
    return dados
  }
  const inst = encodeURIComponent(cfg.instancia)
  return {
    instancia: cfg.instancia,
    /** 'open' (conectado), 'connecting' (esperando o QR), 'close' (desconectado) */
    async estado() { const d = await chamar('GET', `/instance/connectionState/${inst}`); return d?.instance?.state ?? 'close' },
    /** Número conectado (só dígitos) e nome do perfil, se houver. */
    async perfil() {
      const d = await chamar('GET', `/instance/fetchInstances?instanceName=${inst}`)
      const i = Array.isArray(d) ? d[0] : d
      const jid = i?.ownerJid ?? i?.instance?.owner ?? ''
      return { numero: String(jid).split('@')[0].replace(/\D/g, '') || null, nome: i?.profileName ?? null }
    },
    /** Pede o QR code: { qr: 'data:image/png;base64,…' } ou { conectado: true } */
    async conectar() {
      const d = await chamar('GET', `/instance/connect/${inst}`)
      if (d?.instance?.state === 'open') return { conectado: true }
      const b64 = d?.base64 ?? d?.qrcode?.base64
      return b64 ? { qr: String(b64) } : { qr: null }
    },
    async desconectar() { await chamar('DELETE', `/instance/logout/${inst}`) },
    async enviar(numero, texto) { return chamar('POST', `/message/sendText/${inst}`, { number: numero, text: texto, delay: 1200 }) },
    /** Liga (ou desliga) o aviso de mensagens recebidas para o servidor do acampamento (Conversas pelo WhatsApp). */
    async configurarWebhook(url, ligado) {
      return chamar('POST', `/webhook/set/${inst}`, { webhook: { enabled: ligado, url, byEvents: false, base64: true, events: ['MESSAGES_UPSERT'] } })
    },
  }
}

export function textoStatus({ nome, acampamento, status, link }) {
  const primeiro = String(nome ?? '').trim().split(/\s+/)[0] || ''
  return `Olá${primeiro ? `, ${primeiro}` : ''}! Há uma novidade na sua pré-ficha do ${acampamento}: sua situação agora é *${rotuloDe(STATUS, status)}*.`
    + (link ? ` Para ver os detalhes, entre em ${link}` : '')
}

/** Põe na fila a mensagem de mudança de situação (se o WhatsApp estiver ligado e a opção também). */
export async function enfileirarStatus(pool, fichaId, { config }) {
  if (!config?.whatsapp) return false
  const marca = await carregarMarca(pool)
  if (!marca.whatsappStatus) return false
  const { rows: [f] } = await pool.query('select id, nome_completo, telefone, status from pre_fichas where id = $1', [fichaId])
  if (!f || !STATUS_WHATSAPP.has(f.status)) return false
  const fone = foneWhatsapp(f.telefone)
  if (!fone) return false
  const texto = textoStatus({ nome: f.nome_completo, acampamento: marca.nome || 'acampamento', status: f.status, link: config.urlPublica })
  // não repete a mesma mensagem para a mesma ficha em 24 h (ex.: status trocado e destrocado)
  const { rowCount } = await pool.query(`insert into whatsapp_fila (telefone, texto, motivo, pre_ficha_id)
      select $1, $2, 'status', $3 where not exists (select 1 from whatsapp_fila where pre_ficha_id = $3 and texto = $2 and criado_em > now() - interval '24 hours')`,
  [fone, texto, f.id])
  return rowCount > 0
}

/**
 * Trabalhador da fila: uma mensagem por vez, com intervalo aleatório (padrão 8 a 20 s) e limite por dia (Configurações).
 * Só envia com o WhatsApp conectado; desconectado, as mensagens esperam (até 3 dias; depois são descartadas).
 */
export function iniciarFilaWhatsapp(pool, { config, log, cliente = clienteWhatsapp(config?.whatsapp), intervalo = [8000, 20000], passo = 5000 } = {}) {
  if (!cliente) return async () => {}
  let proximo = 0, ocupado = false, parado = false
  const rodar = async () => {
    if (ocupado || parado || Date.now() < proximo) return
    ocupado = true
    try {
      await pool.query(`update whatsapp_fila set tentativas = ${MAX_TENTATIVAS}, erro = 'expirou (WhatsApp desconectado por mais de 3 dias)'
        where enviado_em is null and tentativas < ${MAX_TENTATIVAS} and criado_em < now() - interval '3 days'`)
      const { rows: [m] } = await pool.query(`select id, telefone, texto from whatsapp_fila where enviado_em is null and tentativas < ${MAX_TENTATIVAS}
        order by criado_em, id limit 1`)
      if (!m) return
      const marca = await carregarMarca(pool)
      const { rows: [{ hoje }] } = await pool.query(`select count(*)::int as hoje from whatsapp_fila
        where enviado_em >= date_trunc('day', now() at time zone 'America/Sao_Paulo') at time zone 'America/Sao_Paulo'`)
      if (hoje >= (marca.whatsappLimiteDia ?? 150)) { proximo = Date.now() + 10 * 60000; return }
      if (await cliente.estado().catch(() => 'close') !== 'open') { proximo = Date.now() + 60000; return }
      try {
        await cliente.enviar(m.telefone, m.texto)
        await pool.query('update whatsapp_fila set enviado_em = now(), erro = null where id = $1', [m.id])
      } catch (e) {
        await pool.query('update whatsapp_fila set tentativas = tentativas + 1, erro = $2 where id = $1', [m.id, String(e?.message ?? e).slice(0, 200)])
        log?.warn?.({ status: e?.status }, 'WhatsApp: mensagem não enviada')
      }
      proximo = Date.now() + intervalo[0] + Math.floor(Math.random() * Math.max(0, intervalo[1] - intervalo[0]))
    } catch (e) {
      log?.error?.({ err: e }, 'WhatsApp: falha na fila')
      proximo = Date.now() + 60000
    } finally { ocupado = false }
  }
  const t = setInterval(rodar, passo); t.unref?.()
  rodar()
  return async () => { parado = true; clearInterval(t) }
}

// ---- Posição na fila por MARCOS (ex.: 50, 20, 10, 5): avisa só quando a pessoa chega a um marco novo.
// marco_fila_avisado guarda o último marco já avisado (SEM_MARCO = ainda acima do maior marco). Na primeira vez que a
// ficha é vista, o marco atual é só ANOTADO (ninguém recebe mensagem por ligar a opção). Se a pessoa for para o fim da
// fila e o marco dela subir, é só anotado também, e os avisos recomeçam a partir dali.
const SEM_MARCO = 100000
export function marcoDe(posicao, marcos) {
  let atual = SEM_MARCO
  for (const m of marcos) if (posicao <= m && m < atual) atual = m
  return atual
}
export function textoPosicao({ nome, acampamento, modalidade, posicao, link }) {
  const primeiro = String(nome ?? '').trim().split(/\s+/)[0] || ''
  return `Olá${primeiro ? `, ${primeiro}` : ''}! Sua posição na fila do ${acampamento}${modalidade ? ` (${modalidade})` : ''} agora é *${posicao}º*.`
    + (link ? ` Acompanhe em ${link}` : '')
}

/** Confere as posições e põe na fila os avisos de quem chegou a um marco novo. Retorna quantos avisos entraram. */
export async function verificarMarcos(pool, { config }) {
  if (!config?.whatsapp) return 0
  const marca = await carregarMarca(pool)
  if (!marca.whatsappPosicao) return 0
  const marcos = marca.whatsappMarcos ?? []
  const { rows } = await pool.query(`select f.id, f.nome_completo, f.telefone, f.marco_fila_avisado as avisado,
      coalesce(m.rotulo, f.modalidade) as modalidade,
      row_number() over (partition by f.modalidade order by f.entrada_fila_em, f.id)::int as posicao
    from pre_fichas f left join modalidades m on m.valor = f.modalidade
    where f.status in ('aguardando', 'em_contato')`)
  let n = 0
  for (const f of rows) {
    const atual = marcoDe(f.posicao, marcos)
    if (f.avisado === atual) continue
    const fone = foneWhatsapp(f.telefone)
    if (f.avisado !== null && atual < f.avisado && fone) {
      await pool.query(`insert into whatsapp_fila (telefone, texto, motivo, pre_ficha_id) values ($1, $2, 'posicao', $3)`,
        [fone, textoPosicao({ nome: f.nome_completo, acampamento: marca.nome || 'acampamento', modalidade: f.modalidade, posicao: f.posicao, link: config.urlPublica }), f.id])
      n++
    }
    await pool.query('update pre_fichas set marco_fila_avisado = $2 where id = $1', [f.id, atual])
  }
  return n
}

/** Confere os marcos de tempos em tempos (padrão: a cada 5 minutos). */
export function iniciarMarcos(pool, { config, log, cada = 5 * 60000 } = {}) {
  if (!config?.whatsapp) return async () => {}
  let ocupado = false
  const rodar = async () => {
    if (ocupado) return
    ocupado = true
    try { await verificarMarcos(pool, { config }) } catch (e) { log?.error?.({ err: e }, 'WhatsApp: falha ao conferir os marcos da fila') } finally { ocupado = false }
  }
  const t = setInterval(rodar, cada); t.unref?.()
  rodar()
  return async () => clearInterval(t)
}
