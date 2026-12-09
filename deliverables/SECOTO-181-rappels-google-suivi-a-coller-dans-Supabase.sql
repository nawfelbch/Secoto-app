-- ============================================================================
-- SECOTO 181 — Demandes de rappel : provenance, conversion Google Ads
-- « rappel_demande », suivi dans l'admin, effacement après 12 mois
-- (décisions de Nawfal, 09/12/2026, suite de la 180).
-- ----------------------------------------------------------------------------
-- 1. rappels_sans_devis garde maintenant la provenance (gclid, utm_*), le choix
--    cookies (consentement_pub, null = pas de réponse) et le canal (app / web).
--    secoto_demande_rappel_sans_devis reçoit l'attribution du navigateur (30 j),
--    nettoyée par secoto_private.attr_clean comme pour les devis (088). Ancienne
--    signature (180, 3 paramètres) toujours acceptée : les nouveaux paramètres
--    ont une valeur par défaut, l'app pas encore reconstruite ne casse pas.
--    Choix cookies fait APRÈS la demande : secoto_rappel_consentement, avec le
--    jeton renvoyé à la création (jamais sur la demande de quelqu'un d'autre).
-- 2. « Être rappelé » sous le prix (173) écrit aussi une ligne (quote_id rempli) :
--    une seule liste à suivre. Pour ces lignes, gclid et consentement viennent
--    du devis.
-- 3. Conversion Google Ads « rappel_demande » (valeur 0) dans le fichier 178,
--    seulement avec consentement_pub = true, une seule fois, comptes et numéros
--    de test exclus. Clés : rappel_demande:<id> et rappel_demande:devis:<id>.
-- 4. Admin : liste des rappels (secoto_admin_rappels), statut à cocher
--    (secoto_admin_rappel_statut), compteur « rappels_a_rappeler » dans
--    secoto_admin_a_traiter.
-- 5. Effacement des demandes de plus de 12 mois sans devis ni commande
--    (secoto_private.purger_rappels, appelée par le tick 151).
-- Aucun prix, aucun paiement modifié. Rejouable.
-- ============================================================================

-- 1. Colonnes ---------------------------------------------------------------------
alter table public.rappels_sans_devis
  add column if not exists gclid text,
  add column if not exists utm_source text,
  add column if not exists utm_medium text,
  add column if not exists utm_campaign text,
  add column if not exists utm_content text,
  add column if not exists consentement_pub boolean,
  add column if not exists canal text,
  add column if not exists jeton text,
  add column if not exists quote_id uuid references public.transport_quotes(id) on delete set null,
  add column if not exists statut text not null default 'a_rappeler',
  add column if not exists traite_at timestamptz,
  add column if not exists traite_par uuid;
do $c$
begin
  if not exists (select 1 from pg_constraint where conname = 'rappels_sans_devis_canal_check') then
    alter table public.rappels_sans_devis add constraint rappels_sans_devis_canal_check check (canal is null or canal in ('app', 'web'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'rappels_sans_devis_statut_check') then
    alter table public.rappels_sans_devis add constraint rappels_sans_devis_statut_check
      check (statut in ('a_rappeler', 'rappele', 'pas_de_reponse', 'devis_envoye'));
  end if;
end $c$;
create index if not exists rappels_sans_devis_statut_idx on public.rappels_sans_devis (statut, created_at);
create index if not exists rappels_sans_devis_quote_idx on public.rappels_sans_devis (quote_id);

-- Numéros fictifs utilisés pour les essais (06/07 00 00 …) : jamais envoyés à Google.
create or replace function secoto_private.numero_de_test(p_tel text)
returns boolean language sql immutable set search_path = ''
as $f$
  select coalesce(regexp_replace(coalesce(p_tel, ''), '[^0-9+]', '', 'g') ~ '^(\+33|0)[67]0000', false);
$f$;
revoke all on function secoto_private.numero_de_test(text) from public, anon, authenticated;

-- 2. Demande de rappel sans devis, avec provenance et choix cookies --------------
drop function if exists public.secoto_demande_rappel_sans_devis(text, text, text);
create or replace function public.secoto_demande_rappel_sans_devis(
  p_telephone text, p_moment text default 'maintenant', p_source text default 'direct',
  p_attribution jsonb default null, p_consentement boolean default null, p_canal text default null)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_tel text := secoto_private.tel_propre(p_telephone);
  v_moment text := case when p_moment in ('maintenant', 'soir', 'demain') then p_moment else 'maintenant' end;
  v_source text := case when p_source in ('ads', 'naturel', 'ia', 'moteurs', 'social', 'site', 'autre', 'direct')
                        then p_source else 'autre' end;
  v_attr jsonb := case when jsonb_typeof(p_attribution) = 'object' then p_attribution else '{}'::jsonb end;
  v_libelle text;
  v_id uuid;
  v_jeton text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
begin
  if v_tel is null then raise exception 'Indiquez votre numéro de téléphone pour être rappelé.'; end if;
  -- Même numéro dans les 10 dernières minutes : déjà noté, pas de 2e alerte.
  if exists (select 1 from public.rappels_sans_devis r where r.telephone = v_tel and r.created_at > now() - interval '10 minutes') then
    return jsonb_build_object('ok', true, 'deja', true);
  end if;
  if (select count(*) from public.rappels_sans_devis r where r.telephone = v_tel and r.created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.rappels_sans_devis r where r.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Trop de demandes : appelez-nous au 07 83 27 82 31.';
  end if;

  insert into public.rappels_sans_devis(telephone, moment, source, account_id, gclid, utm_source, utm_medium,
                                        utm_campaign, utm_content, consentement_pub, canal, jeton)
  values (v_tel, v_moment, v_source, auth.uid(),
          secoto_private.attr_clean(v_attr ->> 'gclid'), secoto_private.attr_clean(v_attr ->> 'utm_source'),
          secoto_private.attr_clean(v_attr ->> 'utm_medium'), secoto_private.attr_clean(v_attr ->> 'utm_campaign'),
          secoto_private.attr_clean(v_attr ->> 'utm_content'), p_consentement,
          case when p_canal in ('app', 'web') then p_canal end, v_jeton)
  returning id into v_id;

  v_libelle := case v_moment when 'soir' then 'ce soir' when 'demain' then 'demain matin' else 'dès que possible' end;
  perform secoto_private.notify_admins_event('new_request', '📞 Rappel demandé (' || v_libelle || ')',
    format('Avant le devis : le visiteur veut son prix par téléphone · %s · %s',
           case v_source when 'ads' then 'Google Ads' when 'naturel' then 'Google naturel' else v_source end, v_tel),
    'requests', 'rappel-sans-devis:' || v_tel || ':' || floor(extract(epoch from now()) / 600)::bigint, null);
  return jsonb_build_object('ok', true, 'moment', v_moment, 'id', v_id, 'jeton', v_jeton);
end;
$f$;
revoke all on function public.secoto_demande_rappel_sans_devis(text, text, text, jsonb, boolean, text) from public;
grant execute on function public.secoto_demande_rappel_sans_devis(text, text, text, jsonb, boolean, text) to anon, authenticated;

-- Choix cookies fait après la demande : seulement sur SA demande (jeton).
create or replace function public.secoto_rappel_consentement(p_id uuid, p_jeton text, p_consentement boolean)
returns boolean language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_n integer;
begin
  if p_id is null or p_consentement is null or nullif(p_jeton, '') is null then return false; end if;
  update public.rappels_sans_devis r set consentement_pub = p_consentement
   where r.id = p_id and r.jeton = p_jeton and r.quote_id is null;
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$f$;
revoke all on function public.secoto_rappel_consentement(uuid, text, boolean) from public;
grant execute on function public.secoto_rappel_consentement(uuid, text, boolean) to anon, authenticated;

-- 3. « Être rappelé » sous le prix (173) : même liste -------------------------------
do $p$
begin
  if position('rappels_sans_devis' in pg_get_functiondef('public.secoto_demande_rappel(uuid,text,text,text)'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_demande_rappel(uuid,text,text,text)'::regprocedure,
      $a$v_libelle := case v_moment when 'soir' then 'ce soir' when 'demain' then 'demain matin' else 'dès que possible' end;$a$,
      $n$insert into public.rappels_sans_devis(telephone, moment, source, account_id, quote_id, gclid, utm_source, utm_medium, utm_campaign, utm_content, consentement_pub, canal)
  values (v_tel, v_moment,
          case when nullif(q.gclid, '') is not null or q.utm_medium in ('cpc', 'ppc') then 'ads' when q.utm_source is not null then 'autre' else 'direct' end,
          coalesce(auth.uid(), q.account_id), q.id, q.gclid, q.utm_source, q.utm_medium, q.utm_campaign, q.utm_content, q.consentement_pub, q.canal);
  v_libelle := case v_moment when 'soir' then 'ce soir' when 'demain' then 'demain matin' else 'dès que possible' end;$n$);
  end if;
end $p$;

-- 4. Conversion Google Ads « rappel_demande » (178 + nouvelle branche) ------------
create or replace function secoto_private.conversions_google_candidates()
returns table (cle text, nom text, gclid text, event_time timestamptz, value_cents bigint,
               currency text, email_sha256 text, phone_sha256 text)
language sql stable security definer set search_path = ''
as $f$
  with brut as (
    -- Commande payée (088), valeur = commission SECOTO.
    select 'commande_payee:' || c.event_id as cle, 'commande_payee' as nom,
           nullif(c.gclid, '') as gclid, c.event_time, c.value_cents::bigint as value_cents,
           coalesce(c.currency, 'EUR') as currency,
           coalesce(a.email, q.contact_email) as email, coalesce(a.phone, q.contact_phone) as phone
      from public.ad_conversions c
      join public.transport_orders o on o.id = c.order_id
      left join public.accounts a on a.id = o.account_id
      left join public.transport_quotes q on q.id = o.quote_id
     where coalesce(c.consentement_pub, false) and not o.is_test and o.status <> 'cancelled'
    union all
    -- Réservation : commande créée, valeur = marge prévue.
    select 'reservation:' || o.id, 'reservation',
           nullif(coalesce(o.gclid, q.gclid), ''), o.created_at,
           greatest(coalesce(o.client_price_cents, 0) - coalesce(o.partner_pay_cents, 0), 0)::bigint, 'EUR',
           coalesce(a.email, q.contact_email), coalesce(a.phone, q.contact_phone)
      from public.transport_orders o
      left join public.accounts a on a.id = o.account_id
      left join public.transport_quotes q on q.id = o.quote_id
     where not o.is_test
       and coalesce(o.consentement_pub, q.consentement_pub, false)
    union all
    -- Prix affiché : devis chiffré, valeur 0.
    select 'prix_affiche:' || q.id, 'prix_affiche',
           nullif(q.gclid, ''), q.created_at, 0::bigint, 'EUR',
           coalesce(q.contact_email, a.email), coalesce(q.contact_phone, a.phone)
      from public.transport_quotes q
      left join public.accounts a on a.id = q.account_id
     where coalesce(q.consentement_pub, false)
       and q.client_price_cents is not null and q.client_price_cents > 0
       and coalesce(q.utm_medium, '') <> 'admin'
    union all
    -- Compte pro créé, valeur 0.
    select 'compte_pro_cree:' || a.id, 'compte_pro_cree',
           nullif(a.gclid, ''), a.created_at, 0::bigint, 'EUR', a.email, a.phone
      from public.accounts a
     where a.role = 'client' and a.client_type = 'pro' and coalesce(a.consentement_pub, false)
    union all
    -- 181 : rappel demandé, valeur 0. Sans devis : provenance et choix de la
    -- demande ; avec devis (173) : ceux du devis. E-mail seulement si un compte.
    select case when r.quote_id is null then 'rappel_demande:' || r.id else 'rappel_demande:devis:' || r.id end,
           'rappel_demande',
           nullif(case when r.quote_id is null then r.gclid else coalesce(q.gclid, r.gclid) end, ''),
           r.created_at, 0::bigint, 'EUR', a.email, r.telephone
      from public.rappels_sans_devis r
      left join public.transport_quotes q on q.id = r.quote_id
      left join public.accounts a on a.id = coalesce(r.account_id, q.account_id)
     where case when r.quote_id is null then coalesce(r.consentement_pub, false)
                else coalesce(q.consentement_pub, r.consentement_pub, false) end
       and not secoto_private.compte_de_test(a.email)
       and not secoto_private.numero_de_test(r.telephone)
  )
  select b.cle, b.nom, b.gclid, b.event_time, b.value_cents, b.currency,
         secoto_private.email_google_sha256(b.email), secoto_private.tel_google_sha256(b.phone)
    from brut b
   where b.event_time >= now() - interval '90 days'
     and (b.gclid is not null
          or secoto_private.email_google_sha256(b.email) is not null
          or secoto_private.tel_google_sha256(b.phone) is not null);
$f$;
revoke all on function secoto_private.conversions_google_candidates() from public, anon, authenticated;

-- 5. Suivi dans l'admin -------------------------------------------------------------
create or replace function public.secoto_admin_rappels(p_jours integer default 60)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
begin
  perform secoto_private.assert_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
        'id', r.id, 'created_at', r.created_at, 'moment', r.moment, 'telephone', r.telephone,
        'source', r.source, 'gclid', r.gclid is not null, 'utm_campaign', r.utm_campaign,
        'consentement_pub', r.consentement_pub, 'canal', r.canal,
        'statut', r.statut, 'traite_at', r.traite_at,
        'traite_par', (select a.full_name from public.accounts a where a.id = r.traite_par),
        'quote_id', coalesce(r.quote_id, d.id), 'devis_lie', r.quote_id is null and d.id is not null,
        'trajet', coalesce(q.pickup ->> 'city', d.pickup ->> 'city') || ' → ' || coalesce(q.delivery ->> 'city', d.delivery ->> 'city'),
        'prix_cents', coalesce(q.client_price_cents, d.client_price_cents))
      order by (r.statut = 'a_rappeler') desc,
               case when r.statut = 'a_rappeler' then (r.moment = 'maintenant') end desc nulls last,
               case when r.statut = 'a_rappeler' then r.created_at end asc,
               r.created_at desc)
      from public.rappels_sans_devis r
      left join public.transport_quotes q on q.id = r.quote_id
      -- Sans devis au départ : devis fait ensuite avec le même numéro (30 jours).
      left join lateral (
        select x.id, x.pickup, x.delivery, x.client_price_cents
          from public.transport_quotes x
         where r.quote_id is null
           and secoto_private.tel_propre(x.contact_phone) = r.telephone
           and x.created_at between r.created_at - interval '1 hour' and r.created_at + interval '30 days'
         order by x.created_at desc limit 1) d on true
     where r.created_at > now() - make_interval(days => greatest(coalesce(p_jours, 60), 1))
        or r.statut = 'a_rappeler'), '[]'::jsonb);
end;
$f$;
revoke all on function public.secoto_admin_rappels(integer) from public, anon;
grant execute on function public.secoto_admin_rappels(integer) to authenticated;

create or replace function public.secoto_admin_rappel_statut(p_id uuid, p_statut text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
begin
  perform secoto_private.assert_admin();
  if p_statut not in ('a_rappeler', 'rappele', 'pas_de_reponse', 'devis_envoye') then
    raise exception 'Statut inconnu.';
  end if;
  update public.rappels_sans_devis
     set statut = p_statut,
         traite_at = case when p_statut = 'a_rappeler' then null else now() end,
         traite_par = case when p_statut = 'a_rappeler' then null else auth.uid() end
   where id = p_id;
  if not found then raise exception 'Demande de rappel introuvable.'; end if;
  return jsonb_build_object('ok', true, 'statut', p_statut);
end;
$f$;
revoke all on function public.secoto_admin_rappel_statut(uuid, text) from public, anon;
grant execute on function public.secoto_admin_rappel_statut(uuid, text) to authenticated;

-- Compteur « À rappeler » dans Admin → À traiter.
do $p$
begin
  if position('rappels_a_rappeler' in pg_get_functiondef('public.secoto_admin_a_traiter()'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_admin_a_traiter()'::regprocedure,
      $a$'marges_dues', (select count(*) from public.commissions_dues c where c.statut = 'due'),$a$,
      $n$'marges_dues', (select count(*) from public.commissions_dues c where c.statut = 'due'),
    'rappels_a_rappeler', (select count(*) from public.rappels_sans_devis r where r.statut = 'a_rappeler'),$n$);
  end if;
end $p$;

-- 6. Effacement après 12 mois (sauf demande suivie d'un devis ou d'une commande) ---
create or replace function secoto_private.purger_rappels()
returns integer language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_n integer;
begin
  delete from public.rappels_sans_devis r
   where r.created_at < now() - interval '12 months'
     and r.quote_id is null
     and not exists (select 1 from public.transport_quotes x
                      where secoto_private.tel_propre(x.contact_phone) = r.telephone
                        and x.created_at between r.created_at - interval '1 hour' and r.created_at + interval '30 days');
  get diagnostics v_n = row_count;
  return v_n;
end;
$f$;
revoke all on function secoto_private.purger_rappels() from public, anon, authenticated;

do $p$
begin
  if position('purger_rappels' in pg_get_functiondef('public.secoto_automatisation_tick()'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_automatisation_tick()'::regprocedure,
      $a$perform secoto_private.parrainage_valider();$a$,
      $n$perform secoto_private.purger_rappels(); perform secoto_private.parrainage_valider();$n$);
  end if;
end $p$;

notify pgrst, 'reload schema';
