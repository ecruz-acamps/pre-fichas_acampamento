-- WhatsApp automático (Evolution API) removido na versão 2.46.0: apaga a fila de mensagens (telefones e textos
-- de mensagens já enviadas ou pendentes) e o controle de "marcos" da posição na fila.
drop table if exists whatsapp_fila;
alter table pre_fichas drop column if exists marco_fila_avisado;
