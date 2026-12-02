// Identidade (marca) do acampamento: valores padrão e validação.
// Cada instalação ajusta pelo painel (Configurações) ou com um arquivo de
// marcas/ (node server/cli.js marca aplicar marcas/arquivo.json).

export const TRIBOS_PADRAO = [
  { nome: 'Azul', cor: '#1e5bd6' },
  { nome: 'Preto', cor: '#222222' },
  { nome: 'Amarelo', cor: '#f2c200' },
  { nome: 'Verde', cor: '#2e8b3e' },
  { nome: 'Roxo', cor: '#7b3fa8' },
  { nome: 'Laranja', cor: '#ef7d1a' },
  { nome: 'Marrom', cor: '#7b4a1e' },
]

export const MARCA_PADRAO = {
  nome: 'Acampamento',
  nomeCurto: 'Acampamento',
  corPrimaria: '#7b5612',
  whatsapp: '',
  email: '',
  instagram: '',
  site: '',
  tituloFormulario: 'Pré-ficha de inscrição',
  textoFormulario:
    'Preencha seus dados para entrar na **lista de espera** do acampamento. A ordem da fila segue a data e hora de envio da pré-ficha.',
  mensagemSucesso:
    'Você entrou na **lista de espera**. A ordem é definida pela data e hora do envio. Quando chegar a sua vez, alguém da equipe entrará em contato pelo telefone informado.',
  termos: [
    'Autorizo o uso dos meus dados pessoais exclusivamente para fins do acampamento, sem exposição pública.',
    'Entendo que durante o acampamento são realizadas atividades físicas moderadas. Por questões de segurança, não é permitida a participação de gestantes ou pessoas com restrições médicas graves.',
    'Entendo que estou entrando em uma **lista de espera** e que o preenchimento dessa pré-ficha não significa que estarei automaticamente participando do próximo acampamento. Compreendo que quando chegar a minha vez de participar, alguém irá entrar em contato comigo por telefone.',
  ],
  tribos: TRIBOS_PADRAO,
  // Recusas seguidas que levam a pessoa para o fim da fila (0 = não mover automaticamente)
  recusasParaFimDaFila: 2,
  // Quantas edições seguintes o cônjuge de quem fez o acampamento tem preferência (0 = desligado)
  edicoesPreferenciaConjuge: 2,
  // Liga/desliga a função de preferência do cônjuge (pergunta no formulário, selos, filtros e benefícios)
  preferenciaConjuge: true,
  // Modalidade Casais: os DOIS precisam ter feito o Sênior? (depende da regra de cada acampamento)
  casaisExigeSenior: true,
  coordenadorVeTudo: false,      // coordenador de núcleo só CONSULTA as fichas de fora do seu núcleo (alterar continua só no núcleo dele)
  cadastroEquipe: true,          // permite que coordenadores/equipe se cadastrem sozinhos (ficam pendentes até um admin liberar)
  // Área do participante: mostrar a posição na fila (desligado = mostra só a situação)
  mostrarPosicaoFila: false,
  // Avisos no celular (Web Push) quando a situação da pré-ficha muda (a pessoa ainda precisa aceitar no aparelho)
  avisosStatus: false,
  // WhatsApp do acampamento (quando ligado pelo painel central e conectado): mensagem quando a situação muda
  whatsappStatus: false,
  whatsappLimiteDia: 150,          // máximo de mensagens por dia (protege o número contra bloqueio)
  // Aviso da posição na fila só ao chegar a um destes marcos (ex.: "agora você é o 20º"), nunca a cada posição
  whatsappPosicao: false,
  whatsappMarcos: [50, 20, 10, 5],
  // Conversas pelo WhatsApp (receber e responder mensagens no painel). Desligado = nada disso aparece nem funciona.
  whatsappConversas: false,
  // Cabeçalho da ficha impressa (vazio = usa o nome do acampamento)
  impressaoTitulo: 'Ficha de pré-inscrição',
  impressaoSubtitulo: '',
  impressaoTextoDireita: '',
}

const COR = /^#[0-9a-fA-F]{6}$/

const LIMITES = {
  nome: 120, nomeCurto: 60, whatsapp: 20, email: 200, instagram: 100, site: 200,
  tituloFormulario: 120, textoFormulario: 1500, mensagemSucesso: 1500,
  impressaoTitulo: 80, impressaoSubtitulo: 120, impressaoTextoDireita: 120,
}

/** Valida e normaliza a marca. Retorna { marca, erros }. */
export function validarMarca(entrada) {
  const e = {}
  const m = { ...MARCA_PADRAO }
  const bruto = entrada && typeof entrada === 'object' ? entrada : {}

  for (const [campo, max] of Object.entries(LIMITES)) {
    if (bruto[campo] === undefined) continue
    const v = typeof bruto[campo] === 'string' ? bruto[campo].trim() : ''
    if (v.length > max) e[campo] = `Máximo de ${max} caracteres.`
    m[campo] = v
  }
  if (!m.nome) e.nome = 'Informe o nome do acampamento.'
  if (!m.nomeCurto) m.nomeCurto = m.nome.slice(0, 60)
  m.whatsapp = m.whatsapp.replace(/\D/g, '')
  if (m.whatsapp && (m.whatsapp.length < 10 || m.whatsapp.length > 13)) e.whatsapp = 'WhatsApp inválido (use DDD + número).'
  if (m.whatsapp && m.whatsapp.length <= 11) m.whatsapp = `55${m.whatsapp}`
  if (m.site && !/^https?:\/\//i.test(m.site)) m.site = `https://${m.site}`
  m.instagram = m.instagram.replace(/^@/, '')

  if (bruto.corPrimaria !== undefined) {
    if (!COR.test(bruto.corPrimaria)) e.corPrimaria = 'Cor inválida (formato #RRGGBB).'
    else m.corPrimaria = bruto.corPrimaria.toLowerCase()
  }

  if (bruto.recusasParaFimDaFila !== undefined) {
    const n = Number(bruto.recusasParaFimDaFila)
    if (!Number.isInteger(n) || n < 0 || n > 10) e.recusasParaFimDaFila = 'Use um número de 0 a 10.'
    else m.recusasParaFimDaFila = n
  }

  if (bruto.edicoesPreferenciaConjuge !== undefined) {
    const n = Number(bruto.edicoesPreferenciaConjuge)
    if (!Number.isInteger(n) || n < 0 || n > 10) e.edicoesPreferenciaConjuge = 'Use um número de 0 a 10.'
    else m.edicoesPreferenciaConjuge = n
  }

  if (bruto.casaisExigeSenior !== undefined) m.casaisExigeSenior = bruto.casaisExigeSenior === true
  if (bruto.cadastroEquipe !== undefined) m.cadastroEquipe = bruto.cadastroEquipe === true
  if (bruto.coordenadorVeTudo !== undefined) m.coordenadorVeTudo = bruto.coordenadorVeTudo === true
  if (bruto.preferenciaConjuge !== undefined) m.preferenciaConjuge = bruto.preferenciaConjuge === true
  if (bruto.mostrarPosicaoFila !== undefined) m.mostrarPosicaoFila = bruto.mostrarPosicaoFila === true
  if (bruto.avisosStatus !== undefined) m.avisosStatus = bruto.avisosStatus === true
  if (bruto.whatsappStatus !== undefined) m.whatsappStatus = bruto.whatsappStatus === true
  if (bruto.whatsappPosicao !== undefined) m.whatsappPosicao = bruto.whatsappPosicao === true
  if (bruto.whatsappConversas !== undefined) m.whatsappConversas = bruto.whatsappConversas === true
  if (bruto.whatsappMarcos !== undefined) {
    const lista = Array.isArray(bruto.whatsappMarcos) ? bruto.whatsappMarcos.map(Number) : []
    if (!lista.length || lista.length > 10 || !lista.every((n) => Number.isInteger(n) && n >= 1 && n <= 999)) e.whatsappMarcos = 'Marcos: de 1 a 10 números entre 1 e 999 (ex.: 50, 20, 10, 5).'
    else m.whatsappMarcos = [...new Set(lista)].sort((a, b) => b - a)
  }
  if (bruto.whatsappLimiteDia !== undefined) {
    const n = Number(bruto.whatsappLimiteDia)
    if (!Number.isInteger(n) || n < 1 || n > 1000) e.whatsappLimiteDia = 'Limite por dia: de 1 a 1000.'
    else m.whatsappLimiteDia = n
  }

  if (bruto.termos !== undefined) {
    const termos = Array.isArray(bruto.termos)
      ? bruto.termos.map((t) => (typeof t === 'string' ? t.trim() : '')).filter(Boolean)
      : []
    if (termos.length > 10) e.termos = 'No máximo 10 declarações.'
    if (termos.some((t) => t.length > 1000)) e.termos = 'Cada declaração pode ter até 1000 caracteres.'
    m.termos = termos
  }

  if (bruto.tribos !== undefined) {
    const tribos = Array.isArray(bruto.tribos)
      ? bruto.tribos
        .map((t) => ({ nome: typeof t?.nome === 'string' ? t.nome.trim() : '', cor: t?.cor }))
        .filter((t) => t.nome)
      : []
    if (tribos.length > 20) e.tribos = 'No máximo 20 tribos.'
    if (tribos.some((t) => t.nome.length > 40)) e.tribos = 'Nome de tribo com até 40 caracteres.'
    if (tribos.some((t) => !COR.test(t.cor))) e.tribos = 'Cada tribo precisa de uma cor no formato #RRGGBB.'
    if (new Set(tribos.map((t) => t.nome.toLowerCase())).size !== tribos.length) e.tribos = 'Há tribos com o mesmo nome.'
    m.tribos = tribos.map((t) => ({ nome: t.nome, cor: String(t.cor).toLowerCase() }))
  }

  return { marca: m, erros: e }
}

/** Ajusta a luminosidade de uma cor #RRGGBB (fator < 0 escurece, > 0 clareia). */
export function ajustarCor(hex, fator) {
  const n = Number.parseInt(hex.slice(1), 16)
  const canais = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) =>
    Math.round(fator < 0 ? c * (1 + fator) : c + (255 - c) * fator))
  return `#${canais.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

/** Cor de texto legível (preto ou branco) sobre a cor informada. */
export function corTextoSobre(hex) {
  const n = Number.parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  const luminancia = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminancia > 0.4 ? '#1d1a17' : '#ffffff'
}
