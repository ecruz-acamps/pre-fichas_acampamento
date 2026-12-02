-- Conversas pelo WhatsApp (opcional: Configurações → "Conversas pelo WhatsApp"). Guarda as mensagens que chegam ao número
-- do acampamento e as respostas da equipe. A conversa aparece para quem pode alterar a pré-ficha ligada ao telefone.
-- Áudios, fotos e documentos ficam só aqui (nunca em log) e o arquivo é apagado sozinho depois de 30 dias.
create table whatsapp_mensagens (
  id            bigint generated always as identity primary key,
  telefone      text not null check (telefone ~ '^55\d{10,11}$'),
  pre_ficha_id  bigint references pre_fichas (id) on delete set null,
  direcao       text not null check (direcao in ('entrada', 'saida')),
  tipo          text not null default 'texto' check (tipo in ('texto', 'audio', 'imagem', 'documento', 'outro')),
  texto         text check (char_length(texto) <= 4000),
  midia         bytea,
  midia_tipo    text check (midia_tipo ~ '^(audio|image|application)/[a-z0-9.+-]+$'),
  midia_nome    text check (char_length(midia_nome) <= 200),
  midia_apagada boolean not null default false,
  evo_id        text unique check (char_length(evo_id) <= 100),
  nome_contato  text check (char_length(nome_contato) <= 100),
  usuario_id    bigint references usuarios (id) on delete set null,
  fila_id       bigint references whatsapp_fila (id) on delete set null,
  lida          boolean not null default false,
  criado_em     timestamptz not null default now()
);
create index whatsapp_mensagens_tel_idx on whatsapp_mensagens (telefone, criado_em desc);
create index whatsapp_mensagens_ficha_idx on whatsapp_mensagens (pre_ficha_id);
create index whatsapp_mensagens_midia_idx on whatsapp_mensagens (criado_em) where midia is not null;

alter table whatsapp_fila drop constraint whatsapp_fila_motivo_check;
alter table whatsapp_fila add constraint whatsapp_fila_motivo_check check (motivo in ('status', 'teste', 'posicao', 'conversa'));
