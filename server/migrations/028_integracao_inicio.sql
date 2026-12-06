-- Integração com o Quadrante: a partir de qual edição de cada modalidade as missões são sincronizadas.
-- Missões de edições anteriores são ignoradas (não criam acampamento nem tiram ninguém da fila), para não mexer
-- no histórico que já veio da planilha. Sem linha para a modalidade = sincroniza todas.
create table integracao_inicio (
  modalidade  text primary key references modalidades (valor) on update cascade on delete cascade,
  numero      integer not null check (numero between 1 and 9999),
  alterado_em timestamptz not null default now(),
  alterado_por bigint references usuarios (id) on delete set null
);
