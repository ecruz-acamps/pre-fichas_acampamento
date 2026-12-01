-- WhatsApp do acampamento: fila de mensagens. Envio devagar (intervalo aleatório e limite por dia), para reduzir o risco
-- de o WhatsApp bloquear o número do acampamento. Só o servidor do acampamento lê e grava esta tabela.
create table whatsapp_fila (
  id           bigint generated always as identity primary key,
  telefone     text not null check (telefone ~ '^55\d{10,11}$'),
  texto        text not null check (char_length(texto) between 1 and 1000),
  motivo       text not null default 'status' check (motivo in ('status', 'teste')),
  pre_ficha_id bigint references pre_fichas (id) on delete cascade,
  criado_em    timestamptz not null default now(),
  enviado_em   timestamptz,
  tentativas   integer not null default 0,
  erro         text
);
create index whatsapp_fila_pendentes_idx on whatsapp_fila (criado_em) where enviado_em is null;
create index whatsapp_fila_enviados_idx on whatsapp_fila (enviado_em) where enviado_em is not null;
