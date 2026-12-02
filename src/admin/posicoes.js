// Posição na fila mostrada no PAINEL (coluna "Pos.", detalhe e ficha impressa): por modalidade E por núcleo, na ordem
// de chegada, contando só quem ainda está na fila. Assim cada coordenador vê a ordem da SUA lista (1º, 2º… do núcleo).
// Fichas sem núcleo (cidade que nenhum núcleo atende) ficam com a posição no acampamento todo, como antes.
// Ficha atendida por dois núcleos (áreas que se sobrepõem): conta no de menor id, sempre o mesmo.
// A lista já chega na ordem da fila (entrada na fila, depois id).
import { STATUS_NA_FILA } from '../../shared/opcoes.js'

export function calcularPosicoes(linhas) {
  const porNucleo = {}, geral = {}
  const posicoes = new Map()
  for (const l of linhas) {
    if (!STATUS_NA_FILA.includes(l.status)) continue
    geral[l.modalidade] = (geral[l.modalidade] || 0) + 1
    const nucleo = (l.nucleos ?? []).length ? Math.min(...l.nucleos.map(Number)) : null
    if (nucleo === null) { posicoes.set(l.id, geral[l.modalidade]); continue }
    const chave = `${l.modalidade}|${nucleo}`
    porNucleo[chave] = (porNucleo[chave] || 0) + 1
    posicoes.set(l.id, porNucleo[chave])
  }
  return posicoes
}
