#!/usr/bin/env bash
# WhatsApp dos acampamentos: UM serviço Evolution API na VM (com banco próprio), uma INSTÂNCIA por acampamento.
# Cada acampamento recebe só a chave da instância dele (que não abre a de nenhum outro); a chave-mestra fica só aqui
# (/etc/prefichas/whatsapp.env, root 600). O serviço só é acessível pela rede Docker "prefichas-whatsapp" e, na VM,
# em 127.0.0.1:8085 — nunca pela internet.
#
#   whatsapp-compartilhado.sh ligar     prefichas-NOME   # cria a instância e liga no acampamento (sobe o serviço se preciso)
#   whatsapp-compartilhado.sh desligar  prefichas-NOME   # desconecta, apaga a instância e tira do acampamento
#   whatsapp-compartilhado.sh estado    prefichas-NOME   # open | connecting | close | desligado
#   whatsapp-compartilhado.sh enviar    prefichas-NOME 5548999990000 < texto   # envia pelo número DESTE acampamento
set -euo pipefail
ETC="${PREFICHAS_ETC:-/etc/prefichas}"
CONF="$ETC/whatsapp.env"
PASTA="${WHATSAPP_PASTA:-/var/lib/prefichas-whatsapp}"
OPT="${INSTANCIAS_RAIZ:-/opt}"
EVO="${EVO_URL:-http://127.0.0.1:8085}"                 # acesso da VM ao serviço
EVO_INTERNO="http://prefichas-whatsapp:8080"           # acesso dos acampamentos (rede Docker)
REDE=prefichas-whatsapp
IMAGEM="${EVO_IMAGEM:-evoapicloud/evolution-api:v2.3.8}"
RE_INST='^prefichas-[a-z0-9-]{1,80}$'

erro() { echo "✗ $*" >&2; exit 1; }
conf() { { grep -E "^$1=" "$CONF" 2>/dev/null || true; } | tail -1 | cut -d= -f2-; }
env_de() { { grep -E "^$2=" "$OPT/$1/.env" 2>/dev/null || true; } | tail -1 | cut -d= -f2-; }
inst_valida() { [[ "$1" =~ $RE_INST ]] && [ -f "$OPT/$1/.env" ] && [ ! -L "$OPT/$1/.env" ] || erro "Instância inválida: $1"; }
aleatorio() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
# chamada à Evolution: método caminho [json] → corpo; código HTTP em EVO_CODIGO
evo() {
  local chave="${EVO_CHAVE:-$(conf EVO_CHAVE)}" saida extra=()
  [ -z "${3:-}" ] || extra=(-H 'Content-Type: application/json' --data-binary "$3")
  saida="$(curl -sS --max-time 30 -X "$1" "$EVO$2" -H "apikey: $chave" "${extra[@]}" -w '\n%{http_code}')" || { EVO_CODIGO=000; return 1; }
  EVO_CODIGO="$(printf '%s' "$saida" | tail -1)"; printf '%s' "$saida" | sed '$d'
  case "$EVO_CODIGO" in 2??) return 0 ;; *) return 1 ;; esac
}
grava_env() { # arquivo VAR valor (troca ou acrescenta; arquivo novo + mv, sem perder permissões)
  local f="$1" tmp; tmp="$(mktemp "$(dirname "$f")/.env.XXXXXX")"
  { grep -vE "^$2=" "$f" || true; [ -z "${3+x}" ] || printf '%s=%s\n' "$2" "$3"; } > "$tmp"
  chmod --reference="$f" "$tmp" && mv -f "$tmp" "$f"
}
tira_env() { local f="$1" tmp; tmp="$(mktemp "$(dirname "$f")/.env.XXXXXX")"; grep -vE "^$2=" "$f" > "$tmp" || true; chmod --reference="$f" "$tmp" && mv -f "$tmp" "$f"; }

garantir_servico() {
  mkdir -p "$ETC" && chmod 700 "$ETC"
  if [ ! -s "$CONF" ]; then ( umask 077; printf 'EVO_CHAVE=%s\nEVO_PG_SENHA=%s\n' "$(aleatorio)" "$(aleatorio)" > "$CONF" ); fi
  docker network inspect "$REDE" >/dev/null 2>&1 || docker network create "$REDE" >/dev/null
  mkdir -p "$PASTA" && chmod 700 "$PASTA"
  ( umask 077; cat > "$PASTA/.env" <<ENV
AUTHENTICATION_API_KEY=$(conf EVO_CHAVE)
AUTHENTICATION_EXPOSE_IN_FETCH_INSTANCES=false
SERVER_TYPE=http
SERVER_PORT=8080
SERVER_URL=$EVO_INTERNO
LANGUAGE=pt-BR
DATABASE_PROVIDER=postgresql
DATABASE_CONNECTION_URI=postgresql://evolution:$(conf EVO_PG_SENHA)@banco:5432/evolution?schema=public
DATABASE_CONNECTION_CLIENT_NAME=evolution
DATABASE_SAVE_DATA_INSTANCE=true
DATABASE_SAVE_DATA_NEW_MESSAGE=false
DATABASE_SAVE_MESSAGE_UPDATE=false
DATABASE_SAVE_DATA_CONTACTS=false
DATABASE_SAVE_DATA_CHATS=false
DATABASE_SAVE_DATA_HISTORIC=false
DATABASE_SAVE_DATA_LABELS=false
DATABASE_SAVE_IS_ON_WHATSAPP=false
CACHE_REDIS_ENABLED=false
CACHE_LOCAL_ENABLED=true
DEL_INSTANCE=false
WEBSOCKET_ENABLED=false
LOG_LEVEL=ERROR,WARN
LOG_BAILEYS=error
CONFIG_SESSION_PHONE_CLIENT=Pre-fichas
CONFIG_SESSION_PHONE_NAME=Chrome
QRCODE_LIMIT=30
TELEMETRY_ENABLED=false
POSTGRES_PASSWORD=$(conf EVO_PG_SENHA)
ENV
  )
  cat > "$PASTA/docker-compose.yml" <<YML
# WhatsApp dos acampamentos (gerado por scripts/whatsapp-compartilhado.sh)
name: prefichas-whatsapp
x-logs: &logs
  driver: local
  options: { max-size: "5m", max-file: "3" }
services:
  evolution:
    image: $IMAGEM
    container_name: prefichas-whatsapp
    restart: unless-stopped
    env_file: .env
    depends_on: [banco]
    ports: ["127.0.0.1:8085:8080"]      # só a própria VM; os acampamentos usam a rede $REDE
    volumes: [instancias:/evolution/instances]
    networks: [whatsapp]
    mem_limit: 768m
    logging: *logs
  banco:
    image: postgres:16-alpine
    restart: unless-stopped
    environment: { POSTGRES_DB: evolution, POSTGRES_USER: evolution, POSTGRES_PASSWORD: "\${POSTGRES_PASSWORD}" }
    volumes: [banco:/var/lib/postgresql/data]
    networks: [whatsapp]
    mem_limit: 256m
    logging: *logs
networks:
  whatsapp: { name: $REDE, external: true }
volumes:
  instancias: {}
  banco: {}
YML
  if ! docker ps --format '{{.Names}}' | grep -qx prefichas-whatsapp; then
    echo "→ Subindo o serviço de WhatsApp da VM (primeira vez: baixa a imagem, alguns minutos)…" >&2
    (cd "$PASTA" && docker compose up -d >/dev/null) || erro "Não consegui subir o serviço de WhatsApp."
  fi
  for _ in $(seq 1 "${EVO_ESPERA:-60}"); do curl -s -o /dev/null --max-time 3 "$EVO/" && return 0; sleep 2; done
  erro "O serviço de WhatsApp não respondeu. Veja: docker logs --tail 50 prefichas-whatsapp"
}
override() { # instância: liga a rede do WhatsApp só neste acampamento
  cat > "$OPT/$1/docker-compose.override.yml" <<YML
# Gerado pelo painel central (WhatsApp ligado). Não edite: "desligar" apaga este arquivo.
services:
  app:
    networks:
      default: {}
      whatsapp: { aliases: [$1] }
networks:
  whatsapp: { name: $REDE, external: true }
YML
}
reiniciar() { (cd "$OPT/$1" && timeout 300 docker compose up -d >/dev/null 2>&1) || erro "Gravado, mas falhou ao reiniciar $1."; }

case "${1:-}" in
ligar)
  i="${2:-}"; inst_valida "$i"
  garantir_servico
  tok="$(env_de "$i" WHATSAPP_TOKEN)"
  [[ "$tok" =~ ^[a-f0-9]{64}$ ]] || tok="$(aleatorio)"
  # existe só se a Evolution responder com sucesso E com a instância na lista (inexistente = 404 "not found")
  existe=0; r="$(evo GET "/instance/fetchInstances?instanceName=$i" 2>/dev/null)" && existe="$(printf '%s' "$r" | jq -r 'if type == "array" then length else 0 end' 2>/dev/null || echo 0)"
  if [ "${existe:-0}" = 0 ]; then
    evo POST /instance/create "$(jq -nc --arg n "$i" --arg t "$tok" '{instanceName:$n, token:$t, integration:"WHATSAPP-BAILEYS", qrcode:false}')" >/dev/null \
      || erro "A Evolution recusou criar a instância de $i (HTTP $EVO_CODIGO)."
  fi
  grava_env "$OPT/$i/.env" WHATSAPP_URL "$EVO_INTERNO"
  grava_env "$OPT/$i/.env" WHATSAPP_INSTANCIA "$i"
  grava_env "$OPT/$i/.env" WHATSAPP_TOKEN "$tok"
  override "$i"
  echo "→ $i: reiniciando o sistema para aplicar…" >&2
  reiniciar "$i"
  echo "✓ WhatsApp ligado em $i. O administrador do acampamento conecta o número em Configurações → WhatsApp do acampamento."
  ;;
desligar)
  i="${2:-}"; inst_valida "$i"
  if [ -s "$CONF" ]; then
    evo DELETE "/instance/logout/$i" >/dev/null 2>&1 || true
    evo DELETE "/instance/delete/$i" >/dev/null 2>&1 || true
  fi
  for v in WHATSAPP_URL WHATSAPP_INSTANCIA WHATSAPP_TOKEN; do tira_env "$OPT/$i/.env" "$v"; done
  rm -f -- "$OPT/$i/docker-compose.override.yml"
  echo "→ $i: reiniciando o sistema para aplicar…" >&2
  reiniciar "$i"
  echo "✓ WhatsApp desligado em $i (instância apagada; o número foi desconectado)."
  ;;
esquecer)
  # usado ao APAGAR o acampamento: só desconecta e apaga a instância (não mexe na pasta, que vai ser removida)
  i="${2:-}"; [[ "$i" =~ $RE_INST ]] || erro "Instância inválida."
  [ -s "$CONF" ] || exit 0
  evo DELETE "/instance/logout/$i" >/dev/null 2>&1 || true
  evo DELETE "/instance/delete/$i" >/dev/null 2>&1 || true
  echo "✓ WhatsApp de $i desconectado e instância apagada."
  ;;
estado)
  i="${2:-}"; [[ "$i" =~ $RE_INST ]] || erro "Instância inválida."
  [ -n "$(env_de "$i" WHATSAPP_TOKEN)" ] && [ -s "$CONF" ] || { echo desligado; exit 0; }
  r="$(evo GET "/instance/connectionState/$i")" || { echo indisponivel; exit 0; }
  printf '%s' "$r" | jq -r '.instance.state // "close"'
  ;;
enviar)
  # pelo número DESTE acampamento, com a chave DELE (texto pela entrada padrão). Sai 0 = aceito, 3 = não conectado, 1 = erro.
  i="${2:-}"; n="${3:-}"; inst_valida "$i"
  [[ "$n" =~ ^55[0-9]{10,11}$ ]] || erro "Número inválido."
  tok="$(env_de "$i" WHATSAPP_TOKEN)"; [ -n "$tok" ] || exit 3
  [ "$(EVO_CHAVE="$tok" evo GET "/instance/connectionState/$i" | jq -r '.instance.state // ""' 2>/dev/null)" = open ] || exit 3
  texto="$(cat)"; [ -n "$texto" ] || erro "Mensagem vazia."
  EVO_CHAVE="$tok" evo POST "/message/sendText/$i" "$(jq -nc --arg n "$n" --arg t "$texto" '{number:$n, text:$t, delay:1200}')" >/dev/null \
    || { echo "HTTP $EVO_CODIGO" >&2; exit 1; }
  ;;
*) sed -n '2,12p' "$0"; exit 1 ;;
esac
