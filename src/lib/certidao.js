// Prepara a certidão de casamento religioso no próprio aparelho.
// PDF vai como está (até 4 MB). Foto: corrige a rotação, reduz para no máximo 2400 px e converte para JPG legível,
// o que também tira os dados da câmera. O servidor confere tudo de novo.
// O arquivo vai em binário (sem base64): menos memória no celular e no servidor.
export const CERTIDAO_MAX_BYTES = 4 * 1024 * 1024
const LADO = 1800        // legível para conferir a certidão, com bem menos memória no celular
const ALVO = 1024 * 1024

const paraBlob = (canvas, q) => new Promise((ok, falha) => canvas.toBlob((b) => (b ? ok(b) : falha(new Error('falha'))), 'image/jpeg', q))

/** Devolve { tipo, blob, nome, tamanho }; enviar com enviarCertidao. */
export async function prepararCertidao(arquivo) {
  if (!arquivo) throw new Error('Escolha o arquivo da certidão.')
  const ePdf = arquivo.type === 'application/pdf' || /\.pdf$/i.test(arquivo.name || '')
  if (ePdf) {
    if (arquivo.size > CERTIDAO_MAX_BYTES) throw new Error('O PDF passa de 4 MB. Envie um arquivo menor ou uma foto da certidão.')
    return { tipo: 'application/pdf', blob: arquivo, nome: arquivo.name, tamanho: arquivo.size }
  }
  if (!String(arquivo.type).startsWith('image/')) throw new Error('Envie a certidão em PDF ou como foto (JPG ou PNG).')
  if (arquivo.size > 25 * 1024 * 1024) throw new Error('Essa imagem é grande demais. Escolha uma foto de até 25 MB.')
  let imagem
  try { imagem = await createImageBitmap(arquivo, { imageOrientation: 'from-image' }) } catch { throw new Error('Não foi possível ler essa imagem. Tente outra foto (JPG ou PNG) ou um PDF.') }
  try {
    const escala = Math.min(1, LADO / Math.max(imagem.width, imagem.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(32, Math.round(imagem.width * escala)); canvas.height = Math.max(32, Math.round(imagem.height * escala))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(imagem, 0, 0, canvas.width, canvas.height)
    let blob
    for (const q of [0.88, 0.8, 0.72, 0.62]) { blob = await paraBlob(canvas, q); if (blob.size <= ALVO) break }
    if (blob.size > CERTIDAO_MAX_BYTES) throw new Error('Não consegui reduzir essa foto. Tente outra ou envie um PDF.')
    return { tipo: 'image/jpeg', blob, nome: arquivo.name, tamanho: blob.size }
  } finally { imagem.close?.() }
}

/** Envia a certidão preparada (corpo binário). */
export const enviarCertidao = (api, url, c) => api.enviarArquivo(url, c.blob, { cabecalhos: { 'Content-Type': 'application/octet-stream' } })
