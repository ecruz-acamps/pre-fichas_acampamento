# Análise de performance e memória — 2026-12-18

Base: branch `claude/remover-whatsapp` (WhatsApp, SMS e VPN já retirados).
Cenário: 20 mil pré-fichas, 30 usuários no painel, 500 envios em 10 min, VM 2 vCPU / 4 GB, celulares simples em 4G.

## Resumo executivo
1. Com a saída da Evolution API, a VM já ganhou cerca de 1 GB.
2. Cada acampamento ainda reserva até **1 GB para o banco e 768 MB para o app**, muito mais do que usa (o banco inteiro tem ~24 MB com 8,7 mil fichas).
3. Ajustar esses limites e a configuração do Postgres pode reduzir cerca de **60% da memória por acampamento** sem perder velocidade.
4. A tela de nomes e a lista completa do painel são os pontos mais pesados no navegador e no servidor com 20 mil fichas.
5. Importar planilha grande e anexar certidão em PDF criam picos de memória que dá para cortar com mudanças pequenas.

## Tabela priorizada

| ID | Título | Impacto | Esforço | Onde | Matriz |
|---|---|---|---|---|---|
| BD-01 (+INF-01, INF-02, BE-04) | Limites de memória e parâmetros do Postgres/Node | ALTO | P | `docker-compose.yml:23-56` | Fazer já |
| BD-02 | Pool de conexões 10 → 5 | MÉDIO | P | `server/db.js:11` | Fazer já |
| BE-02 | Importação xlsx: limites 150 MB/40 MB e buffer guardado | ALTO | P/M | `server/xlsx.js:6`, `server/rotas/importacao.js:9` | Fazer já |
| FE-01 | Tela de nomes renderiza 20 mil linhas, agrupamento quadrático | ALTO | P | `src/admin/Nomes.jsx` | Fazer já |
| BD-04 | Índice em `conjuge_id` (desfazer importação) | ALTO | P | migrações | Fazer já |
| BD-03 | Duplicata no envio faz varredura (OR → union all) | MÉDIO | P | `server/publico.js` | Fazer já |
| BE-03 (+FE-03, BD-06) | Certidão em base64 no JSON (+16 MB RSS por PDF) | MÉDIO | M | `server/rotas/conta.js`, `src/lib/certidao.js` | Fazer já |
| BE-01 (+FE-02, BD-08) | Lista completa sem ETag/304; exportação não é stream | ALTO | M/G | `server/rotas/fila.js:82-127` | Planejar |
| INF-04 | `docker stats` uma vez por coleta; timer 2–5 min | MÉDIO | P | `scripts/gerenciador-executor.sh` | Ganho rápido |
| INF-05 | Painel central 256m → 128m | BAIXO | P | `gerenciador/` compose | Ganho rápido |
| INF-06 | Fixar versão do cloudflared | BAIXO | P | `docker-compose.yml:138` | Ganho rápido |
| INF-09 | Healthcheck a cada 30 s | BAIXO | P | compose | Ganho rápido |
| FE-04/05/06/07/08 | Fonte só latin, CSS separado, limites em listas, preview por object URL | BAIXO | P | `src/` | Ganho rápido |
| BE-05/07/08 | 304 na foto, menos idas ao banco no envio, mapas com teto | BAIXO | P | `server/` | Ganho rápido |
| INF-03 | Postgres único para todos | MÉDIO | G | — | Não fazer agora (só acima de ~15 acampamentos) |
| BE-06, BD-05, BD-07 | Cache de sessão, telefone normalizado, SQL_FICHAS | BAIXO | — | — | Não fazer agora |

## Detalhes dos principais

### BD-01 · Limites e Postgres (conferido no código)
- Hoje: `mem_limit ${MEMORIA_BANCO:-1g}`, `shm_size 256mb`, app `768m` com `--max-old-space-size=512`, Postgres sem `command:` (padrão: 128 MB buffers, 100 conexões, WAL 1 GB).
- Proposta: banco `320m`, `shm 64mb`, `shared_buffers=48MB`, `max_connections=20`, `work_mem=4MB`, `max_wal_size=256MB`, paralelismo desligado, `autovacuum_max_workers=1`; app `384m` com heap 256 (só depois de BE-02).
- Ganho estimado: ~1 GB reservados a menos por acampamento; RSS do banco ~40–50 MB parado.
- Medir: `docker stats --no-stream` antes e depois; p95 do envio e da lista iguais.

### BE-02 · Importação xlsx (conferido)
- `MAX_DESCOMPACTADO = 150 MB` e `inflateRawSync` (bloqueia o processo); arquivo até 40 MB; pendências guardam o buffer inteiro.
- Proposta: 40 MB descompactado, 10 MB de arquivo, inflate assíncrono, guardar o plano já lido.
- Sem isso, reduzir o heap do Node é arriscado.

### FE-01 · Tela de nomes
- Renderiza todas as linhas e agrupa com cópia de arrays (quadrático). Proposta: `push`, `useDeferredValue` e limite de 300 linhas com busca.

### BD-04 · Índice `conjuge_id` (conferido: nenhuma migração cria)
- Desfazer lote de 10 mil: 31,7 s (passa do timeout de 15 s) → ~0,3 s com índice.

### BD-03 · Duplicata
- `OR` impede índice: 165 ms frio com Seq Scan; com `union all`, 3,1 ms frio.

### BE-03 · Certidão
- Base64 dentro do JSON aumenta o corpo da rota de inscrição e gera +16 MB de RSS por PDF de 4 MB. Proposta: PUT binário separado, rota de inscrição volta a 64 KB, imagem reduzida para ~1600 px no celular.

### BE-01 · Lista do painel
- 13 MB por resposta, ~100 ms de banco com 20 mil fichas, sem 304. Proposta: ETag por `max(updated_at)+count(*)`, lista enxuta e exportação em stream.

## Pontos fortes
- `fila_espera` e detalhe da ficha usam índice (< 3 ms).
- `SQL_LISTA` sem N+1; `jit=off` e `statement_timeout` por conexão.
- Compressão e G-10 do relatório anterior resolvidos; índice de auditoria por tipo existe.
- Retirada de WhatsApp/SMS/VPN liberou ~1 GB e processos de fundo.

## Plano em etapas
- **Etapa 1 (fazer já):** BE-02 → BD-01/BD-02 → FE-01 → BD-04 → BD-03 → BE-03.
- **Etapa 2:** BE-01 (ETag/304, lista enxuta, exportação em stream).
- **Etapa 3:** ganhos rápidos de infra e frontend.

## Comparação com 2026-11-11
- Pendentes: V-1 (=BD-01), V-2, V-3, P-1 (=BE-01), G-1 (=BD-03), B-1 (=BD-04), G-8, G-9, G-14, T-1.
- Resolvidos: G-10, G-13, compressão.

## Medido x hipótese
- **Medido** (base de demonstração com 8,7 mil fichas sintéticas): tempos de consulta, tamanho do banco, +16 MB RSS da certidão.
- **Hipótese/estimativa:** memória dos containers (sem Docker no ambiente de análise), valores para 20 mil fichas, ganho de ~60% por acampamento.
