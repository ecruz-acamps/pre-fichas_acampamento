// WhatsApp dos acampamentos no painel central: scripts/whatsapp-compartilhado.sh contra uma Evolution API FALSA
// (mesma regra de chave da real: chave-mestra, ou a chave da instância só para a própria instância) e docker falso.
//   node --test gerenciador/teste-whatsapp.mjs
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, chmodSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const RAIZ = new URL('..', import.meta.url).pathname
const T = mkdtempSync(join(tmpdir(), 'whatsapp-'))
const D = { etc: join(T, 'etc'), opt: join(T, 'opt'), pasta: join(T, 'whatsapp'), bin: join(T, 'bin') }
for (const d of Object.values(D)) mkdirSync(d, { recursive: true })
const LOG = join(T, 'docker.log')
writeFileSync(join(D.bin, 'docker'), `#!/bin/sh
echo "docker $* (em $PWD)" >> ${LOG}
case "$1 $2" in
  "network inspect") [ -e ${T}/rede ] ;;
  "network create") touch ${T}/rede ;;
  "ps --format") [ -e ${T}/no-ar ] && echo prefichas-whatsapp ;;
  "compose up") case "$PWD" in ${D.pasta}) touch ${T}/no-ar ;; esac ;;
esac
exit 0
`); chmodSync(join(D.bin, 'docker'), 0o755)

function instancia(nome) {
  const d = join(D.opt, nome); mkdirSync(d, { recursive: true })
  writeFileSync(join(d, '.env'), `COMPOSE_PROJECT_NAME=${nome}\nNOME_ACAMPAMENTO=${nome}\nPOSTGRES_PASSWORD=segredo-${nome}\n`); chmodSync(join(d, '.env'), 0o600)
}
instancia('prefichas-padre-pio'); instancia('prefichas-santa-albertina')
const lerEnv = (nome) => Object.fromEntries(readFileSync(join(D.opt, nome, '.env'), 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]))

// ---- Evolution falsa
const evo = { inst: new Map(), pedidos: [] }
let mestra = () => (readFileSync(join(D.etc, 'whatsapp.env'), 'utf8').match(/^EVO_CHAVE=(.*)$/m) ?? [])[1]
const servidor = createServer((req, res) => {
  let corpo = ''; req.on('data', (c) => (corpo += c)); req.on('end', () => {
    const u = new URL(req.url, 'http://x'); const partes = u.pathname.split('/').filter(Boolean); const chave = req.headers.apikey
    evo.pedidos.push({ metodo: req.method, caminho: u.pathname, chave })
    const json = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
    if (u.pathname === '/') return json(200, { status: 200, message: 'Welcome' })
    if (u.pathname === '/instance/create') {
      if (chave !== mestra()) return json(401, { error: 'Unauthorized' })
      const b = JSON.parse(corpo); evo.inst.set(b.instanceName, { token: b.token, state: 'close' }); return json(201, { instance: { instanceName: b.instanceName }, hash: b.token })
    }
    const nome = decodeURIComponent(partes[2] ?? u.searchParams.get('instanceName') ?? '')
    const i = evo.inst.get(nome)
    // como a real: instância inexistente = 404 com um objeto de erro (não uma lista vazia)
    if (u.pathname === '/instance/fetchInstances') { if (chave !== mestra()) return json(401, {}); return i ? json(200, [{ name: nome }]) : json(404, { status: 404, error: 'Not Found', response: { message: [`Instance "${nome}" not found`] } }) }
    if (!i) return json(404, { error: 'not found' })
    if (chave !== mestra() && chave !== i.token) return json(401, { error: 'Unauthorized' })
    if (u.pathname.startsWith('/instance/connectionState/')) return json(200, { instance: { instanceName: nome, state: i.state } })
    if (u.pathname.startsWith('/instance/logout/')) { i.state = 'close'; return json(200, {}) }
    if (u.pathname.startsWith('/instance/delete/')) { evo.inst.delete(nome); return json(200, {}) }
    if (u.pathname.startsWith('/message/sendText/')) { if (i.state !== 'open') return json(400, {}); i.enviadas = [...(i.enviadas ?? []), JSON.parse(corpo)]; return json(201, {}) }
    return json(404, {})
  })
})
let url
before(async () => { await new Promise((r) => servidor.listen(0, '127.0.0.1', r)); url = `http://127.0.0.1:${servidor.address().port}` })
after(() => servidor.close())

// assíncrono: a Evolution falsa roda neste mesmo processo e precisa responder enquanto o script espera
const wa = (args, entrada = '') => new Promise((ok) => {
  const p = spawn('bash', [join(RAIZ, 'scripts/whatsapp-compartilhado.sh'), ...args], {
    env: { ...process.env, PATH: `${D.bin}:${process.env.PATH}`, PREFICHAS_ETC: D.etc, WHATSAPP_PASTA: D.pasta, INSTANCIAS_RAIZ: D.opt, EVO_URL: url, EVO_ESPERA: '3' } })
  let stdout = '', stderr = ''; p.stdout.on('data', (c) => (stdout += c)); p.stderr.on('data', (c) => (stderr += c))
  p.on('close', (status) => ok({ status, stdout, stderr })); p.stdin.end(entrada)
})

test('ligar: sobe o serviço (imagem fixa, nada de mensagens/contatos guardados), cria a instância com uma chave só deste acampamento', async () => {
  const r = (await wa(['ligar', 'prefichas-padre-pio']))
  assert.equal(r.status, 0, r.stderr + r.stdout); assert.match(r.stdout, /WhatsApp ligado em prefichas-padre-pio/)
  assert.equal((statSync(join(D.etc, 'whatsapp.env')).mode & 0o777).toString(8), '600', 'chave-mestra só do root')
  const compose = readFileSync(join(D.pasta, 'docker-compose.yml'), 'utf8')
  assert.match(compose, /image: evoapicloud\/evolution-api:v2\.3\.8/); assert.match(compose, /"127\.0\.0\.1:8085:8080"/)
  const envEvo = readFileSync(join(D.pasta, '.env'), 'utf8')
  for (const v of ['DATABASE_SAVE_DATA_NEW_MESSAGE=false', 'DATABASE_SAVE_DATA_CONTACTS=false', 'DATABASE_SAVE_DATA_CHATS=false', 'TELEMETRY_ENABLED=false', 'AUTHENTICATION_EXPOSE_IN_FETCH_INSTANCES=false', 'DATABASE_SAVE_DATA_INSTANCE=true'])
    assert.ok(envEvo.includes(v), v)
  const e = lerEnv('prefichas-padre-pio')
  assert.deepEqual([e.WHATSAPP_URL, e.WHATSAPP_INSTANCIA], ['http://prefichas-whatsapp:8080', 'prefichas-padre-pio'])
  assert.match(e.WHATSAPP_TOKEN, /^[a-f0-9]{64}$/); assert.notEqual(e.WHATSAPP_TOKEN, mestra(), 'o acampamento nunca recebe a chave-mestra')
  assert.equal(evo.inst.get('prefichas-padre-pio').token, e.WHATSAPP_TOKEN)
  assert.match(readFileSync(join(D.opt, 'prefichas-padre-pio/docker-compose.override.yml'), 'utf8'), /name: prefichas-whatsapp, external: true/)
  assert.equal(lerEnv('prefichas-santa-albertina').WHATSAPP_TOKEN, undefined, 'os outros acampamentos não mudam')
  assert.equal(existsSync(join(D.opt, 'prefichas-santa-albertina/docker-compose.override.yml')), false)
  assert.equal((statSync(join(D.opt, 'prefichas-padre-pio/.env')).mode & 0o777).toString(8), '600', 'o .env continua só do root')
})

test('ligar de novo não troca a chave nem cria outra instância; cada acampamento tem a sua chave', async () => {
  const antes = lerEnv('prefichas-padre-pio').WHATSAPP_TOKEN; evo.pedidos = []
  assert.equal((await wa(['ligar', 'prefichas-padre-pio'])).status, 0)
  assert.equal(lerEnv('prefichas-padre-pio').WHATSAPP_TOKEN, antes)
  assert.equal(evo.pedidos.filter((p) => p.caminho === '/instance/create').length, 0)
  assert.equal((await wa(['ligar', 'prefichas-santa-albertina'])).status, 0)
  assert.notEqual(lerEnv('prefichas-santa-albertina').WHATSAPP_TOKEN, antes)
})

test('enviar: pelo número DESTE acampamento e com a chave DELE; desconectado = código 3; número e instância validados', async () => {
  assert.equal((await wa(['enviar', 'prefichas-padre-pio', '5548999990000'], 'Parabéns!')).status, 3, 'não conectado')
  evo.inst.get('prefichas-padre-pio').state = 'open'; evo.pedidos = []
  const r = (await wa(['enviar', 'prefichas-padre-pio', '5548999990000'], 'Parabéns, Maria!'))
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(evo.inst.get('prefichas-padre-pio').enviadas, [{ number: '5548999990000', text: 'Parabéns, Maria!', delay: 1200 }])
  assert.ok(evo.pedidos.every((p) => p.chave === lerEnv('prefichas-padre-pio').WHATSAPP_TOKEN), 'usa a chave do acampamento, não a mestra')
  assert.equal(evo.inst.get('prefichas-santa-albertina').enviadas, undefined)
  assert.notEqual((await wa(['enviar', 'prefichas-padre-pio', '+1 999'], 'x')).status, 0)
  assert.notEqual((await wa(['enviar', '../etc', '5548999990000'], 'x')).status, 0)
  assert.equal((await wa(['estado', 'prefichas-padre-pio'])).stdout.trim(), 'open')
  assert.equal((await wa(['estado', 'prefichas-sem-whatsapp'])).stdout.trim(), 'desligado')
})

test('desligar: desconecta, apaga a instância e tira a chave e a rede do acampamento; esquecer (ao apagar) só apaga a instância', async () => {
  const r = (await wa(['desligar', 'prefichas-padre-pio']))
  assert.equal(r.status, 0, r.stderr)
  assert.equal(evo.inst.has('prefichas-padre-pio'), false)
  const e = lerEnv('prefichas-padre-pio')
  assert.equal(e.WHATSAPP_TOKEN, undefined); assert.equal(e.WHATSAPP_URL, undefined); assert.equal(e.POSTGRES_PASSWORD, 'segredo-prefichas-padre-pio', 'o resto do .env fica')
  assert.equal(existsSync(join(D.opt, 'prefichas-padre-pio/docker-compose.override.yml')), false)
  assert.equal(evo.inst.has('prefichas-santa-albertina'), true, 'o outro acampamento continua')
  assert.equal((await wa(['esquecer', 'prefichas-santa-albertina'])).status, 0)
  assert.equal(evo.inst.has('prefichas-santa-albertina'), false)
})
