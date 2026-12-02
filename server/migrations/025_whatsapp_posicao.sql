-- WhatsApp: aviso de posição na fila por MARCOS (ex.: 50, 20, 10, 5). Guarda o último marco já avisado de cada ficha,
-- para avisar só quando a pessoa cruza um marco novo (nunca a cada posição).
alter table pre_fichas add column marco_fila_avisado integer;
alter table whatsapp_fila drop constraint whatsapp_fila_motivo_check;
alter table whatsapp_fila add constraint whatsapp_fila_motivo_check check (motivo in ('status', 'teste', 'posicao'));
