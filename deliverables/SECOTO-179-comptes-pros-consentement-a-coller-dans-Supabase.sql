-- ============================================================================
-- SECOTO 179 — Comptes pros et consentement (décisions de Nawfal, 09/12/2026,
-- suite aux réglages Google Ads 178).
-- ----------------------------------------------------------------------------
-- 1. Devis : colonne « canal » (app / web) pour séparer, dans les chiffres,
--    l'app iPhone/Android (jamais de bandeau cookies) d'un visiteur web qui n'a
--    pas répondu. Choix cookies fait APRÈS la demande de prix : reporté sur le
--    devis (secoto_devis_consentement, avec le jeton du devis sans compte).
-- 2. SIREN facultatif à l'inscription pro (accounts.billing_siren, 9 chiffres,
--    espaces retirés) ; ou plus tard depuis le compte (secoto_mon_siren).
--    L'inscription reste immédiate (145) : sans SIREN, le pro voit ses prix et
--    réserve par carte.
-- 3. Notification admin « Nouveau compte pro à valider » (société + SIREN ou
--    « SIREN non renseigné »), une seule par compte, et une quand le SIREN est
--    ajouté plus tard. Elle ouvre Admin › Clients pros : nouvel écran de
--    notification « clients_pros » (ajouté à la liste blanche de
--    prepare_notification ; aussi dans deepLinks.js et send-mission-notifications.js).
--    Comptes de test exclus (e-mails « +demo », « +test », @example., .invalid).
-- Aucun prix, aucun paiement modifié. Migration rejouable.
-- ============================================================================

-- 1. Canal du devis ------------------------------------------------------------
alter table public.transport_quotes add column if not exists canal text;
do $c$
begin
  if not exists (select 1 from pg_constraint where conname = 'transport_quotes_canal_check') then
    alter table public.transport_quotes add constraint transport_quotes_canal_check check (canal is null or canal in ('app', 'web'));
  end if;
end $c$;

-- Appelée par les fonctions Netlify de devis (clé service).
create or replace function public.secoto_canal_devis(p_quote_id uuid, p_canal text)
returns void language sql volatile security definer set search_path = ''
as $f$
  update public.transport_quotes q set canal = p_canal
   where q.id = p_quote_id and q.canal is null and p_canal in ('app', 'web');
$f$;
revoke all on function public.secoto_canal_devis(uuid, text) from public, anon, authenticated;
grant execute on function public.secoto_canal_devis(uuid, text) to service_role;

-- Choix cookies fait après la demande de prix : seulement sur SON devis.
create or replace function public.secoto_devis_consentement(p_quote_id uuid, p_token text, p_consentement boolean)
returns boolean language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_n integer;
begin
  if p_quote_id is null or p_consentement is null then return false; end if;
  update public.transport_quotes q set consentement_pub = p_consentement
   where q.id = p_quote_id
     and ((auth.uid() is not null and q.account_id = auth.uid())
          or (nullif(p_token, '') is not null and q.anon_token = p_token));
  get diagnostics v_n = row_count;
  return v_n > 0;
end;
$f$;
revoke all on function public.secoto_devis_consentement(uuid, text, boolean) from public;
grant execute on function public.secoto_devis_consentement(uuid, text, boolean) to anon, authenticated;

-- 2. SIREN -----------------------------------------------------------------------
create or replace function secoto_private.siren_propre(p text)
returns text language sql immutable set search_path = ''
as $f$
  select case when regexp_replace(coalesce(p, ''), '\s', '', 'g') ~ '^[0-9]{9}$'
              then regexp_replace(p, '\s', '', 'g') end;
$f$;
revoke all on function secoto_private.siren_propre(text) from public, anon, authenticated;

-- SIREN saisi à l'inscription (métadonnée « siren ») recopié sur le compte pro.
create or replace function secoto_private.trg_account_siren_inscription()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  if new.role::text = 'client' and new.client_type = 'pro' and nullif(new.billing_siren, '') is null then
    new.billing_siren := secoto_private.siren_propre(
      (select u.raw_user_meta_data ->> 'siren' from auth.users u where u.id = new.id));
  end if;
  return new;
end;
$f$;
drop trigger if exists trg_account_siren_inscription on public.accounts;
create trigger trg_account_siren_inscription
  before insert or update of client_type on public.accounts
  for each row execute function secoto_private.trg_account_siren_inscription();

-- SIREN donné plus tard, depuis le compte pro.
create or replace function public.secoto_mon_siren(p_siren text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_siren text := secoto_private.siren_propre(p_siren);
  v_compte public.accounts%rowtype;
begin
  if auth.uid() is null then raise exception 'Connexion requise.'; end if;
  select * into v_compte from public.accounts a where a.id = auth.uid() for update;
  if not found or v_compte.role::text <> 'client' or v_compte.client_type is distinct from 'pro' then
    raise exception 'Réservé aux comptes pros.';
  end if;
  if v_siren is null then raise exception 'Le SIREN comporte 9 chiffres.'; end if;
  if v_compte.pro_valide_at is not null and v_compte.billing_siren is distinct from v_siren then
    raise exception 'Compte déjà validé : contactez l''Équipe SECOTO pour changer de SIREN.';
  end if;
  update public.accounts set billing_siren = v_siren where id = v_compte.id;
  return jsonb_build_object('siren', v_siren);
end;
$f$;
revoke all on function public.secoto_mon_siren(text) from public, anon;
grant execute on function public.secoto_mon_siren(text) to authenticated;

-- Statut pro (174) + « est un pro » et « SIREN renseigné » pour l'écran de réservation.
create or replace function public.secoto_mon_statut_pro()
returns jsonb language sql stable security definer set search_path = ''
as $f$
  select jsonb_build_object('valide', secoto_private.pro_valide(auth.uid()),
                            'virement', secoto_private.reglement_iban() is not null,
                            'pro', exists (select 1 from public.accounts a where a.id = auth.uid()
                                             and a.role::text = 'client' and a.client_type = 'pro'),
                            'siren', exists (select 1 from public.accounts a where a.id = auth.uid()
                                               and nullif(a.billing_siren, '') is not null));
$f$;

-- 3. Notification admin --------------------------------------------------------
-- Rejouable : le repère n'est patché que si « clients_pros » n'y est pas encore.
do $p$
begin
  if position('clients_pros' in pg_get_functiondef('secoto_private.prepare_notification()'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('secoto_private.prepare_notification()'::regprocedure,
      $a$'offre','suivi','abonnement'$a$,
      $n$'offre','suivi','abonnement','clients_pros'$n$);
  end if;
end $p$;

create or replace function secoto_private.compte_de_test(p_email text)
returns boolean language sql immutable set search_path = ''
as $f$
  select coalesce(lower(p_email) ~ '(\+(demo|test)[^@]*@|@example\.|\.invalid$)', false);
$f$;
revoke all on function secoto_private.compte_de_test(text) from public, anon, authenticated;

create or replace function secoto_private.trg_compte_pro_a_valider()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare
  v_societe text := coalesce(nullif(btrim(new.company_name), ''), nullif(btrim(new.full_name), ''), 'Société non renseignée');
  v_siren text := nullif(new.billing_siren, '');
  v_devient_pro boolean;
begin
  if new.role::text <> 'client' or new.client_type is distinct from 'pro'
     or new.deleted_at is not null or new.pro_valide_at is not null
     or secoto_private.compte_de_test(new.email) then
    return new;
  end if;
  v_devient_pro := tg_op = 'INSERT' or old.client_type is distinct from 'pro';
  if v_devient_pro then
    perform secoto_private.notify_admins_event('new_request', 'Nouveau compte pro à valider',
      format('%s — %s. À valider dans Admin › Clients pros.', v_societe,
             case when v_siren is null then 'SIREN non renseigné' else 'SIREN ' || v_siren end),
      'clients_pros', 'compte-pro-a-valider:' || new.id::text, new.id);
  elsif v_siren is not null and nullif(old.billing_siren, '') is null then
    perform secoto_private.notify_admins_event('new_request', 'Compte pro à valider : SIREN ajouté',
      format('%s — SIREN %s. À valider dans Admin › Clients pros.', v_societe, v_siren),
      'clients_pros', 'compte-pro-siren:' || new.id::text, new.id);
  end if;
  return new;
end;
$f$;
drop trigger if exists trg_compte_pro_a_valider on public.accounts;
create trigger trg_compte_pro_a_valider
  after insert or update of client_type, billing_siren on public.accounts
  for each row execute function secoto_private.trg_compte_pro_a_valider();
