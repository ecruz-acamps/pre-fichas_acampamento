import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'

const fone = (n) => (n && n.length >= 12 ? `(${n.slice(2, 4)}) ${n.slice(4, -4)}-${n.slice(-4)}` : n)
const hora = (iso) => {
  const d = new Date(iso), hoje = new Date()
  return d.toDateString() === hoje.toDateString()
    ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}
const ROT_TIPO = { audio: '🎤 Áudio', imagem: '📷 Foto', documento: '📄 Documento', outro: 'Mensagem' }
const resumo = (u) => (u.texto ? u.texto : ROT_TIPO[u.tipo] ?? '')

/** Conversas pelo WhatsApp: mensagens que chegam ao número do acampamento. O coordenador vê só as do seu núcleo. */
export default function Conversas() {
  const [lista, setLista] = useState(null)
  const [erro, setErro] = useState('')
  const [aberta, setAberta] = useState(null)
  const [busca, setBusca] = useState('')

  const carregar = () => api.get('/api/admin/conversas').then((r) => { setLista(r); setErro('') })
    .catch((e) => setErro(e.dados?.mensagem || 'Não foi possível carregar as conversas.'))
  useEffect(() => { carregar(); const t = setInterval(carregar, 15000); return () => clearInterval(t) }, [])

  const filtrada = (lista ?? []).filter((c) => !busca || `${c.nome ?? ''} ${c.telefone}`.toLowerCase().includes(busca.toLowerCase()))
  const atual = lista?.find((c) => c.telefone === aberta)

  return (
    <section className="conversas">
      <h1>Conversas</h1>
      <p className="dica">Mensagens que chegam ao WhatsApp do acampamento. Áudios, fotos e documentos ficam guardados por 30 dias.</p>
      {erro && <div className="alerta-erro">{erro}</div>}
      <div className={`conversas-grade ${aberta ? 'com-aberta' : ''}`}>
        <div className="conversas-lista">
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome ou telefone" aria-label="Buscar conversa" />
          {lista === null && !erro && <p className="carregando">Carregando…</p>}
          {lista?.length === 0 && <p className="dica">Nenhuma mensagem recebida ainda.</p>}
          <ul>
            {filtrada.map((c) => (
              <li key={c.telefone}>
                <button className={`conversa-item ${aberta === c.telefone ? 'ativa' : ''}`} onClick={() => setAberta(c.telefone)}>
                  <span className="conversa-topo">
                    <strong>{c.nome ?? fone(c.telefone)}</strong>
                    <small>{hora(c.ultima.em)}</small>
                  </span>
                  <span className="conversa-sub">
                    <span className="conversa-previa">{c.ultima.direcao === 'saida' ? 'Você: ' : ''}{resumo(c.ultima)}</span>
                    {c.naoLidas > 0 && <span className="conversa-badge" aria-label={`${c.naoLidas} não lidas`}>{c.naoLidas}</span>}
                  </span>
                  <span className="conversa-etiquetas">
                    {c.preFichaId ? <>{c.modalidade && <span className="selo info">{c.modalidade}</span>}{c.nucleos?.map((n) => <span key={n} className="selo-evento">{n}</span>)}</>
                      : <span className="selo a-validar">sem pré-ficha</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        {atual ? <Conversa key={atual.telefone} c={atual} onVoltar={() => setAberta(null)} onEnviada={carregar} />
          : <div className="conversa-vazia dica">Escolha uma conversa ao lado.</div>}
      </div>
    </section>
  )
}

function Conversa({ c, onVoltar, onEnviada }) {
  const [msgs, setMsgs] = useState(null)
  const [texto, setTexto] = useState('')
  const [erro, setErro] = useState('')
  const [enviando, setEnviando] = useState(false)
  const fim = useRef(null)
  const carregar = () => api.get(`/api/admin/conversas/${c.telefone}`).then(setMsgs).catch((e) => setErro(e.dados?.mensagem || 'Não foi possível abrir a conversa.'))
  useEffect(() => { carregar(); const t = setInterval(carregar, 10000); return () => clearInterval(t) }, [])
  useEffect(() => { fim.current?.scrollIntoView({ block: 'end' }) }, [msgs?.length])

  async function enviar(e) {
    e.preventDefault()
    if (!texto.trim()) return
    setEnviando(true); setErro('')
    try { await api.post(`/api/admin/conversas/${c.telefone}/responder`, { texto }); setTexto(''); await carregar(); onEnviada() }
    catch (e2) { setErro(e2.dados?.mensagem || 'Não foi possível enviar.') } finally { setEnviando(false) }
  }

  return (
    <div className="conversa">
      <header className="conversa-cabecalho">
        <button className="link conversa-voltar" onClick={onVoltar}>← Voltar</button>
        <div>
          <strong>{c.nome ?? fone(c.telefone)}</strong>
          <small> · {fone(c.telefone)}{c.contato && c.contato !== c.nome ? ` · no WhatsApp: ${c.contato}` : ''}</small>
        </div>
      </header>
      <div className="conversa-mensagens">
        {msgs === null && !erro && <p className="carregando">Carregando…</p>}
        {msgs?.map((m) => (
          <div key={m.id} className={`balao ${m.direcao}`}>
            {m.tipo === 'audio' && m.midia && <audio controls preload="none" src={`/api/admin/conversas/midia/${m.id}`} />}
            {m.tipo === 'imagem' && m.midia && <a href={`/api/admin/conversas/midia/${m.id}`} target="_blank" rel="noopener"><img src={`/api/admin/conversas/midia/${m.id}`} alt="Foto recebida" loading="lazy" /></a>}
            {m.tipo === 'documento' && m.midia && <a href={`/api/admin/conversas/midia/${m.id}`}>📄 {m.midia.nome ?? 'Documento'}</a>}
            {m.midiaApagada && <em className="dica">{ROT_TIPO[m.tipo]} apagado (mais de 30 dias)</em>}
            {m.texto && <p>{m.texto}</p>}
            <small className="balao-rodape">
              {m.usuario && `${m.usuario} · `}{hora(m.em)}
              {m.envio && <> · <span className={`envio-${m.envio.replace(' ', '-')}`}>{m.envio}</span></>}
            </small>
          </div>
        ))}
        <div ref={fim} />
      </div>
      {erro && <div className="alerta-erro">{erro}</div>}
      <form className="conversa-resposta" onSubmit={enviar}>
        <textarea id="resposta" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={1000} rows={2} placeholder="Escreva a resposta…" aria-label="Resposta"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) enviar(e) }} />
        <button className="botao-principal" disabled={enviando || !texto.trim()}>Enviar</button>
      </form>
      <p className="dica">As respostas saem pela fila do WhatsApp (devagar, para proteger o número).</p>
    </div>
  )
}
