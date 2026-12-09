-- ============================================================================
-- SECOTO 178 — Google Ads : conversions intermédiaires + conversions améliorées
-- pour les prospects (demande de Nawfal et de l'agent Google Ads, 09/12/2026).
-- ----------------------------------------------------------------------------
-- Jusqu'ici, Google Ads ne recevait que « commande_payee », plusieurs jours après
-- le clic. Le fichier d'import (fonction conversions-google) contient maintenant :
--   • prix_affiche    : le visiteur a obtenu son prix (devis chiffré), valeur 0 ;
--   • reservation     : commande créée (carte enregistrée à 0 € ou demande sans
--                       carte), valeur = marge prévue de la commande ;
--   • compte_pro_cree : inscription d'un compte pro, valeur 0 ;
--   • commande_payee  : inchangée (valeur = commission SECOTO).
-- Conversions améliorées pour les prospects : e-mail (minuscules, sans espaces)
-- et téléphone (format international +33…) hachés en SHA-256. Une ligne sans
-- gclid part quand même si elle a un e-mail ou un téléphone haché.
-- RÈGLE : rien ne part sans le consentement publicitaire du client
-- (consentement_pub = true). Comptes et commandes de test exclus.
-- Une seule fois : chaque conversion (clé « nom:identifiant ») est notée au
-- premier export ; elle reste dans le fichier 48 h (si une importation Google
-- échoue, la suivante la reprend ; Google ignore les doublons exacts), puis
-- n'y figure plus jamais.
-- Aucun prix, aucun paiement modifié. Migration rejouable.
-- ============================================================================

create table if not exists secoto_private.google_conversions_export (
  cle text primary key,
  premier_export_at timestamptz not null default now()
);
revoke all on table secoto_private.google_conversions_export from public, anon, authenticated;

-- Téléphone au format international (E.164) : « 06 22 90 56 08 » → « +33622905608 ».
create or replace function secoto_private.tel_e164(p text)
returns text language sql immutable set search_path = ''
as $f$
  select case
    when v is null or v = '' then null
    when v ~ '^\+[1-9][0-9]{7,14}$' then v
    when v ~ '^00[1-9][0-9]{7,14}$' then '+' || substr(v, 3)
    when v ~ '^0[1-9][0-9]{8}$' then '+33' || substr(v, 2)
    when v ~ '^33[1-9][0-9]{8}$' then '+' || v
    else null end
  from (select regexp_replace(coalesce(p, ''), '[^0-9+]', '', 'g') as v) x;
$f$;

-- SHA-256 : secoto_private.sha256_hex existe déjà (088), réutilisée telle quelle.

create or replace function secoto_private.email_google_sha256(p text)
returns text language sql immutable set search_path = ''
as $f$
  select case when lower(btrim(coalesce(p, ''))) ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
              then secoto_private.sha256_hex(lower(btrim(p))) end;
$f$;

create or replace function secoto_private.tel_google_sha256(p text)
returns text language sql immutable set search_path = ''
as $f$
  select secoto_private.sha256_hex(secoto_private.tel_e164(p));
$f$;

revoke all on function secoto_private.tel_e164(text) from public, anon, authenticated;
revoke all on function secoto_private.email_google_sha256(text) from public, anon, authenticated;
revoke all on function secoto_private.tel_google_sha256(text) from public, anon, authenticated;

-- Toutes les conversions possibles des 90 derniers jours (avant le filtre « une seule fois »).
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

-- Appelée par la fonction Netlify conversions-google (clé service uniquement).
create or replace function public.secoto_conversions_google_v2()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_lignes jsonb;
begin
  -- Une seule fois : au premier export, la conversion est notée.
  insert into secoto_private.google_conversions_export (cle)
  select c.cle from secoto_private.conversions_google_candidates() c
  on conflict (cle) do nothing;

  select coalesce(jsonb_agg(jsonb_build_object(
      'cle', c.cle, 'nom', c.nom, 'gclid', c.gclid, 'event_time', c.event_time,
      'value', round(c.value_cents / 100.0, 2), 'currency', c.currency,
      'email_sha256', c.email_sha256, 'phone_sha256', c.phone_sha256)
      order by c.event_time, c.cle), '[]'::jsonb)
    into v_lignes
    from secoto_private.conversions_google_candidates() c
    join secoto_private.google_conversions_export e on e.cle = c.cle
   where e.premier_export_at > now() - interval '48 hours';
  return v_lignes;
end;
$f$;
revoke all on function public.secoto_conversions_google_v2() from public, anon, authenticated;
grant execute on function public.secoto_conversions_google_v2() to service_role;
