-- 028 · Participantes sem pré-ficha (integração com o Quadrante)
-- Quem o Quadrante enviou no "Liberar Evangelização" com um CPF que não tem pré-ficha aqui (entrou no acampamento
-- sem passar pela fila). Fica registrado no acampamento só com nome, CPF e tribo, para o histórico ficar completo e
-- para avisar "este CPF já fez o acampamento" se um dia a pessoa preencher uma pré-ficha.
-- O Quadrante é o dono da lista: cada envio refaz a lista do acampamento.
create table participantes_sem_preficha (
  id              bigint generated always as identity primary key,
  acampamento_id  bigint not null references acampamentos (id) on delete cascade,
  cpf             text not null check (cpf ~ '^\d{11}$'),
  nome            text not null check (char_length(nome) between 1 and 150),
  tribo           text check (char_length(tribo) <= 40),
  criado_em       timestamptz not null default now(),
  unique (acampamento_id, cpf)
);
create index participantes_sem_preficha_cpf_idx on participantes_sem_preficha (cpf);
