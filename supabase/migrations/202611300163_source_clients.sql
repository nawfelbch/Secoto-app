-- ============================================================================
-- SECOTO 163 — Savoir d'où viennent vraiment les clients
-- ----------------------------------------------------------------------------
-- Demande de Nawfal du 30/11/2026. Sur 30 jours : 194 € de Google Ads, 104 devis
-- Google sur 195, mais seulement 2 commandes « tracées Google » : le suivi
-- sous-estimait Google. Deux trous :
--   1. La source (utm / gclid) restait sur le DEVIS sans compte : à la création
--      du compte, rien ne la recopiait sur le COMPTE (21 clients récents sur 54
--      sans source). Les commandes suivantes (qui retombent sur la source du
--      compte, trg_order_attribution) n'étaient donc pas attribuées.
--      -> Dès qu'un devis porteur d'une source est rattaché à un compte qui
--         n'en a pas, le compte la reprend (premier contact). Rattrapage des
--         comptes existants à partir de leur plus ancien devis tracé.
--   2. Rien pour les clients venus sans trace (cookies refusés, retour direct,
--      appel). -> Question « Comment nous avez-vous connus ? » (un clic, une
--      fois) : accounts.connu_par.
-- Rapport : secoto_private.rapport_sources(jours) (à lancer dans le SQL Editor).
-- Aucune donnée client supprimée. Migration rejouable.
-- ============================================================================

-- 1. Réponse déclarée par le client.
alter table public.accounts add column if not exists connu_par text;
alter table public.accounts add column if not exists connu_par_at timestamptz;
alter table public.accounts drop constraint if exists accounts_connu_par_check;
alter table public.accounts add constraint accounts_connu_par_check check (connu_par is null or connu_par in
  ('google', 'chatgpt', 'leboncoin', 'reseaux_sociaux', 'bouche_a_oreille', 'professionnel', 'autre'));

-- Le client connecté enregistre sa réponse (il peut la corriger).
create or replace function public.secoto_connu_par(p_choix text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Connexion requise.'; end if;
  if p_choix not in ('google', 'chatgpt', 'leboncoin', 'reseaux_sociaux', 'bouche_a_oreille', 'professionnel', 'autre') then
    raise exception 'Choix inconnu.';
  end if;
  update public.accounts set connu_par = p_choix, connu_par_at = now() where id = v_uid;
end;
$$;
revoke all on function public.secoto_connu_par(text) from public, anon;
grant execute on function public.secoto_connu_par(text) to authenticated;

-- Faut-il poser la question ? (client, pas encore répondu)
create or replace function public.secoto_connu_par_a_demander()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select a.role::text = 'client' and a.connu_par is null
                     from public.accounts a where a.id = auth.uid()), false);
$$;
revoke all on function public.secoto_connu_par_a_demander() from public, anon;
grant execute on function public.secoto_connu_par_a_demander() to authenticated;

-- 2. Un devis tracé rattaché à un compte sans source : le compte la reprend.
create or replace function secoto_private.trg_quote_attribution_compte()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.account_id is not null
     and (new.utm_source is not null or new.utm_campaign is not null or new.gclid is not null or new.fbclid is not null) then
    update public.accounts a set
      utm_source = new.utm_source, utm_medium = new.utm_medium, utm_campaign = new.utm_campaign,
      utm_content = new.utm_content, gclid = new.gclid, fbclid = new.fbclid,
      attribution_at = coalesce(new.attribution_at, new.created_at)
     where a.id = new.account_id
       and a.utm_source is null and a.utm_campaign is null and a.gclid is null and a.fbclid is null;
  end if;
  return null;
exception when others then
  raise warning 'SECOTO 163 attribution compte ignorée : %', sqlerrm;
  return null;
end;
$$;
create or replace trigger trg_quote_attribution_compte
  after insert or update of account_id on public.transport_quotes
  for each row execute function secoto_private.trg_quote_attribution_compte();

-- Rattrapage : comptes sans source, à partir de leur plus ancien devis tracé.
update public.accounts a set
  utm_source = q.utm_source, utm_medium = q.utm_medium, utm_campaign = q.utm_campaign,
  utm_content = q.utm_content, gclid = q.gclid, fbclid = q.fbclid,
  attribution_at = coalesce(q.attribution_at, q.created_at)
from (
  select distinct on (account_id) account_id, utm_source, utm_medium, utm_campaign, utm_content, gclid, fbclid, attribution_at, created_at
    from public.transport_quotes
   where account_id is not null
     and (utm_source is not null or utm_campaign is not null or gclid is not null or fbclid is not null)
   order by account_id, created_at
) q
where a.id = q.account_id
  and a.utm_source is null and a.utm_campaign is null and a.gclid is null and a.fbclid is null;

-- Rattrapage des commandes sans source dont le compte en a une désormais.
update public.transport_orders o set
  utm_source = a.utm_source, utm_medium = a.utm_medium, utm_campaign = a.utm_campaign,
  utm_content = a.utm_content, gclid = a.gclid, fbclid = a.fbclid, attribution_at = a.attribution_at
from public.accounts a
where a.id = o.account_id
  and o.utm_source is null and o.utm_campaign is null and o.gclid is null and o.fbclid is null
  and (a.utm_source is not null or a.utm_campaign is not null or a.gclid is not null or a.fbclid is not null);

-- 3. Rapport : devis, commandes et marge par source (tracée, sinon déclarée).
create or replace function secoto_private.rapport_sources(p_jours integer default 30)
returns table(source text, devis bigint, commandes bigint, livrees bigint, chiffre_affaires numeric, marge numeric)
language sql stable security definer set search_path = '' as $$
  with d as (
    select coalesce(case when q.gclid is not null then 'google' end, q.utm_source,
                    (select 'déclaré : ' || a.connu_par from public.accounts a where a.id = q.account_id and a.connu_par is not null),
                    'inconnu') as source
      from public.transport_quotes q
     where q.created_at > now() - make_interval(days => p_jours) and q.supprime_le is null
  ), c as (
    select coalesce(case when o.gclid is not null then 'google' end, o.utm_source,
                    (select 'déclaré : ' || a.connu_par from public.accounts a where a.id = o.account_id and a.connu_par is not null),
                    'inconnu') as source,
           o.status, o.client_price_cents, o.partner_pay_cents
      from public.transport_orders o
     where o.created_at > now() - make_interval(days => p_jours) and not coalesce(o.is_test, false)
       and o.status <> 'cancelled'
  )
  select s.source,
         (select count(*) from d where d.source = s.source),
         (select count(*) from c where c.source = s.source),
         (select count(*) from c where c.source = s.source and c.status in ('delivered', 'completed')),
         (select round(coalesce(sum(c.client_price_cents), 0) / 100.0) from c where c.source = s.source),
         (select round(coalesce(sum(c.client_price_cents - c.partner_pay_cents), 0) / 100.0) from c where c.source = s.source)
    from (select source from d union select source from c) s
   order by 6 desc, 2 desc;
$$;
revoke all on function secoto_private.rapport_sources(integer) from public, anon, authenticated;

notify pgrst, 'reload schema';
