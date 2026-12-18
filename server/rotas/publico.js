import { montarRegistro, normalizarEntrada, validar } from '../../shared/validacao.js'
import { carregarMarca, lerLogo, lerLogoImpressao, temaCss } from '../marca.js'
import { licencaAtivada } from '../licenca.js'

const COLUNAS = Object.keys(montarRegistro(normalizarEntrada({ data_nascimento: '2000-01-01' })))

// Cache simples de CEPs consultados (evita repetir chamadas ao ViaCEP).
const cacheCep = new Map()
const CACHE_MAX = 2000

// Consultas em andamento (várias pessoas digitando o mesmo CEP = uma consulta só)
const emAndamento = new Map()
// ViaCEP fora do ar: responde rápido por 60 s em vez de esperar 5 s a cada consulta
let viaCepForaAte = 0

async function consultarViaCep(baseUrl, cep) {
  if (cacheCep.has(cep)) return cacheCep.get(cep)
  if (Date.now() < viaCepForaAte) throw new Error('ViaCEP indisponível (aguardando)')
  if (emAndamento.has(cep)) return emAndamento.get(cep)
  const consulta = (async () => {
    try {
      const resposta = await fetch(`${baseUrl}/${cep}/json/`, { signal: AbortSignal.timeout(5000) })
      if (!resposta.ok) throw new Error(`ViaCEP respondeu ${resposta.status}`)
      const dados = await resposta.json()
      const endereco = dados.erro ? null : {
        logradouro: dados.logradouro || '',
        bairro: dados.bairro || '',
        cidade: dados.localidade || '',
        uf: dados.uf || '',
      }
      if (cacheCep.size >= CACHE_MAX) cacheCep.delete(cacheCep.keys().next().value)
      cacheCep.set(cep, endereco)
      return endereco
    } catch (e) {
      viaCepForaAte = Date.now() + 60_000
      throw e
    } finally {
      emAndamento.delete(cep)
    }
  })()
  emAndamento.set(cep, consulta)
  return consulta
}

// Limite geral de envios por hora (todos os IPs somados). Um só contador para o formulário público e para o cadastro com ficha.
function criarLimiteGlobal(maxPorHora) {
  let janela = 0, contagem = 0
  return () => {
    const agora = Math.floor(Date.now() / 3_600_000)
    if (agora !== janela) { janela = agora; contagem = 0 }
    contagem++
    return contagem <= maxPorHora
  }
}
const limitadoresGlobais = new WeakMap()
export const limiteGlobalDe = (config) => {
  if (!limitadoresGlobais.has(config)) limitadoresGlobais.set(config, criarLimiteGlobal(config.limiteEnviosGlobalHora))
  return limitadoresGlobais.get(config)
}

export async function conferirCaptcha(cfg, token, ip) {
  if (!cfg) return true
  if (typeof token !== 'string' || !token || token.length > 4096) return false
  try {
    const r = await fetch(cfg.verificarUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: cfg.secret, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(8000),
    })
    return (await r.json()).success === true
  } catch {
    return false
  }
}

/**
 * Grava uma pré-ficha já validada. Usado pelo formulário sem conta e pela área do participante.
 * Retorna { codigo, corpo, id }.
 */
/** Mesma pessoa já na fila (nome + data de nascimento), ou ficha ativa com o mesmo CPF? Devolve a ficha existente ou undefined. */
export async function acharDuplicada(db, registro, cpf = null) {
  const { rows: [existente] } = await db.query(
    // union all (e não "or"): cada parte usa o seu índice, sem varrer a tabela a cada envio.
    // Retirada pela coordenação também bloqueia.
    `select id from (
        select id from pre_fichas
         where chave_local(nome_completo) = chave_local($1) and data_nascimento = $2
           and status in ('aguardando', 'em_contato', 'confirmado', 'retirado')
        union all
        select id from pre_fichas
         where $3::text is not null and cpf = $3
           and status in ('aguardando', 'em_contato', 'confirmado', 'retirado')
      ) d order by id limit 1`, [registro.nome_completo, registro.data_nascimento, cpf])
  return existente
}
/** Registra na ficha existente que alguém tentou enviar a mesma pessoa de novo (trilha de auditoria). */
export async function anotarDuplicada(db, existente, registro, participanteId, log) {
  await db.query(
    `insert into pre_fichas_historico (pre_ficha_id, tipo, observacao, detalhes) values ($1, 'observacao', $2, $3)`,
    [existente.id, 'Nova pré-ficha enviada para a mesma pessoa (nome e data de nascimento ou CPF) — descartada como duplicada.',
      JSON.stringify({ duplicada: true, telefone: registro.telefone, email: registro.email, conta: participanteId })])
  log?.info({ ficha: existente.id }, 'Pré-ficha duplicada descartada')
}

export async function registrarPreFicha(pool, config, registro, { ip, log, participanteId = null, cpf = null }) {
  const existente = await acharDuplicada(pool, registro, cpf)
  if (existente) {
    await anotarDuplicada(pool, existente, registro, participanteId, log)
    // Sem conta: responde como sucesso (não revela a quem enviou). Com conta: avisa a pessoa.
    if (participanteId) {
      return { codigo: 409, corpo: { mensagem: 'Já existe uma pré-ficha na fila com este nome e data de nascimento. Fale com o acampamento para vinculá-la à sua conta.' } }
    }
    return { codigo: 201, corpo: { ok: true } }
  }

  // Limite por contato: mesmo telefone ou e-mail em 24 h
  const { rows: [{ n }] } = await pool.query(
    `select count(*)::int n from pre_fichas
      where created_at > now() - interval '24 hours'
        and (regexp_replace(telefone, '[^0-9]', '', 'g') = $1 or email = $2)`,
    [registro.telefone.replace(/\D/g, ''), registro.email])
  if (n >= config.limiteEnviosPorContatoDia) {
    return { codigo: 429, corpo: { mensagem: 'Muitas pré-fichas com este telefone ou e-mail hoje. Fale com o acampamento pelo WhatsApp.' } }
  }

  const dados = { ...registro, participante_id: participanteId, cpf }
  const colunas = [...COLUNAS, 'participante_id', 'cpf']
  // created_at, status e id NÃO vêm do usuário: são definidos pelo banco.
  const { rows: [nova] } = await pool.query(
    `insert into pre_fichas (${colunas.join(', ')}, ip_origem)
     values (${colunas.map((_, i) => `$${i + 1}`).join(', ')}, $${colunas.length + 1}) returning id`,
    [...colunas.map((c) => dados[c]), ip],
  )
  return { codigo: 201, corpo: { ok: true }, id: nova.id }
}

export default async function rotasPublicas(app) {
  const { pool, config } = app
  const dentroDoLimiteGlobal = limiteGlobalDe(config)

  app.get('/api/saude', async () => {
    await pool.query('select 1')
    return { ok: true }
  })

  // Envio da pré-ficha (público, sem login)
  app.post('/api/pre-fichas', {
    config: { rateLimit: { max: config.limiteEnviosPorHora, timeWindow: '1 hour' } },
  }, async (req, reply) => {
    if (!(await licencaAtivada(pool))) {
      return reply.code(503).send({ mensagem: 'As inscrições ainda não estão disponíveis.', licencaPendente: true })
    }
    if (config.contaObrigatoria) {
      return reply.code(401).send({ mensagem: 'Entre na sua conta (ou crie uma) para fazer a inscrição.', precisaConta: true })
    }
    const f = normalizarEntrada(req.body)

    // Campo invisível preenchido = robô. Responde como sucesso e descarta.
    if (f.website.trim()) {
      req.log.warn({ ip: req.ip }, 'Envio descartado pelo honeypot')
      return reply.code(201).send({ ok: true })
    }

    const marca = await carregarMarca(pool)
    const erros = validar(f, marca.termos.length)
    // Casais exige conferir o CPF do inscrito e do cônjuge: só pela conta do participante
    if (f.modalidade === 'casais') erros.modalidade = 'Para a modalidade Casais, entre na sua conta (ou crie uma) e faça a inscrição por lá.'
    if (Object.keys(erros).length) return reply.code(400).send({ mensagem: 'Dados inválidos.', erros })

    if (!(await conferirCaptcha(config.captcha, req.body?.captcha, req.ip))) {
      return reply.code(400).send({ mensagem: 'Confirme que você não é um robô.', erros: { captcha: 'Confirme a verificação.' } })
    }
    if (!dentroDoLimiteGlobal()) {
      req.log.warn('Limite geral de envios por hora atingido')
      return reply.code(429).send({ mensagem: 'Muitas inscrições neste momento. Tente novamente mais tarde.' })
    }

    const r = await registrarPreFicha(pool, config, montarRegistro(f, marca.termos), { ip: req.ip, log: req.log })
    return reply.code(r.codigo).send(r.corpo)
  })

  // Identidade do acampamento (nome, cores, textos, declarações, tribos)
  app.get('/api/marca', async (req, reply) => {
    reply.header('Cache-Control', 'no-cache')
    const marca = await carregarMarca(pool)
    return { ...marca, captcha: config.captcha ? { provedor: 'turnstile', siteKey: config.captcha.siteKey } : null }
  })

  app.get('/api/marca/tema.css', async (req, reply) => {
    const marca = await carregarMarca(pool)
    reply.header('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache')
    return reply.type('text/css; charset=utf-8').send(temaCss(marca))
  })

  for (const [rota, ler] of [['/api/marca/logo', lerLogo], ['/api/marca/logo-impressao', lerLogoImpressao]]) app.get(rota, async (req, reply) => {
    const logo = await ler(pool)
    if (!logo) return reply.code(404).send({ mensagem: 'Sem logo.' })
    reply.header('Cache-Control', req.query.v ? 'public, max-age=31536000, immutable' : 'no-cache')
    // SVG aberto diretamente não pode executar nada
    reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:")
    return reply.type(logo.logo_tipo).send(logo.logo)
  })

  // Consulta de CEP (o navegador fala só com o nosso servidor)
  app.get('/api/cep/:cep', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (req, reply) => {
    const cep = String(req.params.cep).replace(/\D/g, '')
    if (cep.length !== 8) return reply.code(400).send({ mensagem: 'CEP inválido.' })
    try {
      const endereco = await consultarViaCep(config.viaCepUrl, cep)
      if (!endereco) return reply.code(404).send({ mensagem: 'CEP não encontrado.' })
      return endereco
    } catch (e) {
      req.log.warn({ err: e.message }, 'Falha ao consultar ViaCEP')
      return reply.code(502).send({ mensagem: 'Serviço de CEP indisponível.' })
    }
  })
}
