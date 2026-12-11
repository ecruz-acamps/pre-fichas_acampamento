// Certidão de casamento religioso (modalidade Casais). Aceita só PDF ou JPEG, até 4 MB.
// O navegador converte fotos para JPG e reduz o tamanho, mas o servidor não confia nisso: confere o arquivo de novo,
// remove os metadados do JPEG (EXIF/GPS) e nunca deixa o navegador interpretar o arquivo como página.
import { limparJpeg } from './foto.js'

export const CERTIDAO_MAX_BYTES = 4 * 1024 * 1024
/** Limite do corpo JSON das rotas que recebem a certidão (base64 aumenta ~4/3). */
export const CERTIDAO_CORPO_MAX = Math.ceil(CERTIDAO_MAX_BYTES * 4 / 3) + 256 * 1024

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/

/** Recebe { tipo, base64 } e devolve { tipo, dados } pronto para guardar, ou null se o arquivo não for aceito. */
export function validarCertidao(entrada) {
  if (!entrada || typeof entrada !== 'object') return null
  const { tipo, base64 } = entrada
  if (typeof base64 !== 'string' || base64.length < 100 || base64.length > CERTIDAO_CORPO_MAX || !BASE64.test(base64)) return null
  const buf = Buffer.from(base64, 'base64')
  if (buf.length < 100 || buf.length > CERTIDAO_MAX_BYTES) return null
  if (tipo === 'application/pdf') {
    if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') return null
    if (!buf.subarray(Math.max(0, buf.length - 1024)).toString('latin1').includes('%%EOF')) return null
    return { tipo, dados: buf }
  }
  if (tipo === 'image/jpeg') {
    const limpo = limparJpeg(buf, { maxBytes: CERTIDAO_MAX_BYTES, ladoMax: 5000 })
    return limpo ? { tipo, dados: limpo } : null
  }
  return null
}

export const MENSAGEM_CERTIDAO_INVALIDA = 'Envie a certidão de casamento religioso em PDF ou como foto (JPG ou PNG), de até 4 MB.'

export async function salvarCertidao(db, preFichaId, { tipo, dados }, enviadoPor = 'participante') {
  await db.query(
    `insert into pre_fichas_certidoes (pre_ficha_id, tipo, dados, enviado_por) values ($1, $2, $3, $4)
     on conflict (pre_ficha_id) do update set tipo = excluded.tipo, dados = excluded.dados, enviado_por = excluded.enviado_por, atualizado_em = now()`,
    [preFichaId, tipo, dados, enviadoPor])
}

/** Cabeçalhos para servir a certidão: sem cache compartilhado, sem scripts; o PDF sempre como download. */
export function enviarCertidao(reply, c) {
  reply.header('Cache-Control', 'private, no-store')
  reply.header('Content-Security-Policy', "default-src 'none'; sandbox")
  reply.header('X-Content-Type-Options', 'nosniff')
  const pdf = c.tipo === 'application/pdf'
  reply.header('Content-Disposition', `${pdf ? 'attachment' : 'inline'}; filename="certidao-casamento.${pdf ? 'pdf' : 'jpg'}"`)
  return reply.type(c.tipo).send(c.dados)
}
