-- "Retirar da fila": o coordenador (ou a equipe) tira a pessoa da fila quando sabe que ela já fez acampamento em outro
-- lugar do Brasil. A justificativa é obrigatória e fica no histórico da ficha (tipo 'retirada').
alter table pre_fichas drop constraint pre_fichas_status_check;
alter table pre_fichas add constraint pre_fichas_status_check
  check (status in ('aguardando', 'em_contato', 'confirmado', 'desistiu', 'participou', 'retirado'));
alter table pre_fichas_historico drop constraint pre_fichas_historico_tipo_check;
alter table pre_fichas_historico add constraint pre_fichas_historico_tipo_check
  check (tipo in ('inscricao', 'status', 'observacao', 'recusa', 'fim_da_fila', 'acampamento', 'preferencia', 'conjuge', 'edicao', 'modalidade', 'retirada'));
