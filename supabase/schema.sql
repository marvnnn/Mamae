-- LauSemijoias · banco de dados (Supabase / Postgres)
-- Rode este arquivo inteiro no SQL Editor do Supabase, uma vez, num projeto novo.
--
-- Regras de segurança:
--   * O público (chave anon) só enxerga a view "vitrine": peças disponíveis e sem preço de custo.
--   * Só quem está na tabela "admins" (a Lau) lê e altera produtos, pedidos e vendas pelo painel.
--   * Reservar peças, confirmar pagamento e liberar pedido são funções que só o servidor (service_role) executa.

create extension if not exists pgcrypto;

-- ---------- Administradoras ----------
create table if not exists admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  criado_em timestamptz not null default now()
);
alter table admins enable row level security;

create or replace function is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from admins where user_id = auth.uid());
$$;

create policy "admin vê admins" on admins for select using (is_admin());

-- ---------- Produtos ----------
create table if not exists produtos (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique,
  nome text not null,
  tipo text not null,
  material text not null,
  descricao text not null default '',
  preco numeric(10, 2) not null check (preco >= 0),
  custo numeric(10, 2) not null default 0 check (custo >= 0),
  status text not null default 'disponivel' check (status in ('disponivel', 'reservado', 'vendido')),
  reservado_ate timestamptz,
  fotos text[] not null default '{}',
  peso_g integer not null default 30 check (peso_g > 0),
  criado_em timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);
alter table produtos enable row level security;
create policy "admin gerencia produtos" on produtos for all using (is_admin()) with check (is_admin());

-- Vitrine pública: roda com os direitos do dono da view, por isso expõe só estas colunas.
-- Uma reserva vencida (cliente desistiu do Pix) volta a aparecer sozinha.
create or replace view vitrine as
  select id, codigo, nome, tipo, material, descricao, preco, fotos, criado_em
  from produtos
  where status = 'disponivel' or (status = 'reservado' and reservado_ate < now());
revoke all on vitrine from anon, authenticated;
grant select on vitrine to anon, authenticated;

-- ---------- Pedidos online ----------
create table if not exists pedidos (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  status text not null default 'aguardando_pagamento'
    check (status in ('aguardando_pagamento', 'pago', 'enviado', 'entregue', 'cancelado', 'problema')),
  cliente_nome text not null,
  cliente_whatsapp text not null,
  cliente_email text not null,
  entrega jsonb not null,               -- { servico, nome, prazo, cep, rua, numero, complemento, bairro, cidade, uf }
  subtotal numeric(10, 2) not null,
  frete numeric(10, 2) not null,
  total numeric(10, 2) not null,
  mp_preference_id text,
  mp_payment_id text,
  mp_status text,
  rastreio text,
  observacao text,
  criado_em timestamptz not null default now(),
  pago_em timestamptz,
  expira_em timestamptz not null
);
alter table pedidos enable row level security;
create policy "admin gerencia pedidos" on pedidos for all using (is_admin()) with check (is_admin());

create table if not exists pedido_itens (
  pedido_id uuid not null references pedidos (id) on delete cascade,
  produto_id uuid references produtos (id) on delete set null, -- fica nulo se a peça for excluída; código, nome e preço ficam
  codigo text not null,
  nome text not null,
  preco numeric(10, 2) not null,
  primary key (pedido_id, codigo)
);
alter table pedido_itens enable row level security;
create policy "admin gerencia itens" on pedido_itens for all using (is_admin()) with check (is_admin());

-- ---------- Vendas presenciais (painel) ----------
create table if not exists vendas (
  id uuid primary key default gen_random_uuid(),
  origem text not null default 'balcao' check (origem in ('balcao', 'online')),
  pedido_id uuid references pedidos (id),
  cliente text not null default '',
  itens jsonb not null,                  -- [{ produto_id, codigo, nome, preco, custo }]
  subtotal numeric(10, 2) not null,
  desconto numeric(10, 2) not null default 0,
  total numeric(10, 2) not null,
  pagamento text not null,
  parcelas integer not null default 1,
  criado_em timestamptz not null default now()
);
alter table vendas enable row level security;
create policy "admin gerencia vendas" on vendas for all using (is_admin()) with check (is_admin());

-- ---------- Funções do servidor ----------

-- Reserva todas as peças ou nenhuma. Devolve os ids que não estão disponíveis (vazio = reservou).
create or replace function reservar_produtos(ids uuid[], minutos integer)
returns uuid[] language plpgsql security definer set search_path = public as $$
declare
  faltando uuid[];
begin
  perform 1 from produtos where id = any(ids) for update;
  select coalesce(array_agg(i), '{}') into faltando
  from unnest(ids) as i
  where not exists (
    select 1 from produtos p
    where p.id = i and (p.status = 'disponivel' or (p.status = 'reservado' and p.reservado_ate < now()))
  );
  if array_length(faltando, 1) > 0 then
    return faltando;
  end if;
  update produtos set status = 'reservado', reservado_ate = now() + make_interval(mins => minutos), atualizado_em = now()
  where id = any(ids);
  return '{}';
end $$;

-- Marca o pedido como pago e as peças como vendidas. Se alguma peça já foi vendida por outro caminho
-- (reserva venceu e alguém comprou no balcão), o pedido vai para "problema" para a Lau devolver o dinheiro.
create or replace function confirmar_pagamento(p_pedido uuid, p_payment text, p_status text)
returns text language plpgsql security definer set search_path = public as $$
declare
  ped pedidos;
  conflito integer;
begin
  select * into ped from pedidos where id = p_pedido for update;
  if not found then return 'nao_encontrado'; end if;
  if ped.status in ('pago', 'enviado', 'entregue', 'problema') then return 'ja_pago'; end if;

  -- Pagamento de pedido cancelado ou com peça excluída: vira "problema" para a Lau devolver o valor.
  if ped.status = 'cancelado' or exists (select 1 from pedido_itens where pedido_id = p_pedido and produto_id is null) then
    update pedidos set status = 'problema', mp_payment_id = p_payment, mp_status = p_status, pago_em = now(),
      observacao = 'Pago, mas o pedido tinha sido cancelado ou uma peça foi excluída. Devolver o valor pelo Mercado Pago ou combinar troca.'
    where id = p_pedido;
    return 'conflito';
  end if;

  perform 1 from produtos where id in (select produto_id from pedido_itens where pedido_id = p_pedido) for update;
  select count(*) into conflito from produtos p
  join pedido_itens i on i.produto_id = p.id and i.pedido_id = p_pedido
  where p.status = 'vendido';

  if conflito > 0 then
    update pedidos set status = 'problema', mp_payment_id = p_payment, mp_status = p_status, pago_em = now(),
      observacao = 'Pago, mas uma ou mais peças já tinham sido vendidas. Devolver o valor pelo Mercado Pago ou combinar troca.'
    where id = p_pedido;
    return 'conflito';
  end if;

  update produtos set status = 'vendido', reservado_ate = null, atualizado_em = now()
  where id in (select produto_id from pedido_itens where pedido_id = p_pedido);
  update pedidos set status = 'pago', mp_payment_id = p_payment, mp_status = p_status, pago_em = now() where id = p_pedido;
  insert into vendas (origem, pedido_id, cliente, itens, subtotal, desconto, total, pagamento)
  select 'online', ped.id, ped.cliente_nome,
    (select jsonb_agg(jsonb_build_object('produto_id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'tipo', p.tipo, 'preco', i.preco, 'custo', p.custo))
       from pedido_itens i join produtos p on p.id = i.produto_id where i.pedido_id = ped.id),
    ped.subtotal, coalesce(ped.desconto, 0), ped.total,
    case ped.pagamento when 'pix' then 'Pix (Mercado Pago)' when 'cartao' then 'Cartão (Mercado Pago)' else 'Mercado Pago' end;
  return 'ok';
end $$;

-- Cancela um pedido não pago e devolve as peças para a vitrine.
create or replace function liberar_pedido(p_pedido uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  update pedidos set status = 'cancelado', mp_status = p_status
  where id = p_pedido and status = 'aguardando_pagamento';
  if found then
    update produtos set status = 'disponivel', reservado_ate = null, atualizado_em = now()
    where status = 'reservado' and id in (select produto_id from pedido_itens where pedido_id = p_pedido);
  end if;
end $$;

-- Ao excluir uma peça, os pedidos ainda não pagos que a contêm são cancelados
-- e as outras peças desses pedidos voltam para a vitrine.
create or replace function cancelar_pedidos_da_peca() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  ped uuid;
begin
  for ped in
    select i.pedido_id from pedido_itens i join pedidos p on p.id = i.pedido_id
    where i.produto_id = old.id and p.status = 'aguardando_pagamento'
  loop
    update pedidos set status = 'cancelado', mp_status = 'peca_excluida'
    where id = ped and status = 'aguardando_pagamento';
    -- A peça excluída não é tocada aqui: ela está sendo apagada.
    update produtos set status = 'disponivel', reservado_ate = null, atualizado_em = now()
    where status = 'reservado' and id <> old.id
      and id in (select produto_id from pedido_itens where pedido_id = ped);
  end loop;
  return old;
end $$;
drop trigger if exists produtos_antes_de_excluir on produtos;
create trigger produtos_antes_de_excluir before delete on produtos
  for each row execute function cancelar_pedidos_da_peca();

revoke execute on function reservar_produtos(uuid[], integer) from public, anon, authenticated;
revoke execute on function cancelar_pedidos_da_peca() from public, anon, authenticated;
revoke execute on function confirmar_pagamento(uuid, text, text) from public, anon, authenticated;
revoke execute on function liberar_pedido(uuid, text) from public, anon, authenticated;

-- ---------- Funções do painel (só a admin) ----------

-- Venda no balcão: confere, marca as peças como vendidas e registra a venda, tudo junto.
-- Peça reservada por um pagamento online em andamento não pode ser vendida.
create or replace function vender_balcao(p_ids uuid[], p_cliente text, p_desconto numeric, p_pagamento text, p_parcelas integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_ids uuid[];
  v_faltando integer;
  v_sub numeric;
  v_desc numeric;
  v_itens jsonb;
begin
  if not is_admin() then raise exception 'sem permissão' using errcode = '42501'; end if;
  select coalesce(array_agg(distinct i), '{}') into v_ids from unnest(p_ids) as i;
  if coalesce(array_length(v_ids, 1), 0) = 0 then raise exception 'venda sem peças'; end if;
  if p_pagamento not in ('Pix', 'Dinheiro', 'Débito', 'Crédito') then raise exception 'forma de pagamento inválida'; end if;

  perform 1 from produtos where id = any(v_ids) for update;
  select count(*) into v_faltando from unnest(v_ids) as i
  where not exists (
    select 1 from produtos p
    where p.id = i and (p.status = 'disponivel' or (p.status = 'reservado' and p.reservado_ate < now()))
  );
  if v_faltando > 0 then
    raise exception 'indisponivel' using hint = 'Uma ou mais peças já foram vendidas ou estão reservadas num pagamento online.';
  end if;

  select sum(preco), jsonb_agg(jsonb_build_object('produto_id', id, 'codigo', codigo, 'nome', nome, 'tipo', tipo, 'preco', preco, 'custo', custo))
    into v_sub, v_itens
  from produtos where id = any(v_ids);
  v_desc := least(greatest(coalesce(p_desconto, 0), 0), v_sub);

  update produtos set status = 'vendido', reservado_ate = null, atualizado_em = now() where id = any(v_ids);
  insert into vendas (origem, cliente, itens, subtotal, desconto, total, pagamento, parcelas)
  values ('balcao', left(coalesce(p_cliente, ''), 120), v_itens, v_sub, v_desc, v_sub - v_desc, p_pagamento,
          case when p_pagamento = 'Crédito' then least(greatest(coalesce(p_parcelas, 1), 1), 12) else 1 end)
  returning id into v_id;
  return v_id;
end $$;

-- Desfaz uma venda de balcão lançada por engano: as peças voltam para a loja.
create or replace function cancelar_venda_balcao(p_venda uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v vendas;
begin
  if not is_admin() then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into v from vendas where id = p_venda for update;
  if not found then raise exception 'venda não encontrada'; end if;
  if v.origem <> 'balcao' then raise exception 'vendas online são canceladas pelo Mercado Pago'; end if;
  update produtos set status = 'disponivel', atualizado_em = now()
  where status = 'vendido' and id in (select (x->>'produto_id')::uuid from jsonb_array_elements(v.itens) as x where x->>'produto_id' is not null);
  delete from vendas where id = p_venda;
end $$;

revoke execute on function vender_balcao(uuid[], text, numeric, text, integer) from public, anon;
revoke execute on function cancelar_venda_balcao(uuid) from public, anon;
grant execute on function vender_balcao(uuid[], text, numeric, text, integer) to authenticated;
grant execute on function cancelar_venda_balcao(uuid) to authenticated;

-- ---------- Permissões das tabelas ----------
-- Projetos novos do Supabase não liberam as tabelas sozinhos. Quem decide o que cada um vê são as regras (RLS) acima;
-- aqui só se libera o acesso básico: usuário logado passa pelas regras de admin, e o servidor (service_role) acessa tudo.
grant usage on schema public to anon, authenticated, service_role;
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;
grant select on admins to authenticated;
grant select, insert, update, delete on produtos, pedidos, pedido_itens, vendas, visitas, dias_bloqueados to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on function is_admin() to anon, authenticated, service_role;
grant execute on function reservar_produtos(uuid[], integer) to service_role;
grant execute on function confirmar_pagamento(uuid, text, text) to service_role;
grant execute on function liberar_pedido(uuid, text) to service_role;

-- ---------- Fotos ----------
-- Bucket público para as fotos das peças; só a admin envia ou apaga.
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', true) on conflict (id) do nothing;
create policy "admin lista fotos" on storage.objects for select using (bucket_id = 'fotos' and is_admin());
create policy "admin envia fotos" on storage.objects for insert with check (bucket_id = 'fotos' and is_admin());
create policy "admin altera fotos" on storage.objects for update using (bucket_id = 'fotos' and is_admin());
create policy "admin apaga fotos" on storage.objects for delete using (bucket_id = 'fotos' and is_admin());

-- Depois de criar o usuário da Lau em Authentication → Users, rode (trocando o e-mail):
--   insert into admins (user_id) select id from auth.users where email = 'email-da-lau@exemplo.com';

-- ---------- Agenda de visitas (retirada ou para ver as peças) ----------
-- Horários de atendimento ficam em api/_agenda.js. Um horário só pode ter uma visita marcada.
create table if not exists visitas (
  id uuid primary key default gen_random_uuid(),
  inicio timestamptz not null,
  nome text not null,
  whatsapp text not null,
  pedido_id uuid references pedidos (id) on delete set null,
  email text,
  lembrete_enviado_em timestamptz,
  status text not null default 'marcada' check (status in ('marcada', 'cancelada')),
  criado_em timestamptz not null default now()
);
create unique index if not exists visitas_horario_unico on visitas (inicio) where status = 'marcada';
alter table visitas enable row level security;
create policy "admin gerencia visitas" on visitas for all using (is_admin()) with check (is_admin());

create table if not exists dias_bloqueados (
  dia date primary key,
  criado_em timestamptz not null default now()
);
alter table dias_bloqueados enable row level security;
create policy "admin gerencia dias bloqueados" on dias_bloqueados for all using (is_admin()) with check (is_admin());

-- Marca a visita (chamada só pelo servidor). Devolve 'ok', 'ocupado', 'ja_tem' ou 'bloqueado'.
create or replace function marcar_visita(p_inicio timestamptz, p_nome text, p_whatsapp text, p_email text, p_pedido uuid)
returns text language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from dias_bloqueados where dia = (p_inicio at time zone 'America/Sao_Paulo')::date) then
    return 'bloqueado';
  end if;
  if exists (select 1 from visitas where whatsapp = p_whatsapp and status = 'marcada' and inicio > now()) then
    return 'ja_tem';
  end if;
  begin
    insert into visitas (inicio, nome, whatsapp, email, pedido_id)
    values (p_inicio, p_nome, p_whatsapp, p_email, (select id from pedidos where id = p_pedido));
  exception when unique_violation then
    return 'ocupado';
  end;
  return 'ok';
end $$;
revoke execute on function marcar_visita(timestamptz, text, text, text, uuid) from public, anon, authenticated;
grant execute on function marcar_visita(timestamptz, text, text, text, uuid) to service_role;

-- ---------- Avisos no celular do painel (Web Push) ----------
-- Cada aparelho em que a Lau tocou em "Ativar notificações". O servidor (api/_push.js) manda os avisos para todos.
create table if not exists push_inscricoes (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  aparelho text,
  criado_em timestamptz not null default now()
);
alter table push_inscricoes enable row level security;
create policy "admin gerencia notificações" on push_inscricoes for all using (is_admin()) with check (is_admin());
revoke all on push_inscricoes from anon;
revoke truncate, references, trigger on push_inscricoes from authenticated;
grant select, insert, update, delete on push_inscricoes to authenticated;
grant all on push_inscricoes to service_role;

-- ---------- Avaliações das clientes ----------
-- status_em: quando o status do pedido mudou pela última vez (o convite para avaliar sai 1 dia depois de "entregue"
-- ou 10 dias depois de "enviado"). avaliacao_convite_em: o convite já foi enviado (um por pedido).
alter table pedidos add column if not exists status_em timestamptz;
alter table pedidos add column if not exists avaliacao_convite_em timestamptz;

create or replace function marcar_status_em() returns trigger language plpgsql set search_path = public as $$
begin
  if new.status is distinct from old.status then new.status_em := now(); end if;
  return new;
end $$;
drop trigger if exists pedidos_status_em on pedidos;
create trigger pedidos_status_em before update on pedidos for each row execute function marcar_status_em();

-- Só aparecem no site depois que a Lau aprova (aprovada = true). Gravadas pelo servidor (api/avaliacao.js).
create table if not exists avaliacoes (
  id uuid primary key default gen_random_uuid(),
  pedido_id uuid unique references pedidos (id) on delete set null,
  nome text not null,
  nota int not null check (nota between 1 and 5),
  comentario text not null default '',
  aprovada boolean not null default false,
  criado_em timestamptz not null default now()
);
alter table avaliacoes enable row level security;
create policy "admin gerencia avaliações" on avaliacoes for all using (is_admin()) with check (is_admin());
revoke all on avaliacoes from anon;
revoke truncate, references, trigger on avaliacoes from authenticated;
grant select, insert, update, delete on avaliacoes to authenticated;
grant all on avaliacoes to service_role;

-- ---------- Cupons e desconto no Pix ----------
-- desconto = cupom + Pix, só sobre as peças (o frete não tem desconto). total = subtotal - desconto + frete.
alter table pedidos add column if not exists desconto numeric(10, 2) not null default 0;
alter table pedidos add column if not exists cupom text;
alter table pedidos add column if not exists pagamento text check (pagamento in ('pix', 'cartao'));

-- Cupons criados pela Lau no painel. tipo 'pct' = porcentagem, 'valor' = reais. Conferidos sempre no servidor (api/cupom.js e api/checkout.js).
create table if not exists cupons (
  codigo text primary key check (codigo = upper(codigo) and codigo ~ '^[A-Z0-9]{3,20}$'),
  tipo text not null check (tipo in ('pct', 'valor')),
  valor numeric(10, 2) not null check (valor > 0 and (tipo = 'valor' or valor <= 90)),
  minimo numeric(10, 2) not null default 0,
  valido_ate date,
  limite_usos int check (limite_usos is null or limite_usos > 0),
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);
alter table cupons enable row level security;
create policy "admin gerencia cupons" on cupons for all using (is_admin()) with check (is_admin());
revoke all on cupons from anon;
revoke truncate, references, trigger on cupons from authenticated;
grant select, insert, update, delete on cupons to authenticated;
grant all on cupons to service_role;

-- Ajustes da loja que o site lê (hoje: pix_desconto, em %). A loja lê sem login; só a Lau altera.
create table if not exists ajustes_loja (
  chave text primary key,
  valor jsonb not null,
  atualizado_em timestamptz not null default now()
);
alter table ajustes_loja enable row level security;
create policy "todos leem ajustes da loja" on ajustes_loja for select using (true);
create policy "admin altera ajustes da loja" on ajustes_loja for all using (is_admin()) with check (is_admin());
revoke all on ajustes_loja from anon;
grant select on ajustes_loja to anon;
revoke truncate, references, trigger on ajustes_loja from authenticated;
grant select, insert, update, delete on ajustes_loja to authenticated;
grant all on ajustes_loja to service_role;
insert into ajustes_loja (chave, valor) values ('pix_desconto', '5') on conflict (chave) do nothing;
-- Marca da tarefa diária dos e-mails (api/lembretes.js): atualizado_em = quando rodou pela última vez.
insert into ajustes_loja (chave, valor) values ('lembretes', '{}') on conflict (chave) do nothing;

-- ---------- Peça na visita, peças vendidas na vitrine, "me avise" e sacolas esquecidas (29/11/2026) ----------
-- Peça que a cliente quer ver de perto (botão "Quero ver de perto" na ficha da peça).
alter table visitas add column if not exists peca text;
drop function if exists marcar_visita(timestamptz, text, text, text, uuid);
create or replace function marcar_visita(p_inicio timestamptz, p_nome text, p_whatsapp text, p_email text, p_pedido uuid, p_peca text default null)
returns text language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from dias_bloqueados where dia = (p_inicio at time zone 'America/Sao_Paulo')::date) then
    return 'bloqueado';
  end if;
  if exists (select 1 from visitas where whatsapp = p_whatsapp and status = 'marcada' and inicio > now()) then
    return 'ja_tem';
  end if;
  begin
    insert into visitas (inicio, nome, whatsapp, email, pedido_id, peca)
    values (p_inicio, p_nome, p_whatsapp, p_email, (select id from pedidos where id = p_pedido), nullif(p_peca, ''));
  exception when unique_violation then
    return 'ocupado';
  end;
  return 'ok';
end $$;
revoke execute on function marcar_visita(timestamptz, text, text, text, uuid, text) from public, anon, authenticated;
grant execute on function marcar_visita(timestamptz, text, text, text, uuid, text) to service_role;

-- Vitrine: as peças vendidas nos últimos 60 dias continuam aparecendo, com o selo "Vendida" (coluna nova no fim).
create or replace view vitrine as
  select id, codigo, nome, tipo, material, descricao, preco, fotos, criado_em, (status = 'vendido') as vendida
  from produtos
  where status = 'disponivel' or (status = 'reservado' and reservado_ate < now())
     or (status = 'vendido' and atualizado_em > now() - interval '60 days');
revoke all on vitrine from anon, authenticated;
grant select on vitrine to anon, authenticated;

-- "Me avise de peças parecidas": gravado pelo servidor (api/interesse.js). A tarefa diária (api/lembretes.js)
-- manda um e-mail só, quando entra uma peça nova do mesmo tipo, e marca avisado_em.
create table if not exists avisos_peca (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  tipo text not null,
  peca text,
  criado_em timestamptz not null default now(),
  avisado_em timestamptz
);
alter table avisos_peca enable row level security;
drop policy if exists "admin gerencia avisos de peça" on avisos_peca;
create policy "admin gerencia avisos de peça" on avisos_peca for all using (is_admin()) with check (is_admin());
revoke all on avisos_peca from anon;
revoke truncate, references, trigger on avisos_peca from authenticated;
grant select, insert, update, delete on avisos_peca to authenticated;
grant all on avisos_peca to service_role;

-- Sacola esquecida: guardada quando a cliente digita o e-mail na finalização (api/interesse.js).
-- A tarefa diária manda um lembrete só (lembrete_em) se ela não pagou e as peças ainda estão à venda.
create table if not exists sacolas (
  email text primary key,
  nome text,
  itens uuid[] not null,
  atualizado_em timestamptz not null default now(),
  lembrete_em timestamptz
);
alter table sacolas enable row level security;
drop policy if exists "admin gerencia sacolas" on sacolas;
create policy "admin gerencia sacolas" on sacolas for all using (is_admin()) with check (is_admin());
revoke all on sacolas from anon;
revoke truncate, references, trigger on sacolas from authenticated;
grant select, delete on sacolas to authenticated;
grant all on sacolas to service_role;

-- ---------- Promoções (29/11/2026) ----------
-- promo_pct: desconto da peça em promoção (null = sem promoção). O preço cobrado é preco com o desconto,
-- arredondado nos centavos (api/_descontos.js → precoFinal). Cupom e Pix entram depois, sobre esse preço.
alter table produtos add column if not exists promo_pct smallint check (promo_pct is null or promo_pct between 1 and 90);

-- Vitrine: promo_pct e preco_promo no fim (preco continua sendo o preço cheio, para a loja riscar).
create or replace view vitrine as
  select id, codigo, nome, tipo, material, descricao, preco, fotos, criado_em, (status = 'vendido') as vendida,
         promo_pct, round(preco * (100 - coalesce(promo_pct, 0)) / 100, 2) as preco_promo
  from produtos
  where status = 'disponivel' or (status = 'reservado' and reservado_ate < now())
     or (status = 'vendido' and atualizado_em > now() - interval '60 days');
revoke all on vitrine from anon, authenticated;
grant select on vitrine to anon, authenticated;

-- Botão "Sortear promoção" do painel: tira a promoção atual e sorteia p_fracao das peças disponíveis
-- (pelo menos 1), cada uma com um desconto inteiro entre p_min e p_max %. Devolve quantas entraram.
create or replace function sortear_promocao(p_fracao numeric default 0.2, p_min int default 5, p_max int default 10)
returns integer language plpgsql security invoker set search_path = public as $$
declare v_total int; v_n int;
begin
  if not is_admin() then raise exception 'sem permissão'; end if;
  if p_fracao <= 0 or p_fracao > 1 or p_min < 1 or p_max > 90 or p_min > p_max then raise exception 'parâmetros inválidos'; end if;
  update produtos set promo_pct = null where promo_pct is not null;
  select count(*) into v_total from produtos where status = 'disponivel';
  v_n := case when v_total = 0 then 0 else greatest(1, round(v_total * p_fracao)::int) end;
  update produtos set promo_pct = p_min + floor(random() * (p_max - p_min + 1))::int
  where id in (select id from produtos where status = 'disponivel' order by random() limit v_n);
  return v_n;
end $$;
revoke execute on function sortear_promocao(numeric, int, int) from public, anon;
grant execute on function sortear_promocao(numeric, int, int) to authenticated;

notify pgrst, 'reload schema';

-- ---------- Área da cliente (/conta) ----------
-- A cliente entra com um código enviado por e-mail (Supabase Auth) e vê os pedidos e as visitas feitos com aquele e-mail.
-- Não há regra nova nas tabelas: só estas duas funções, que devolvem as colunas seguras (as mesmas de api/pedido.js).
-- Só valem para e-mail confirmado (quem entrou pelo código), para ninguém criar conta com o e-mail de outra pessoa.
create or replace function email_da_cliente() returns text
language sql stable security definer set search_path = public as $$
  select lower(u.email) from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null;
$$;
revoke execute on function email_da_cliente() from public, anon;
grant execute on function email_da_cliente() to authenticated;

create or replace function meus_pedidos() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'criado_em' desc), '[]'::jsonb) from (
    select jsonb_build_object(
      'id', p.id, 'numero', p.numero, 'status', p.status, 'criado_em', p.criado_em,
      'subtotal', p.subtotal, 'frete', p.frete, 'desconto', p.desconto, 'total', p.total, 'cupom', p.cupom, 'pagamento', p.pagamento,
      'entrega', p.entrega->>'nome', 'retirada', (p.entrega->>'servico') = 'retirada', 'rastreio', p.rastreio,
      'itens', coalesce((select jsonb_agg(jsonb_build_object('codigo', i.codigo, 'nome', i.nome, 'preco', i.preco,
                          'foto', (select pr.fotos[1] from produtos pr where pr.id = i.produto_id)))
                        from pedido_itens i where i.pedido_id = p.id), '[]'::jsonb)
    ) as x
    from pedidos p
    where lower(trim(p.cliente_email)) = email_da_cliente()
      and not (p.status = 'cancelado' and p.pago_em is null)  -- Pix que expirou sem pagar não aparece
    order by p.criado_em desc
    limit 100
  ) t;
$$;
revoke execute on function meus_pedidos() from public, anon;
grant execute on function meus_pedidos() to authenticated;

create or replace function minhas_visitas() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(x order by x->>'inicio' desc), '[]'::jsonb) from (
    select jsonb_build_object('inicio', v.inicio, 'status', v.status, 'peca', v.peca,
                              'pedido', (select p.numero from pedidos p where p.id = v.pedido_id)) as x
    from visitas v
    where lower(trim(v.email)) = email_da_cliente()
       or v.pedido_id in (select p.id from pedidos p where lower(trim(p.cliente_email)) = email_da_cliente())
    order by v.inicio desc
    limit 50
  ) t;
$$;
revoke execute on function minhas_visitas() from public, anon;
grant execute on function minhas_visitas() to authenticated;

notify pgrst, 'reload schema';

-- ---------- Avisos de segurança do Supabase (30/11/2026) ----------
-- A view "vitrine" e as funções security definer saem da API pública e vão para o schema "privado",
-- que a API não expõe. Em public ficam só atalhos comuns (security invoker) que chamam as de lá,
-- então a loja, o painel e a área da cliente continuam chamando os mesmos nomes.
create schema if not exists privado;
revoke all on schema privado from public;
grant usage on schema privado to anon, authenticated, service_role;

alter view public.vitrine set schema privado;
create view public.vitrine with (security_invoker = true) as select * from privado.vitrine;
revoke all on public.vitrine from anon, authenticated;
grant select on public.vitrine to anon, authenticated, service_role;
grant select on privado.vitrine to anon, authenticated, service_role;

alter function public.is_admin() set schema privado;
create function public.is_admin() returns boolean language sql stable set search_path = '' as $$ select privado.is_admin() $$;
grant execute on function public.is_admin() to anon, authenticated, service_role;

alter function public.email_da_cliente() set schema privado;
create function public.email_da_cliente() returns text language sql stable set search_path = '' as $$ select privado.email_da_cliente() $$;
revoke execute on function public.email_da_cliente() from public, anon;
grant execute on function public.email_da_cliente() to authenticated;

alter function public.meus_pedidos() set schema privado;
create function public.meus_pedidos() returns jsonb language sql stable set search_path = '' as $$ select privado.meus_pedidos() $$;
revoke execute on function public.meus_pedidos() from public, anon;
grant execute on function public.meus_pedidos() to authenticated;

alter function public.minhas_visitas() set schema privado;
create function public.minhas_visitas() returns jsonb language sql stable set search_path = '' as $$ select privado.minhas_visitas() $$;
revoke execute on function public.minhas_visitas() from public, anon;
grant execute on function public.minhas_visitas() to authenticated;

alter function public.vender_balcao(uuid[], text, numeric, text, integer) set schema privado;
create function public.vender_balcao(p_ids uuid[], p_cliente text, p_desconto numeric, p_pagamento text, p_parcelas integer) returns uuid
language sql set search_path = '' as $$ select privado.vender_balcao(p_ids, p_cliente, p_desconto, p_pagamento, p_parcelas) $$;
revoke execute on function public.vender_balcao(uuid[], text, numeric, text, integer) from public, anon;
grant execute on function public.vender_balcao(uuid[], text, numeric, text, integer) to authenticated;

alter function public.cancelar_venda_balcao(uuid) set schema privado;
create function public.cancelar_venda_balcao(p_venda uuid) returns void
language sql set search_path = '' as $$ select privado.cancelar_venda_balcao(p_venda) $$;
revoke execute on function public.cancelar_venda_balcao(uuid) from public, anon;
grant execute on function public.cancelar_venda_balcao(uuid) to authenticated;

-- Índices das chaves estrangeiras
create index if not exists pedido_itens_produto_id_idx on pedido_itens (produto_id);
create index if not exists vendas_pedido_id_idx on vendas (pedido_id);
create index if not exists visitas_pedido_id_idx on visitas (pedido_id);

-- ajustes_loja: uma regra só de leitura (todos) e o admin só para gravar
drop policy if exists "admin altera ajustes da loja" on ajustes_loja;
create policy "admin cria ajustes da loja" on ajustes_loja for insert with check (is_admin());
create policy "admin altera ajustes da loja" on ajustes_loja for update using (is_admin()) with check (is_admin());
create policy "admin apaga ajustes da loja" on ajustes_loja for delete using (is_admin());

notify pgrst, 'reload schema';

-- ---------- Quantidade em estoque (03/12/2026) ----------
-- quantidade: unidades iguais que a Lau tem da peça. Cada venda (site ou balcão) tira uma.
-- status continua dizendo se a peça está à venda: 'vendido' exatamente quando quantidade = 0.
-- A loja vende uma unidade de cada peça por pedido; no balcão dá para vender várias (p_ids repete o id).
-- Enquanto uma cliente paga no site, a peça inteira fica reservada (como antes), mesmo que sobrem unidades.
alter table produtos add column if not exists quantidade integer not null default 1 check (quantidade >= 0);
update produtos set quantidade = 0 where status = 'vendido' and quantidade <> 0;  -- não mexe em atualizado_em

-- Mantém status e quantidade combinados: o painel só altera a quantidade (ex.: chegaram mais unidades).
create or replace function privado.ajustar_status_produto() returns trigger
language plpgsql set search_path = public as $$
begin
  if tg_op = 'INSERT' and new.status = 'vendido' then
    new.quantidade := 0;               -- importação de backup: peça já vendida
  elsif new.quantidade = 0 then
    new.status := 'vendido'; new.reservado_ate := null;
  elsif new.status = 'vendido' then
    new.status := 'disponivel'; new.reservado_ate := null;  -- reposição de peça esgotada
  end if;
  return new;
end $$;
revoke execute on function privado.ajustar_status_produto() from public, anon, authenticated;
drop trigger if exists produtos_ajustar_status on produtos;
create trigger produtos_ajustar_status before insert or update on produtos
  for each row execute function privado.ajustar_status_produto();

-- Pagamento confirmado: tira uma unidade de cada peça do pedido.
create or replace function confirmar_pagamento(p_pedido uuid, p_payment text, p_status text)
returns text language plpgsql security definer set search_path = public as $$
declare
  ped pedidos;
  conflito integer;
begin
  select * into ped from pedidos where id = p_pedido for update;
  if not found then return 'nao_encontrado'; end if;
  if ped.status in ('pago', 'enviado', 'entregue', 'problema') then return 'ja_pago'; end if;

  if ped.status = 'cancelado' or exists (select 1 from pedido_itens where pedido_id = p_pedido and produto_id is null) then
    update pedidos set status = 'problema', mp_payment_id = p_payment, mp_status = p_status, pago_em = now(),
      observacao = 'Pago, mas o pedido tinha sido cancelado ou uma peça foi excluída. Devolver o valor pelo Mercado Pago ou combinar troca.'
    where id = p_pedido;
    return 'conflito';
  end if;

  perform 1 from produtos where id in (select produto_id from pedido_itens where pedido_id = p_pedido) for update;
  select count(*) into conflito from produtos p
  join pedido_itens i on i.produto_id = p.id and i.pedido_id = p_pedido
  where p.status = 'vendido' or p.quantidade < 1;

  if conflito > 0 then
    update pedidos set status = 'problema', mp_payment_id = p_payment, mp_status = p_status, pago_em = now(),
      observacao = 'Pago, mas uma ou mais peças já tinham sido vendidas. Devolver o valor pelo Mercado Pago ou combinar troca.'
    where id = p_pedido;
    return 'conflito';
  end if;

  update produtos set quantidade = quantidade - 1,
    status = case when quantidade <= 1 then 'vendido' else 'disponivel' end, reservado_ate = null, atualizado_em = now()
  where id in (select produto_id from pedido_itens where pedido_id = p_pedido);
  update pedidos set status = 'pago', mp_payment_id = p_payment, mp_status = p_status, pago_em = now() where id = p_pedido;
  insert into vendas (origem, pedido_id, cliente, itens, subtotal, desconto, total, pagamento)
  select 'online', ped.id, ped.cliente_nome,
    (select jsonb_agg(jsonb_build_object('produto_id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'tipo', p.tipo, 'preco', i.preco, 'custo', p.custo))
       from pedido_itens i join produtos p on p.id = i.produto_id where i.pedido_id = ped.id),
    ped.subtotal, coalesce(ped.desconto, 0), ped.total,
    case ped.pagamento when 'pix' then 'Pix (Mercado Pago)' when 'cartao' then 'Cartão (Mercado Pago)' else 'Mercado Pago' end;
  return 'ok';
end $$;
revoke execute on function confirmar_pagamento(uuid, text, text) from public, anon, authenticated;
grant execute on function confirmar_pagamento(uuid, text, text) to service_role;

-- Venda no balcão: p_ids pode repetir a mesma peça, uma vez por unidade vendida.
create or replace function privado.vender_balcao(p_ids uuid[], p_cliente text, p_desconto numeric, p_pagamento text, p_parcelas integer)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_faltando integer;
  v_sub numeric;
  v_desc numeric;
  v_itens jsonb;
begin
  if not is_admin() then raise exception 'sem permissão' using errcode = '42501'; end if;
  if coalesce(array_length(p_ids, 1), 0) = 0 then raise exception 'venda sem peças'; end if;
  if array_length(p_ids, 1) > 200 then raise exception 'peças demais numa venda'; end if;
  if p_pagamento not in ('Pix', 'Dinheiro', 'Débito', 'Crédito') then raise exception 'forma de pagamento inválida'; end if;

  perform 1 from produtos where id = any(p_ids) for update;
  select count(*) into v_faltando
  from (select i as id, count(*) as n from unnest(p_ids) as i group by i) c
  where not exists (
    select 1 from produtos p
    where p.id = c.id and p.quantidade >= c.n
      and (p.status = 'disponivel' or (p.status = 'reservado' and p.reservado_ate < now()))
  );
  if v_faltando > 0 then
    raise exception 'indisponivel' using hint = 'Uma ou mais peças já foram vendidas, não têm tantas unidades ou estão reservadas num pagamento online.';
  end if;

  select sum(p.preco), jsonb_agg(jsonb_build_object('produto_id', p.id, 'codigo', p.codigo, 'nome', p.nome, 'tipo', p.tipo, 'preco', p.preco, 'custo', p.custo))
    into v_sub, v_itens
  from unnest(p_ids) as i join produtos p on p.id = i;
  v_desc := least(greatest(coalesce(p_desconto, 0), 0), v_sub);

  update produtos p set quantidade = p.quantidade - c.n,
    status = case when p.quantidade - c.n = 0 then 'vendido' else 'disponivel' end, reservado_ate = null, atualizado_em = now()
  from (select i as id, count(*) as n from unnest(p_ids) as i group by i) c
  where p.id = c.id;
  insert into vendas (origem, cliente, itens, subtotal, desconto, total, pagamento, parcelas)
  values ('balcao', left(coalesce(p_cliente, ''), 120), v_itens, v_sub, v_desc, v_sub - v_desc, p_pagamento,
          case when p_pagamento = 'Crédito' then least(greatest(coalesce(p_parcelas, 1), 1), 12) else 1 end)
  returning id into v_id;
  return v_id;
end $$;
revoke execute on function privado.vender_balcao(uuid[], text, numeric, text, integer) from public, anon;
grant execute on function privado.vender_balcao(uuid[], text, numeric, text, integer) to authenticated;

-- Desfaz uma venda de balcão: devolve uma unidade por item (o gatilho põe a peça esgotada de volta à venda).
create or replace function privado.cancelar_venda_balcao(p_venda uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v vendas;
begin
  if not is_admin() then raise exception 'sem permissão' using errcode = '42501'; end if;
  select * into v from vendas where id = p_venda for update;
  if not found then raise exception 'venda não encontrada'; end if;
  if v.origem <> 'balcao' then raise exception 'vendas online são canceladas pelo Mercado Pago'; end if;
  update produtos p set quantidade = p.quantidade + c.n, atualizado_em = now()
  from (select (x->>'produto_id')::uuid as id, count(*) as n from jsonb_array_elements(v.itens) as x
        where x->>'produto_id' is not null group by 1) c
  where p.id = c.id;
  delete from vendas where id = p_venda;
end $$;
revoke execute on function privado.cancelar_venda_balcao(uuid) from public, anon;
grant execute on function privado.cancelar_venda_balcao(uuid) to authenticated;

-- Vitrine: quantidade no fim (a loja mostra "3 unidades disponíveis"). A view pública é refeita para pegar a coluna nova.
create or replace view privado.vitrine as
  select id, codigo, nome, tipo, material, descricao, preco, fotos, criado_em, (status = 'vendido') as vendida,
         promo_pct, round(preco * (100 - coalesce(promo_pct, 0)) / 100, 2) as preco_promo, quantidade
  from produtos
  where status = 'disponivel' or (status = 'reservado' and reservado_ate < now())
     or (status = 'vendido' and atualizado_em > now() - interval '60 days');
create or replace view public.vitrine with (security_invoker = true) as select * from privado.vitrine;
revoke all on public.vitrine from anon, authenticated;
grant select on public.vitrine to anon, authenticated, service_role;
grant select on privado.vitrine to anon, authenticated, service_role;

notify pgrst, 'reload schema';
