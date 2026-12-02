import { useEffect, useRef, useState } from 'react'
import { api } from '../lib/api.js'

const ROTULO = { open: 'conectado', connecting: 'aguardando a leitura do QR code', close: 'desconectado' }
const fone = (n) => (n && n.length >= 12 ? `+${n.slice(0, 2)} (${n.slice(2, 4)}) ${n.slice(4, -4)}-${n.slice(-4)}` : n)

/**
 * WhatsApp do acampamento (Evolution API na VM). Aparece só se o painel central ligou o WhatsApp para este acampamento.
 * O administrador conecta o número do acampamento lendo o QR code com o celular (WhatsApp → Aparelhos conectados).
 * `m`/`setM`: as opções do formulário de Configurações (mensagem quando a situação muda e limite por dia).
 */
export default function WhatsappAcampamento({ m, setM, erros = {} }) {
  const [info, setInfo] = useState(null)
  const [qr, setQr] = useState(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [telefone, setTelefone] = useState('')
  const vigia = useRef(null)
  const [falhaLeitura, setFalhaLeitura] = useState('')
  const carregar = () => api.get('/api/admin/whatsapp').then((r) => { setInfo(r); setFalhaLeitura(''); return r })
    .catch((e) => { setFalhaLeitura(e.dados?.mensagem || 'Não foi possível consultar o WhatsApp do acampamento.'); return null })
  useEffect(() => { carregar(); return () => clearInterval(vigia.current) }, [])

  async function conectar() {
    setErro(''); setAviso(''); setOcupado(true)
    try {
      const r = await api.post('/api/admin/whatsapp/conectar')
      if (r.conectado) { setQr(null); await carregar(); return }
      setQr(r.qr)
      // confere a cada 3 s se já leu; o QR muda a cada ~20 s, então pede outro de tempos em tempos
      let voltas = 0
      clearInterval(vigia.current)
      vigia.current = setInterval(async () => {
        voltas++
        const s = await carregar()
        if (s?.estado === 'open') { clearInterval(vigia.current); setQr(null); setAviso('WhatsApp conectado!'); return }
        if (voltas % 7 === 0) api.post('/api/admin/whatsapp/conectar').then((x) => { if (x.qr) setQr(x.qr) }).catch(() => {})
        if (voltas > 60) { clearInterval(vigia.current); setQr(null); setErro('O QR code expirou. Clique em "Conectar" de novo.') }
      }, 3000)
    } catch (e) { setErro(e.dados?.mensagem || 'Não foi possível pedir o QR code.') } finally { setOcupado(false) }
  }
  async function desconectar() {
    if (!window.confirm('Desconectar o WhatsApp do acampamento? As mensagens param até conectar de novo.')) return
    setErro(''); setOcupado(true)
    try { await api.post('/api/admin/whatsapp/desconectar'); setQr(null); await carregar() } catch (e) { setErro(e.dados?.mensagem || 'Não foi possível desconectar.') } finally { setOcupado(false) }
  }
  async function testar() {
    setErro(''); setAviso(''); setOcupado(true)
    try { setAviso((await api.post('/api/admin/whatsapp/teste', { telefone })).mensagem); await carregar() } catch (e) { setErro(e.dados?.mensagem || 'Não foi possível enviar o teste.') } finally { setOcupado(false) }
  }

  // ligado pelo painel central, mas o serviço da VM não respondeu: mostra o erro em vez de esconder a seção
  if (!info && falhaLeitura) {
    return (
      <section>
        <h2>WhatsApp do acampamento</h2>
        <div className="alerta-erro">{falhaLeitura}</div>
        <p className="dica">O WhatsApp está ligado para este acampamento, mas o serviço de WhatsApp da VM não respondeu. Peça ao administrador da VM para conferir (painel central → Instâncias → WhatsApp) e tente de novo.</p>
        <button type="button" className="botao-secundario" onClick={carregar}>Tentar de novo</button>
      </section>
    )
  }
  if (!info || info.disponivel === false) return null
  const conectado = info.estado === 'open'
  return (
    <section>
      <h2>WhatsApp do acampamento</h2>
      <p className="dica">
        O acampamento manda mensagens pelo <strong>próprio número de WhatsApp</strong> (nenhum outro acampamento usa este número).
        Use um número só do acampamento, não o celular pessoal de alguém. As mensagens saem devagar e com limite por dia:
        isso reduz o risco de o WhatsApp bloquear o número.
      </p>
      <p>
        Situação: <strong className={conectado ? 'texto-ok' : ''}>{ROTULO[info.estado] ?? info.estado}</strong>
        {conectado && info.numero && <> · número {fone(info.numero)}{info.nomePerfil ? ` (${info.nomePerfil})` : ''}</>}
      </p>
      {info.fila && <p className="dica">Na fila: {info.fila.pendentes} · enviadas nas últimas 24 h: {info.fila.enviadas24h}{info.fila.falhas7d ? ` · não enviadas (7 dias): ${info.fila.falhas7d}` : ''}</p>}
      {qr && (
        <div className="whatsapp-qr">
          <img src={qr} alt="QR code para conectar o WhatsApp do acampamento" width="264" height="264" />
          <p className="dica">No celular do acampamento: WhatsApp → <strong>Aparelhos conectados</strong> → <strong>Conectar um aparelho</strong> e aponte para o código.</p>
        </div>
      )}
      {erro && <div className="alerta-erro">{erro}</div>}
      {aviso && <div className="alerta-ok">{aviso}</div>}
      <div className="botoes">
        {!conectado && <button type="button" className="botao-principal" disabled={ocupado} onClick={conectar}>{qr ? 'Gerar outro QR code' : 'Conectar o WhatsApp'}</button>}
        {conectado && <button type="button" className="botao-secundario" disabled={ocupado} onClick={desconectar}>Desconectar</button>}
      </div>
      {conectado && (
        <div className="linha-campos">
          <label>Enviar mensagem de teste para
            <input value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="(48) 99999-0000" inputMode="tel" maxLength={20} />
          </label>
          <button type="button" className="botao-secundario" disabled={ocupado || !telefone} onClick={testar}>Enviar teste</button>
        </div>
      )}
      <label className="check">
        <input type="checkbox" checked={m.whatsappStatus === true} onChange={(e) => setM({ ...m, whatsappStatus: e.target.checked })} />
        <span>Mandar mensagem no WhatsApp quando a situação da pré-ficha mudar para <strong>em contato</strong> ou <strong>confirmado</strong> (ex.: "Olá, Maria! Há uma novidade na sua pré-ficha do {'{acampamento}'}: sua situação agora é *Em contato*."). Salve as configurações para valer.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={m.whatsappPosicao === true} onChange={(e) => setM({ ...m, whatsappPosicao: e.target.checked })} />
        <span>Avisar a <strong>posição na fila</strong> quando a pessoa chegar a um destes marcos (ex.: "Sua posição na fila agora é *20º*"). Só nos marcos, nunca a cada posição. Ao ligar, ninguém recebe de imediato: o aviso vem quando cada pessoa chegar ao próximo marco.</span>
      </label>
      <label className="check">
        <input type="checkbox" checked={m.whatsappConversas === true} onChange={(e) => setM({ ...m, whatsappConversas: e.target.checked })} />
        <span><strong>Conversas pelo WhatsApp</strong>: receber as mensagens no painel (tela <strong>Conversas</strong>) e responder por lá. Cada coordenador vê só as conversas das pré-fichas do seu núcleo. Desligado, o painel não recebe nem guarda nenhuma mensagem.</span>
      </label>
      <label>Marcos da fila (separados por vírgula)
        <input value={(m.whatsappMarcos ?? []).join(', ')} onChange={(e) => setM({ ...m, whatsappMarcos: e.target.value.split(/[,;\s]+/).filter(Boolean).map(Number) })} placeholder="50, 20, 10, 5" style={{ maxWidth: 240 }} />
        {erros.whatsappMarcos && <small className="erro">{erros.whatsappMarcos}</small>}
      </label>
      <label>Máximo de mensagens por dia
        <input type="number" min="1" max="1000" value={m.whatsappLimiteDia ?? 150} onChange={(e) => setM({ ...m, whatsappLimiteDia: Number(e.target.value) })} style={{ maxWidth: 120 }} />
        {erros.whatsappLimiteDia && <small className="erro">{erros.whatsappLimiteDia}</small>}
      </label>
      <p className="dica">As mensagens de aniversário (de vida e de acampamento) também saem por este número quando ele estiver conectado; a configuração delas fica no painel central.</p>
    </section>
  )
}
