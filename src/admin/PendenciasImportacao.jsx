import { useEffect, useState } from 'react'
import { api } from '../lib/api.js'
import Detalhe from './Detalhe.jsx'

const ROTULO = {
  nome: 'Nome', cpf: 'CPF', 'data de nascimento': 'Data de nascimento (dd/mm/aaaa)', sexo: 'Sexo (Masculino/Feminino)', 'estado civil': 'Estado civil',
  telefone: 'Telefone', 'data da pre-ficha': 'Data da pré-ficha (dd/mm/aaaa) — vazio = já fez acampamento', 'aguardando acampamento': 'Aguardando acampamento (Sênior, Juvenil, FAC, Casais, Mirim) — vazio = já fez',
  'onde fui campista': 'Onde fui campista (ex.: 16º Sênior - São Padre Pio (Vermelha))', 'nome do conjuge': 'Nome do cônjuge', 'cpf do conjuge': 'CPF do cônjuge',
  cidade: 'Cidade', estado: 'Estado (UF)', bairro: 'Bairro',
}
const SITUACAO = { pendente: 'pendente', importada: 'importada', descartada: 'descartada', conferida: 'conferida' }
const ABAS = [
  { id: 'quarentena', rotulo: 'Não importadas', filtro: (x) => x.tipo === 'quarentena' && x.situacao === 'pendente' },
  { id: 'conferir', rotulo: 'Para conferir', filtro: (x) => x.tipo === 'conferir' && x.situacao === 'pendente' },
  { id: 'resolvidas', rotulo: 'Resolvidas', filtro: (x) => x.situacao !== 'pendente' },
]

/** Pendências da importação: linhas da planilha que não entraram (corrigir e importar, ou descartar) e fichas importadas para conferir. */
export default function PendenciasImportacao({ usuario, marca, nucleos = [] }) {
  const [lista, setLista] = useState(null)
  const [aba, setAba] = useState('quarentena')
  const [busca, setBusca] = useState('')
  const [aberta, setAberta] = useState(null)
  const [ficha, setFicha] = useState(null)
  const [aviso, setAviso] = useState('')
  const carregar = () => api.get('/api/admin/importacao/pendencias').then(setLista).catch(() => setLista([]))
  useEffect(() => { carregar() }, [])

  const contagem = Object.fromEntries(ABAS.map((a) => [a.id, (lista ?? []).filter(a.filtro).length]))
  const linhas = (lista ?? []).filter(ABAS.find((a) => a.id === aba).filtro)
    .filter((x) => !busca || `${x.nome ?? ''} ${x.motivo} ${x.linha}`.toLowerCase().includes(busca.toLowerCase()))

  async function resolver(x, acao, observacao) {
    await api.post(`/api/admin/importacao/pendencias/${x.id}/resolver`, { acao, observacao })
    await carregar()
  }

  return (
    <section className="pendencias">
      <h1>Pendências da importação</h1>
      <p className="dica">Linhas da planilha que <strong>não foram importadas</strong> (corrija e importe, ou descarte) e fichas importadas que pedem <strong>conferência</strong>.
        A modalidade que não bate com a idade se ajusta em <strong>Revisar modalidade</strong>.</p>
      {aviso && <div className="alerta-ok">{aviso}</div>}
      <div className="pendencias-abas" role="tablist">
        {ABAS.map((a) => (
          <button key={a.id} role="tab" aria-selected={aba === a.id} className={`aba ${aba === a.id ? 'ativa' : ''}`} onClick={() => { setAba(a.id); setAberta(null) }}>
            {a.rotulo} <span className="contador">{contagem[a.id]}</span>
          </button>
        ))}
      </div>
      <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar por nome, motivo ou linha da planilha" aria-label="Buscar" className="pendencias-busca" />
      {lista === null && <p className="carregando">Carregando…</p>}
      {lista && !linhas.length && <p className="dica">{lista.length ? 'Nada aqui.' : 'Nenhuma pendência: as importações feitas daqui em diante aparecem aqui.'}</p>}
      <div className="tabela-rolavel">
        <table className="tabela pendencias-tabela">
          {linhas.length > 0 && <thead><tr><th>Linha</th><th>Nome</th><th>Motivo</th><th>{aba === 'resolvidas' ? 'Situação' : ''}</th></tr></thead>}
          <tbody>
            {linhas.map((x) => (
              <tr key={x.id} className={aberta === x.id ? 'aberta' : ''}>
                <td className="num">{x.linha}</td>
                <td>{x.nome || <em className="dica">sem nome</em>}</td>
                <td className="motivo">{x.motivo.split('\n').map((m, i) => <div key={i}>{m}</div>)}</td>
                <td className="pend-acoes"><div>
                  {aba === 'quarentena' && <button className="botao-principal pequeno" onClick={() => setAberta(aberta === x.id ? null : x.id)}>{aberta === x.id ? 'Fechar' : 'Corrigir'}</button>}
                  {aba === 'conferir' && <>
                    <button className="botao-secundario pequeno" onClick={async () => setFicha(await api.get(`/api/admin/pre-fichas/${x.pre_ficha_id}`))}>Abrir ficha</button>
                    <button className="botao-principal pequeno" onClick={() => resolver(x, 'conferida')}>Conferida</button>
                  </>}
                  {aba === 'resolvidas' && <>
                    <span className={`selo-status situacao-${x.situacao}`}>{SITUACAO[x.situacao]}</span>
                    <small className="dica bloco">{x.resolvido_por}{x.observacao ? `: ${x.observacao}` : ''}</small>
                    {['descartada', 'conferida'].includes(x.situacao) && <button className="link" onClick={() => resolver(x, 'reabrir')}>reabrir</button>}
                  </>}
                </div></td>
              </tr>
            )).flatMap((tr, i) => (aberta === linhas[i].id ? [tr, <tr key={`f${linhas[i].id}`} className="pendencia-form-linha"><td colSpan={4}>
              <Corrigir id={linhas[i].id} onPronto={(msg) => { setAberta(null); setAviso(msg); carregar() }} onDescartar={(obs) => resolver(linhas[i], 'descartar', obs).then(() => { setAberta(null); setAviso('Linha descartada.') })} />
            </td></tr>] : [tr]))}
          </tbody>
        </table>
      </div>
      {ficha && <Detalhe ficha={ficha} marca={marca} usuario={usuario} nomeNucleo={(id) => nucleos.find((n) => n.id === id)?.nome} onFechar={() => setFicha(null)}
        onSalvar={async (campos) => { try { setFicha(await api.patch(`/api/admin/pre-fichas/${ficha.id}`, campos)); return true } catch { return false } }}
        onFilaAlterada={() => {}} onFichaAtualizada={(f) => setFicha(f)} />}
    </section>
  )
}

function Corrigir({ id, onPronto, onDescartar }) {
  const [p, setP] = useState(null)
  const [v, setV] = useState({})
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [descartar, setDescartar] = useState(null)
  useEffect(() => { api.get(`/api/admin/importacao/pendencias/${id}`).then((r) => { setP(r); setV(Object.fromEntries(r.editaveis.map((k) => [k, r.valores?.[k] ?? '']))) }) }, [id])
  if (!p) return <p className="carregando">Carregando…</p>
  async function importar(e) {
    e.preventDefault(); setErro(''); setOcupado(true)
    try {
      const r = await api.post(`/api/admin/importacao/pendencias/${id}/importar`, { valores: v })
      onPronto(`Importada${r.tipo === 'campista' ? ' como "Já participou"' : ' na fila de espera'}${r.alertas?.length ? ' (foi para "Para conferir")' : ''}.`)
    } catch (e2) { setErro(e2.dados?.mensagem || 'Não foi possível importar.') } finally { setOcupado(false) }
  }
  return (
    <form className="pendencia-form" onSubmit={importar}>
      <div className="grade-campos">
        {p.editaveis.map((k) => (
          <label key={k} className={k === 'onde fui campista' ? 'largo' : ''}>{ROTULO[k] ?? k}
            {k === 'onde fui campista'
              ? <textarea id={`p-${k}`} rows={2} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />
              : <input id={`p-${k}`} value={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.value })} />}
          </label>
        ))}
      </div>
      {erro && <div className="alerta-erro">{erro}</div>}
      <div className="botoes">
        <button className="botao-principal" disabled={ocupado}>{ocupado ? 'Importando…' : 'Importar com estas correções'}</button>
        {descartar === null
          ? <button type="button" className="botao-secundario" onClick={() => setDescartar('')}>Não importar…</button>
          : <span className="descartar">
              <input id="p-descartar" value={descartar} onChange={(e) => setDescartar(e.target.value)} placeholder="Motivo (ex.: cadastro de teste, pessoa faleceu)" maxLength={500} />
              <button type="button" className="botao-secundario" disabled={descartar.trim().length < 5} onClick={() => onDescartar(descartar)}>Confirmar</button>
            </span>}
      </div>
      <p className="dica">Os outros dados da linha (endereço, paróquia, saúde…) entram como vieram da planilha.</p>
    </form>
  )
}
