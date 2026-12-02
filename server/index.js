import { lerConfig } from './config.js'
import { criarPool, migrar } from './db.js'
import { construirApp } from './app.js'
import { limparSessoesExpiradas } from './sessao.js'
import { aplicarMarcaInicial } from './marca.js'
import { carregarModalidades } from './modalidades.js'
import { chavesPush, escutarMudancas } from './avisos.js'
import { iniciarFilaWhatsapp, iniciarMarcos } from './whatsapp.js'
import { iniciarConversas } from './conversas.js'

const config = lerConfig()
const pool = criarPool(config.databaseUrl)
const app = await construirApp({ pool, config })

await migrar(pool, app.log)
await carregarModalidades(pool)   // só agora a tabela de modalidades existe (instalação nova ou atualização)
await aplicarMarcaInicial(pool, config.marcaInicial, app.log, config.nomeInicial)

await chavesPush(pool)            // gera as chaves dos avisos no celular na primeira vez
const pararAvisos = escutarMudancas(pool, { config, log: app.log })
const pararWhatsapp = iniciarFilaWhatsapp(pool, { config, log: app.log })   // nada faz se o WhatsApp não estiver ligado
const pararMarcos = iniciarMarcos(pool, { config, log: app.log })           // posição na fila por marcos (se ligado)
const pararConversas = iniciarConversas(pool, { config, log: app.log })     // aviso de mensagens recebidas (se a opção estiver ligada)

const limpeza = setInterval(() => limparSessoesExpiradas(pool).catch((e) => app.log.error(e)), 60 * 60 * 1000)
limpeza.unref()

async function encerrar(sinal) {
  app.log.info(`Recebido ${sinal}, encerrando…`)
  app.verificadorAtualizacao.parar()
  await pararAvisos()
  await pararWhatsapp()
  await pararMarcos()
  await pararConversas()
  await app.close()
  await pool.end()
  process.exit(0)
}
process.on('SIGTERM', () => encerrar('SIGTERM'))
process.on('SIGINT', () => encerrar('SIGINT'))

await app.listen({ port: config.porta, host: config.host })

const instalada = app.verificadorAtualizacao.instalada
app.log.info({ versao: instalada.versao, commit: instalada.commit?.slice(0, 7) ?? 'desconhecido' }, 'Versão instalada')
if (config.atualizacao.ativo) app.verificadorAtualizacao.iniciar(config.atualizacao.horas)
