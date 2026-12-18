// Certidão de casamento religioso (modalidade Casais). Aceita só PDF ou JPEG, até 4 MB.
// O navegador converte fotos para JPG e reduz o tamanho, mas o servidor não confia nisso: confere o arquivo de novo,
// remove os metadados do JPEG (EXIF/GPS) e nunca deixa o navegador interpretar o arquivo como página.
import { limparJpeg } from './foto.js'

export const CERTIDAO_MAX_BYTES = 4 * 1024 * 1024

/**
 * O arquivo chega em binário (corpo = o próprio arquivo, application/octet-stream): sem base64 dentro de JSON,
 * o que gastava ~4x o tamanho do arquivo em memória no servidor. O tipo é decidido pelo conteúdo, não pelo nome.
 */
export function registrarLeitorCertidao(app) {
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: CERTIDAO_MAX_BYTES }, (req, corpo, feito) => feito(null, corpo))
}

/** Recebe o arquivo (Buffer) e devolve { tipo, dados } pronto para guardar, ou null se não for aceito. */
export function validarCertidao(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 100 || buf.length > CERTIDAO_MAX_BYTES) return null
  const tipo = buf.subarray(0, 5).toString('latin1') === '%PDF-' ? 'application/pdf'
    : buf[0] === 0xff && buf[1] === 0xd8 ? 'image/jpeg' : null
  if (tipo === 'application/pdf') {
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
