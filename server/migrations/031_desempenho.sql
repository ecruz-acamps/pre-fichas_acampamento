-- Índices nas chaves estrangeiras de cônjuge: sem eles, apagar fichas (ex.: desfazer importação)
-- fazia uma varredura da tabela por ficha apagada.
create index if not exists pre_fichas_conjuge_idx on pre_fichas (conjuge_id) where conjuge_id is not null;
create index if not exists preferencias_conjuge_ficha_idx on preferencias (conjuge_ficha_id) where conjuge_ficha_id is not null;

-- Certidão de casamento enviada antes da inscrição (em binário). Fica no banco, não na memória do servidor;
-- passa para pre_fichas_certidoes quando a inscrição é aceita.
create table if not exists participantes_certidoes_rascunho (
  participante_id bigint primary key references participantes (id) on delete cascade,
  tipo            text not null check (tipo in ('application/pdf', 'image/jpeg')),
  dados           bytea not null check (octet_length(dados) between 100 and 5242880),
  criado_em       timestamptz not null default now()
);

-- A conferência de duplicata também considera fichas retiradas: o índice parcial antigo não as incluía,
-- e por isso cada envio varria a tabela inteira.
drop index if exists pre_fichas_duplicado_idx;
create index pre_fichas_duplicado_idx on pre_fichas (chave_local(nome_completo), data_nascimento)
  where status in ('aguardando', 'em_contato', 'confirmado', 'retirado');
