import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import { MODALIDADES } from '../../shared/opcoes.js'

const dataHora = (v) => (v ? new Date(v).toLocaleString('pt-BR') : 'nunca')

/**
 * Integração com o Quadrante (sistema de gestão das missões): a missão criada no Quadrante cria o acampamento aqui,
 * e o "Liberar Evangelização" do Quadrante tira da fila quem está nas fichas da missão (pelo CPF), com a tribo.
 * O administrador gera a chave aqui e cola no Quadrante (Configurações › Pré-fichas).
 */
export default function IntegracaoQuadrante() {
  const [estado, setEstado] = useState(null)
  const [chaveNova, setChaveNova] = useState('')
  const [copiado, setCopiado] = useState(false)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const carregar = () => api.get('/api/admin/integracao').then(setEstado).catch(() => {})
  useEffect(() => { carregar() }, [])

  async function gerar() {
    const atual = estado?.chaves?.length > 0
    if (atual && !window.confirm('Gerar uma chave nova? A atual deixa de funcionar e o Quadrante precisa receber a nova.')) return
    setErro(''); setOcupado(true); setCopiado(false)
    try {
      setChaveNova((await api.post('/api/admin/integracao/chave')).chave)
      await carregar()
    } catch (e) { setErro(e.dados?.mensagem || 'Não foi possível gerar a chave.') } finally { setOcupado(false) }
  }
  async function revogar() {
    if (!window.confirm('Revogar a chave? O Quadrante deixa de criar acampamentos e de tirar pessoas da fila até receber uma chave nova.')) return
    setErro(''); setOcupado(true)
    try {
      await api.delete('/api/admin/integracao/chave')
      setChaveNova('')
      await carregar()
    } catch (e) { setErro(e.dados?.mensagem || 'Não foi possível revogar.') } finally { setOcupado(false) }
  }
  async function copiar() {
    try { await navigator.clipboard.writeText(chaveNova); setCopiado(true) } catch { /* sem permissão: a pessoa seleciona */ }
  }

  if (!estado || estado.disponivel === false) return null
  const chave = estado.chaves[0]
  return (
    <section>
      <h2>Integração com o Quadrante</h2>
      <p className="dica">
        Com a integração ligada, cada missão criada no Quadrante vira um acampamento aqui, e o botão
        <strong> "QUADRANTE OK - Liberar Evangelização"</strong> do Quadrante tira da fila quem está nas fichas da missão
        (pelo CPF), registrando o acampamento e a tribo. Quem for retirado das fichas no Quadrante volta para a fila.
        Registros feitos à mão aqui nunca são desfeitos pelo Quadrante.
      </p>
      <p>
        Situação: {chave
          ? <strong className="texto-ok">ligada (chave {chave.prefixo}…, último uso: {dataHora(chave.ultimo_uso_em)})</strong>
          : <strong>desligada</strong>}
        {estado.acampamentosLigados > 0 && <> · {estado.acampamentosLigados} acampamento(s) ligado(s) a missões do Quadrante</>}
      </p>
      {chaveNova && (
        <div className="alerta-ok">
          <p><strong>Copie a chave agora:</strong> ela não aparece de novo. Cole no Quadrante em <strong>Configurações › Pré-fichas</strong>.</p>
          <div className="linha-form">
            <input readOnly value={chaveNova} aria-label="Chave de integração" onFocus={(e) => e.target.select()} />
            <button type="button" className="botao-secundario" onClick={copiar}>{copiado ? 'Copiada' : 'Copiar'}</button>
          </div>
        </div>
      )}
      <div className="botoes-area">
        <button type="button" className="botao-principal pequeno" disabled={ocupado} onClick={gerar}>
          {chave ? 'Gerar chave nova' : 'Gerar chave'}
        </button>
        {chave && <button type="button" className="botao-secundario" disabled={ocupado} onClick={revogar}>Revogar chave</button>}
      </div>
      {erro && <div className="alerta-erro">{erro}</div>}
      <Inicio inicial={estado.inicio ?? {}} />
    </section>
  )
}

/** A partir de qual edição de cada modalidade as missões do Quadrante são sincronizadas. */
function Inicio({ inicial }) {
  const [v, setV] = useState(() => Object.fromEntries(MODALIDADES.map((m) => [m.valor, inicial[m.valor] ?? ''])))
  const [msg, setMsg] = useState('')
  const [erro, setErro] = useState('')
  async function salvar(e) {
    e.preventDefault(); setMsg(''); setErro('')
    try { await api.put('/api/admin/integracao/inicio', { inicio: v }); setMsg('Salvo.') } catch (e2) { setErro(e2.dados?.mensagem || 'Não foi possível salvar.') }
  }
  return (
    <form onSubmit={salvar} className="integracao-inicio">
      <h3>Sincronizar a partir de</h3>
      <p className="dica">Escolha a <strong>primeira edição</strong> de cada modalidade que o Quadrante pode sincronizar. Missões de edições
        anteriores são ignoradas: não criam acampamento e não tiram ninguém da fila (o histórico que veio da planilha fica como está).
        Deixe vazio para sincronizar todas.</p>
      <div className="grade-inicio">
        {MODALIDADES.map((m) => (
          <label key={m.valor}>{m.rotulo}
            <span className="campo-edicao">
              <input id={`inicio-${m.valor}`} type="number" min="1" max="9999" inputMode="numeric" placeholder="todas" value={v[m.valor]}
                onChange={(e) => setV({ ...v, [m.valor]: e.target.value === '' ? '' : Number(e.target.value) })} />º
            </span>
          </label>
        ))}
      </div>
      {erro && <div className="alerta-erro">{erro}</div>}
      {msg && <div className="alerta-ok">{msg}</div>}
      <button className="botao-secundario">Salvar</button>
    </form>
  )
}
