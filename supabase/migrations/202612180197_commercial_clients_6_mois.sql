-- ============================================================================
-- SECOTO 197 — Commission du commercial sur TOUTES les courses de ses clients
-- pros pendant 6 mois (décision de Nawfal, 18/12/2026).
--
-- Avant (192) : 10 % de la marge SECOTO seulement sur le devis converti.
-- Maintenant :
--   1. Un client pro est rattaché à UN SEUL commercial, pendant 6 mois
--      (réglage equipe.commercial_client_mois). Le premier rattachement gagne,
--      il ne peut pas être volé par un autre commercial.
--   2. Rattachement automatique quand le commercial convertit le devis d'un
--      client pro (commission 192 créée). L'admin peut aussi rattacher ou
--      détacher un client à la main (client trouvé par l'onglet « Trouver »).
--   3. Chaque course LIVRÉE de ce client, commandée pendant la période, crée une
--      commission « en attente » : pct % de la marge SECOTO (prix client −
--      rémunération transporteur), jamais du prix client. L'admin valide puis
--      marque payée, comme en 192.
--   4. Pas de commission : course d'un client non rattaché, client particulier,
--      commande hors période, mission propre d'un apporteur (son client à lui),
--      marge nulle, compte de test. Une seule commission par course (order_id unique).
--   5. Course annulée : la commission non payée passe « annulée ».
-- Aucun versement automatique, aucun appel Stripe. Rejouable.
-- ============================================================================

insert into public.app_settings(key, value)
values ('equipe', jsonb_build_object('commercial_client_mois', 6))
on conflict (key) do update
  set value = case when public.app_settings.value ? 'commercial_client_mois' then public.app_settings.value
                   else public.app_settings.value || jsonb_build_object('commercial_client_mois', 6) end;

create table if not exists public.commercial_clients (
  client_account_id uuid primary key references public.accounts(id) on delete cascade,
  commercial_id uuid not null references public.accounts(id) on delete cascade,
  debut timestamptz not null default now(),
  fin timestamptz not null,
  source text not null default 'devis' check (source in ('devis', 'admin')),
  created_at timestamptz not null default now(),
  check (fin > debut)
);
create index if not exists commercial_clients_commercial_idx on public.commercial_clients (commercial_id);
alter table public.commercial_clients enable row level security;
revoke all on public.commercial_clients from anon, authenticated;

-- D'où vient la commission : le devis converti (192) ou une course du client rattaché (197).
alter table public.commercial_commissions add column if not exists origine text not null default 'devis';
do $$ begin
  alter table public.commercial_commissions add constraint commercial_commissions_origine_check
    check (origine in ('devis', 'client'));
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------------
-- Règles (une seule source de vérité)
-- ---------------------------------------------------------------------------
create or replace function secoto_private.commercial_client_rattachable(p_client uuid)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.accounts a
                  where a.id = p_client and a.role::text = 'client' and a.deleted_at is null
                    and coalesce(a.client_type::text, '') = 'pro'
                    and not secoto_private.compte_de_test(a.email));
$$;

-- Commission due au commercial pour cette course ? Renvoie le commercial ou null.
create or replace function secoto_private.commercial_de_la_course(p_order_id uuid)
returns uuid language sql stable security definer set search_path to '' as $$
  select c.commercial_id
    from public.transport_orders o
    join public.commercial_clients c on c.client_account_id = o.account_id
    join public.accounts com on com.id = c.commercial_id
   where o.id = p_order_id
     and o.status = 'delivered'
     and not coalesce(o.broker_propre, false)
     and o.created_at >= c.debut and o.created_at < c.fin
     and com.role::text = 'commercial' and com.deleted_at is null
     and coalesce(o.client_price_cents, 0) - coalesce(o.partner_pay_cents, 0) > 0
     and secoto_private.commercial_client_rattachable(o.account_id);
$$;
revoke all on function secoto_private.commercial_client_rattachable(uuid) from public, anon, authenticated;
revoke all on function secoto_private.commercial_de_la_course(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Rattachement automatique à la conversion d'un devis (commission 192).
-- ---------------------------------------------------------------------------
create or replace function secoto_private.trg_commercial_rattacher_client()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_client uuid; v_mois int := secoto_private.equipe_reglage('commercial_client_mois', 6)::int;
begin
  if new.origine <> 'devis' then return new; end if;
  select o.account_id into v_client from public.transport_orders o where o.id = new.order_id;
  if v_client is not null and secoto_private.commercial_client_rattachable(v_client) then
    insert into public.commercial_clients(client_account_id, commercial_id, debut, fin, source)
    values (v_client, new.commercial_id, now(), now() + make_interval(months => v_mois), 'devis')
    on conflict (client_account_id) do nothing;  -- déjà rattaché : on ne vole pas le client
  end if;
  return new;
end;
$$;
drop trigger if exists commercial_rattacher_client on public.commercial_commissions;
create trigger commercial_rattacher_client after insert on public.commercial_commissions
  for each row execute function secoto_private.trg_commercial_rattacher_client();

-- ---------------------------------------------------------------------------
-- 2. Course livrée → commission ; course annulée → commission non payée annulée.
-- ---------------------------------------------------------------------------
create or replace function secoto_private.trg_commercial_commission_course()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_com uuid; v_pct numeric := secoto_private.equipe_reglage('commission_commercial_pct', 10); v_marge int;
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' then
    v_com := secoto_private.commercial_de_la_course(new.id);
    if v_com is not null then
      v_marge := greatest(coalesce(new.client_price_cents, 0) - coalesce(new.partner_pay_cents, 0), 0);
      insert into public.commercial_commissions(commercial_id, order_id, quote_id, marge_cents, pct, montant_cents, origine)
      values (v_com, new.id, new.quote_id, v_marge, v_pct, floor(v_marge * v_pct / 100)::int, 'client')
      on conflict (order_id) do nothing;  -- une seule commission par course
    end if;
  elsif new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update public.commercial_commissions set statut = 'annulee'
     where order_id = new.id and statut in ('en_attente', 'validee');
  end if;
  return new;
end;
$$;
drop trigger if exists commercial_commission_course on public.transport_orders;
create trigger commercial_commission_course after update of status on public.transport_orders
  for each row execute function secoto_private.trg_commercial_commission_course();

-- ---------------------------------------------------------------------------
-- 3. Commercial : ses clients rattachés (jamais le CA ni la marge globale).
-- ---------------------------------------------------------------------------
create or replace function public.secoto_commercial_mes_clients()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('commercial');
begin
  return coalesce((select jsonb_agg(jsonb_build_object(
      'societe', coalesce(nullif(a.company_name, ''), a.full_name, 'Client'),
      'debut', c.debut, 'fin', c.fin, 'actif', c.fin > now(),
      'courses', (select count(*) from public.commercial_commissions k
                   where k.commercial_id = c.commercial_id and k.statut <> 'annulee'
                     and exists (select 1 from public.transport_orders o where o.id = k.order_id and o.account_id = c.client_account_id)))
      order by c.fin desc)
    from public.commercial_clients c join public.accounts a on a.id = c.client_account_id
   where c.commercial_id = v_uid), '[]'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. Admin : liste, rattacher (par e-mail du client), détacher.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_admin_commercial_clients()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'client_id', c.client_account_id, 'client', coalesce(nullif(a.company_name, ''), a.full_name, a.email), 'email', a.email,
      'commercial', (select coalesce(x.full_name, x.email) from public.accounts x where x.id = c.commercial_id),
      'debut', c.debut, 'fin', c.fin, 'actif', c.fin > now(), 'source', c.source) order by c.fin desc)
    from public.commercial_clients c join public.accounts a on a.id = c.client_account_id), '[]'::jsonb);
end;
$$;

create or replace function public.secoto_admin_commercial_client_rattacher(p_email text, p_commercial_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_client uuid; v_mois int := secoto_private.equipe_reglage('commercial_client_mois', 6)::int; v_actuel uuid;
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if not exists (select 1 from public.accounts where id = p_commercial_id and role::text = 'commercial' and deleted_at is null) then
    raise exception 'Commercial introuvable.';
  end if;
  select id into v_client from public.accounts where lower(email) = lower(trim(p_email)) and deleted_at is null;
  if v_client is null then raise exception 'Aucun compte client avec cet e-mail.'; end if;
  if not secoto_private.commercial_client_rattachable(v_client) then
    raise exception 'Ce compte n''est pas un client professionnel : seul un client pro peut être rattaché.';
  end if;
  select commercial_id into v_actuel from public.commercial_clients where client_account_id = v_client and fin > now();
  if v_actuel is not null and v_actuel <> p_commercial_id then
    raise exception 'Ce client est déjà rattaché à un autre commercial. Détachez-le d''abord.';
  end if;
  insert into public.commercial_clients(client_account_id, commercial_id, debut, fin, source)
  values (v_client, p_commercial_id, now(), now() + make_interval(months => v_mois), 'admin')
  on conflict (client_account_id) do update
    set commercial_id = excluded.commercial_id, debut = excluded.debut, fin = excluded.fin, source = 'admin'
    where public.commercial_clients.fin <= now() or public.commercial_clients.commercial_id = excluded.commercial_id;
  return jsonb_build_object('client_id', v_client);
end;
$$;

create or replace function public.secoto_admin_commercial_client_detacher(p_client_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  delete from public.commercial_clients where client_account_id = p_client_id;
  return jsonb_build_object('ok', true);
end;
$$;

revoke all on function public.secoto_commercial_mes_clients() from public, anon;
revoke all on function public.secoto_admin_commercial_clients() from public, anon;
revoke all on function public.secoto_admin_commercial_client_rattacher(text, uuid) from public, anon;
revoke all on function public.secoto_admin_commercial_client_detacher(uuid) from public, anon;
grant execute on function public.secoto_commercial_mes_clients() to authenticated;
grant execute on function public.secoto_admin_commercial_clients() to authenticated;
grant execute on function public.secoto_admin_commercial_client_rattacher(text, uuid) to authenticated;
grant execute on function public.secoto_admin_commercial_client_detacher(uuid) to authenticated;

-- Vérification après application (lecture seule) :
-- select key, value from public.app_settings where key = 'equipe';
-- select count(*) from public.commercial_clients;
