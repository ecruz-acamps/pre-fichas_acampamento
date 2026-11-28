// Chave de integração (Quadrante → pré-fichas). A chave tem o formato "pfq_" + 40 caracteres aleatórios;
// no banco fica só o sha256 dela e um prefixo para reconhecer na tela.
import { createHash, randomBytes } from 'node:crypto'

export const PREFIXO_CHAVE = 'pfq_'

export const hashChave = (chave) => createHash('sha256').update(chave).digest('hex')

export function gerarChave() {
  const chave = PREFIXO_CHAVE + randomBytes(30).toString('base64url')
  return { chave, hash: hashChave(chave), prefixo: chave.slice(0, 10) }
}

/** Lê "Authorization: Bearer <chave>" e devolve a chave (ou null se o formato não bate). */
export function chaveDoCabecalho(valor) {
  const m = /^Bearer\s+(pfq_[A-Za-z0-9_-]{40})$/.exec(String(valor ?? '').trim())
  return m ? m[1] : null
}

/** CPF só com os 11 dígitos (ou null). */
export function cpfLimpo(cpf) {
  const d = String(cpf ?? '').replace(/\D/g, '')
  return d.length === 11 ? d : null
}

/** "TRIBO AZUL" (Quadrante) → "AZUL", para casar com as tribos cadastradas aqui. */
export const triboSemPrefixo = (nome) => String(nome ?? '').replace(/^\s*tribo\s+/i, '').trim()
