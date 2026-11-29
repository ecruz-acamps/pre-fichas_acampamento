-- 024 · Integração com o Quadrante (sistema de gestão das missões)
--  - chave de integração: o Quadrante chama /api/integracao/v1 com "Authorization: Bearer <chave>".
--    Só o hash (sha256) fica no banco; a chave aparece uma única vez, ao ser gerada.
--  - acampamentos.quadrante_missao_id: o acampamento que corresponde a uma missão do Quadrante.
--  - participacoes.origem = 'quadrante': registro feito pelo Quadrante (só esses o Quadrante pode desfazer).
create table integracao_chaves (
  id             bigint generated always as identity primary key,
  nome           text not null default 'Quadrante' check (char_length(nome) <= 60),
  chave_hash     text not null unique check (chave_hash ~ '^[0-9a-f]{64}$'),
  prefixo        text not null check (char_length(prefixo) <= 16),
  criado_em      timestamptz not null default now(),
  criado_por     bigint references usuarios (id) on delete set null,
  ultimo_uso_em  timestamptz,
  revogada_em    timestamptz
);

alter table acampamentos add column quadrante_missao_id integer check (quadrante_missao_id > 0);
create unique index acampamentos_quadrante_uk on acampamentos (quadrante_missao_id) where quadrante_missao_id is not null;

alter table participacoes add column origem text check (origem in ('quadrante'));
