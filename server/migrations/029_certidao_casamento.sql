-- Certidão de casamento religioso das pré-fichas da modalidade Casais. Uma por pré-ficha, em tabela própria
-- (não pesa nas listas) e apagada junto com a pré-ficha. Só PDF ou JPEG (o JPEG chega sem metadados).
create table pre_fichas_certidoes (
  pre_ficha_id   bigint primary key references pre_fichas (id) on delete cascade,
  tipo           text not null check (tipo in ('application/pdf', 'image/jpeg')),
  dados          bytea not null check (octet_length(dados) between 100 and 5242880),
  enviado_por    text not null default 'participante' check (enviado_por in ('participante', 'equipe')),
  atualizado_em  timestamptz not null default now()
);
