-- ============================================================================
-- SECOTO 184 — Apporteurs d'affaires (étape 1) : rôle, carnet, rattachement
-- ----------------------------------------------------------------------------
-- Nouveau rôle « broker » (apporteur d'affaires). Un apporteur publiera ses
-- propres missions à son tarif (étape 2, migration 185) et sera payé par la
-- répartition Stripe (étape 3, migration 186). Cette étape pose les bases :
--   1. le rôle à l'inscription, avec acceptation horodatée des conditions
--      apporteur (document « conditions_apporteur ») ;
--   2. le profil apporteur (formule commission / abonnement, taux propre,
--      suspension) ;
--   3. le carnet : l'apporteur ajoute ses transporteurs (à la main ou depuis
--      les contacts de son téléphone, un par un) et les invite (SMS, e-mail
--      ou lien à partager) ;
--   4. le rattachement : un transporteur qui s'inscrit par l'invitation d'un
--      apporteur lui reste rattaché 3 mois (réglable). Le lien est reconnu par
--      SIREN (les 9 premiers chiffres du SIRET), pas par l'e-mail : un second
--      compte du même transporteur reste rattaché au même apporteur.
--      Pendant le rattachement, l'apporteur touchera 1 % (réglable) des
--      courses de ce transporteur qui ne passent pas par lui, pris sur la
--      commission SECOTO (versement : étape 3).
-- Un transporteur déjà inscrit chez SECOTO n'est jamais rattaché : seul un
-- transporteur que l'apporteur fait entrer sur la plateforme l'est.
-- Sécurité : un apporteur ne voit que son profil, son carnet et ses liens ;
-- un transporteur ne voit jamais le carnet d'un apporteur.
-- Aucun prix, paiement ni parcours existant modifié.
-- Rejouable (if not exists, create or replace, patchs idempotents).
-- Chaînes des patchs entre $…$ : l'éditeur SQL de Supabase coupe les requêtes
-- sur les guillemets doublés.
-- ============================================================================

-- 0. Réglages ---------------------------------------------------------------
insert into public.app_settings(key, value)
values ('apporteurs', jsonb_build_object(
  'commission_pct', 4,          -- commission SECOTO par course pourvue (3 à 5 %)
  'rattachement_jours', 90,     -- durée du rattachement d'un transporteur
  'rattachement_pct', 1,        -- part de l'apporteur sur les courses hors apporteur
  'priority_window', false,     -- fenêtre de priorité au carnet (désactivée)
  'priority_minutes', 0,
  'invitations_jour_max', 50))  -- garde-fou SMS par apporteur et par jour
on conflict (key) do nothing;

create or replace function secoto_private.apporteurs_reglages()
returns jsonb language sql stable security definer set search_path = ''
as $f$
  select jsonb_build_object('commission_pct', 4, 'rattachement_jours', 90, 'rattachement_pct', 1,
                            'priority_window', false, 'priority_minutes', 0, 'invitations_jour_max', 50)
         || coalesce((select s.value from public.app_settings s where s.key = 'apporteurs'), '{}'::jsonb);
$f$;

-- Conditions : document propre aux apporteurs (même version en vigueur).
update public.app_settings
   set value = jsonb_set(value, '{documents,conditions_apporteur}', to_jsonb('/conditions-apporteur.html'::text), true),
       updated_at = now()
 where key = 'terms_current' and not (value -> 'documents' ? 'conditions_apporteur');

create or replace function secoto_private.terms_documents_for(p_role text)
returns text[] language sql immutable set search_path = ''
as $f$
  select case when p_role = 'transporter' then array['cgu', 'confidentialite', 'conditions_transporteur']
              when p_role = 'broker' then array['cgu', 'confidentialite', 'conditions_apporteur']
              else array['cgu', 'confidentialite'] end;
$f$;

-- 1. Rôle à l'inscription ----------------------------------------------------
do $p$
begin
  if position('''broker''' in pg_get_functiondef('public.handle_new_user()'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.handle_new_user()'::regprocedure,
      $a$when new.raw_user_meta_data ->> 'role' in ('client', 'transporter')$a$,
      $n$when new.raw_user_meta_data ->> 'role' in ('client', 'transporter', 'broker')$n$);
  end if;
  if position('''broker''' in pg_get_functiondef('secoto_private.trg_terms_on_signup()'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('secoto_private.trg_terms_on_signup()'::regprocedure,
      $a$new.role not in ('client', 'transporter')$a$,
      $n$new.role not in ('client', 'transporter', 'broker')$n$);
  end if;
  if position('''broker''' in pg_get_functiondef('public.secoto_terms_status()'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_terms_status()'::regprocedure,
      $a$coalesce(v_role, 'client') not in ('client', 'transporter')$a$,
      $n$coalesce(v_role, 'client') not in ('client', 'transporter', 'broker')$n$);
  end if;
end $p$;

-- 2. Tables -----------------------------------------------------------------
create table if not exists public.broker_profiles (
  account_id       uuid primary key references public.accounts(id) on delete cascade,
  plan             text not null default 'commission' check (plan in ('commission', 'abonnement')),
  commission_pct   numeric(5,2) check (commission_pct is null or (commission_pct >= 0 and commission_pct <= 20)),
  siret            text check (siret is null or siret ~ '^[0-9]{14}$'),
  cgu_version      text,
  cgu_accepted_at  timestamptz,
  suspended_at     timestamptz,
  suspended_reason text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create table if not exists public.broker_carriers (
  id                 uuid primary key default gen_random_uuid(),
  broker_id          uuid not null references public.accounts(id) on delete cascade,
  full_name          text not null check (length(btrim(full_name)) between 2 and 160),
  phone              text check (phone is null or length(phone) between 6 and 40),
  email              text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$'),
  siret              text check (siret is null or siret ~ '^[0-9]{14}$'),
  transport_type     text not null check (transport_type in ('plateau_vl', 'porte_voitures_pl', 'camionnette_moto', 'convoyeur')),
  source             text not null default 'manuel' check (source in ('manuel', 'contacts')),
  invite_token       text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  invited_at         timestamptz,
  invite_count       integer not null default 0,
  carrier_account_id uuid references public.accounts(id) on delete set null,
  joined_at          timestamptz,
  deja_inscrit       boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (phone is not null or email is not null)
);
create unique index if not exists broker_carriers_phone_uidx on public.broker_carriers(broker_id, phone) where phone is not null;
create unique index if not exists broker_carriers_email_uidx on public.broker_carriers(broker_id, lower(email)) where email is not null;
create index if not exists broker_carriers_broker_idx on public.broker_carriers(broker_id, created_at desc);

create table if not exists public.broker_carrier_links (
  id                 uuid primary key default gen_random_uuid(),
  broker_id          uuid not null references public.accounts(id) on delete cascade,
  carrier_account_id uuid references public.accounts(id) on delete set null,
  broker_carrier_id  uuid references public.broker_carriers(id) on delete set null,
  siret              text check (siret is null or siret ~ '^[0-9]{14}$'),
  siren              text check (siren is null or siren ~ '^[0-9]{9}$'),
  created_at         timestamptz not null default now(),
  expires_at         timestamptz not null,
  revoked_at         timestamptz,
  revoked_reason     text
);
create index if not exists broker_links_carrier_idx on public.broker_carrier_links(carrier_account_id) where revoked_at is null;
create index if not exists broker_links_siren_idx on public.broker_carrier_links(siren) where revoked_at is null;
create index if not exists broker_links_broker_idx on public.broker_carrier_links(broker_id);

alter table public.broker_profiles enable row level security;
alter table public.broker_carriers enable row level security;
alter table public.broker_carrier_links enable row level security;
revoke all on table public.broker_profiles, public.broker_carriers, public.broker_carrier_links from public, anon, authenticated;
grant select on table public.broker_profiles, public.broker_carriers, public.broker_carrier_links to authenticated;

drop policy if exists broker_profiles_lecture on public.broker_profiles;
create policy broker_profiles_lecture on public.broker_profiles for select to authenticated
  using (account_id = auth.uid() or secoto_private.current_is_admin());
drop policy if exists broker_carriers_lecture on public.broker_carriers;
create policy broker_carriers_lecture on public.broker_carriers for select to authenticated
  using (broker_id = auth.uid() or secoto_private.current_is_admin());
drop policy if exists broker_links_lecture on public.broker_carrier_links;
create policy broker_links_lecture on public.broker_carrier_links for select to authenticated
  using (broker_id = auth.uid() or secoto_private.current_is_admin());
-- Aucune écriture directe : tout passe par les fonctions ci-dessous.

-- 3. Outils -----------------------------------------------------------------
create or replace function secoto_private.siret_propre(p text)
returns text language sql immutable set search_path = ''
as $f$
  select case when regexp_replace(coalesce(p, ''), '\s', '', 'g') ~ '^[0-9]{14}$'
              then regexp_replace(p, '\s', '', 'g') end;
$f$;

-- Apporteur connecté, actif (non suspendu).
create or replace function secoto_private.assert_broker()
returns uuid language plpgsql stable security definer set search_path = ''
as $f$
declare v_id uuid := auth.uid(); v_susp timestamptz;
begin
  if v_id is null or secoto_private.account_role(v_id) is distinct from 'broker' then
    raise exception using errcode = '42501', message = 'Espace réservé aux apporteurs d''affaires SECOTO.';
  end if;
  select p.suspended_at into v_susp from public.broker_profiles p where p.account_id = v_id;
  if v_susp is not null then
    raise exception using errcode = '42501', message = 'Votre espace apporteur est suspendu. Contactez l''Équipe SECOTO.';
  end if;
  return v_id;
end;
$f$;

-- Lien de rattachement en cours pour un transporteur : par compte, ou par
-- SIREN (un autre compte du même transporteur reste rattaché).
create or replace function secoto_private.broker_link_actif(p_carrier uuid)
returns public.broker_carrier_links language sql stable security definer set search_path = ''
as $f$
  select l.* from public.broker_carrier_links l
   where l.revoked_at is null and l.expires_at > now()
     and (l.carrier_account_id = p_carrier
          or (l.siren is not null and l.siren in (
                select nullif(a.billing_siren, '') from public.accounts a where a.id = p_carrier
                union select nullif(b.siren, '') from public.partner_bank_accounts b where b.account_id = p_carrier)))
   order by l.created_at
   limit 1;
$f$;

-- Le transporteur est-il déjà connu de SECOTO (autre compte transporteur
-- avec le même téléphone, e-mail ou SIREN) ? Dans ce cas : pas de rattachement.
create or replace function secoto_private.transporteur_deja_connu(p_account uuid, p_phone text, p_email text, p_siren text)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select exists (
    select 1 from public.accounts a
     where a.role = 'transporter' and a.deleted_at is null and a.id <> p_account
       and ((p_phone is not null and secoto_private.tel_propre(a.phone) = secoto_private.tel_propre(p_phone))
         or (p_email is not null and lower(a.email) = lower(p_email))
         or (p_siren is not null and a.billing_siren = p_siren)));
$f$;

-- 4. Écrans de notification ------------------------------------------------
do $p$
begin
  if position('apporteur_carnet' in pg_get_functiondef('secoto_private.prepare_notification()'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('secoto_private.prepare_notification()'::regprocedure,
      $a$'abonnement','clients_pros'$a$,
      $n$'abonnement','clients_pros','apporteur_carnet','apporteurs'$n$);
  end if;
end $p$;

-- 5. Inscription : profil apporteur et rattachement par invitation ------------
create or replace function secoto_private.trg_apporteur_inscription()
returns trigger language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_meta jsonb;
  v_version text := secoto_private.terms_current() ->> 'version';
  v_carnet public.broker_carriers%rowtype;
  v_jours integer := coalesce((secoto_private.apporteurs_reglages() ->> 'rattachement_jours')::int, 90);
begin
  select u.raw_user_meta_data into v_meta from auth.users u where u.id = new.id;

  if new.role = 'broker' then
    insert into public.broker_profiles(account_id, siret, cgu_version, cgu_accepted_at)
    values (new.id, secoto_private.siret_propre(v_meta ->> 'siret'),
            case when v_meta ->> 'terms_version' = v_version then v_version end,
            case when v_meta ->> 'terms_version' = v_version then now() end)
    on conflict (account_id) do nothing;
    perform secoto_private.notify_admins_event('new_request', 'Nouvel apporteur d''affaires',
      format('%s%s', coalesce(nullif(new.company_name, ''), new.full_name),
             case when secoto_private.siret_propre(v_meta ->> 'siret') is null then ' · SIRET non renseigné' else '' end),
      'apporteurs', 'apporteur-inscrit:' || new.id::text, new.id);
    return new;
  end if;

  if new.role = 'transporter' and nullif(v_meta ->> 'invitation_apporteur', '') is not null then
    select * into v_carnet from public.broker_carriers c
     where c.invite_token = v_meta ->> 'invitation_apporteur' and c.carrier_account_id is null
     for update;
    if found then
      update public.broker_carriers
         set carrier_account_id = new.id, joined_at = now(), updated_at = now(),
             deja_inscrit = secoto_private.transporteur_deja_connu(new.id, new.phone, new.email, left(v_carnet.siret, 9))
       where id = v_carnet.id
      returning * into v_carnet;
      if not v_carnet.deja_inscrit and secoto_private.broker_link_actif(new.id) is null then
        insert into public.broker_carrier_links(broker_id, carrier_account_id, broker_carrier_id, siret, siren, expires_at)
        values (v_carnet.broker_id, new.id, v_carnet.id, v_carnet.siret, left(v_carnet.siret, 9),
                now() + make_interval(days => v_jours));
      end if;
      perform secoto_private.notify_event(v_carnet.broker_id, 'new_request', 'Transporteur inscrit',
        format('%s a créé son compte SECOTO depuis votre invitation.', v_carnet.full_name)
          || case when v_carnet.deja_inscrit then ' Il était déjà inscrit chez SECOTO : pas de rattachement.' else '' end,
        null, 'apporteur_carnet', 'apporteur-carnet-inscrit:' || v_carnet.id::text, v_carnet.id);
    end if;
  end if;
  return new;
exception when others then
  -- L'inscription ne doit jamais échouer à cause de l'espace apporteur.
  raise warning '[184] inscription apporteur/rattachement : %', sqlerrm;
  return new;
end;
$f$;

drop trigger if exists trg_secoto_apporteur_inscription on public.accounts;
create trigger trg_secoto_apporteur_inscription after insert on public.accounts
  for each row execute function secoto_private.trg_apporteur_inscription();

-- SIREN connu plus tard (mandat de facturation) : complété sur le lien.
create or replace function secoto_private.trg_apporteur_siren()
returns trigger language plpgsql volatile security definer set search_path = ''
as $f$
begin
  if nullif(new.billing_siren, '') is not null and new.billing_siren ~ '^[0-9]{9}$' then
    update public.broker_carrier_links set siren = new.billing_siren
     where carrier_account_id = new.id and siren is null and revoked_at is null;
  end if;
  return new;
end;
$f$;
drop trigger if exists trg_secoto_apporteur_siren on public.accounts;
create trigger trg_secoto_apporteur_siren after update of billing_siren on public.accounts
  for each row when (new.role = 'transporter') execute function secoto_private.trg_apporteur_siren();

-- 6. Fonctions de l'apporteur -------------------------------------------------
create or replace function public.secoto_apporteur_profil()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare v_id uuid := auth.uid(); v_p public.broker_profiles%rowtype; v_r jsonb := secoto_private.apporteurs_reglages();
begin
  if v_id is null or secoto_private.account_role(v_id) is distinct from 'broker' then
    raise exception using errcode = '42501', message = 'Espace réservé aux apporteurs d''affaires SECOTO.';
  end if;
  select * into v_p from public.broker_profiles p where p.account_id = v_id;
  return jsonb_build_object(
    'plan', coalesce(v_p.plan, 'commission'),
    'commission_pct', coalesce(v_p.commission_pct, (v_r ->> 'commission_pct')::numeric),
    'rattachement_jours', (v_r ->> 'rattachement_jours')::int,
    'rattachement_pct', (v_r ->> 'rattachement_pct')::numeric,
    'siret', v_p.siret,
    'cgu_accepted_at', v_p.cgu_accepted_at,
    'suspendu', v_p.suspended_at is not null,
    'carnet', (select count(*) from public.broker_carriers c where c.broker_id = v_id),
    'inscrits', (select count(*) from public.broker_carriers c where c.broker_id = v_id and c.carrier_account_id is not null),
    'rattaches', (select count(*) from public.broker_carrier_links l where l.broker_id = v_id
                   and l.revoked_at is null and l.expires_at > now()));
end;
$f$;

create or replace function public.secoto_apporteur_carnet()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare v_id uuid := secoto_private.assert_broker();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'full_name', c.full_name, 'phone', c.phone, 'email', c.email, 'siret', c.siret,
      'transport_type', c.transport_type, 'source', c.source, 'invited_at', c.invited_at,
      'invite_count', c.invite_count, 'joined_at', c.joined_at, 'deja_inscrit', c.deja_inscrit,
      'rattache_jusqu_au', (select max(l.expires_at) from public.broker_carrier_links l
                             where l.broker_carrier_id = c.id and l.revoked_at is null and l.expires_at > now()),
      'created_at', c.created_at) order by c.created_at desc)
    from public.broker_carriers c where c.broker_id = v_id), '[]'::jsonb);
end;
$f$;

-- Ajout d'un ou plusieurs transporteurs (saisie, ou contacts choisis un par un).
create or replace function public.secoto_apporteur_ajouter(p_items jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_id uuid := secoto_private.assert_broker();
  v_item jsonb; v_ajoutes integer := 0; v_doublons integer := 0; v_invalides integer := 0;
  v_tel text; v_mail text; v_type text;
begin
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Aucun transporteur à ajouter.';
  end if;
  if jsonb_array_length(p_items) > 200 then raise exception 'Maximum 200 transporteurs par ajout.'; end if;
  if (select count(*) from public.broker_carriers c where c.broker_id = v_id) + jsonb_array_length(p_items) > 2000 then
    raise exception 'Votre carnet est limité à 2 000 transporteurs.';
  end if;
  for v_item in select * from jsonb_array_elements(p_items) loop
    v_tel := secoto_private.tel_propre(v_item ->> 'phone');
    v_mail := lower(nullif(btrim(v_item ->> 'email'), ''));
    if v_mail is not null and v_mail !~* '^[^@\s]+@[^@\s]+\.[a-z]{2,}$' then v_mail := null; end if;
    v_type := coalesce(nullif(v_item ->> 'transport_type', ''), 'plateau_vl');
    if length(btrim(coalesce(v_item ->> 'full_name', ''))) < 2 or (v_tel is null and v_mail is null)
       or v_type not in ('plateau_vl', 'porte_voitures_pl', 'camionnette_moto', 'convoyeur')
       or (nullif(v_item ->> 'siret', '') is not null and secoto_private.siret_propre(v_item ->> 'siret') is null) then
      v_invalides := v_invalides + 1; continue;
    end if;
    if exists (select 1 from public.broker_carriers c where c.broker_id = v_id
                and ((v_tel is not null and c.phone = v_tel) or (v_mail is not null and lower(c.email) = v_mail))) then
      v_doublons := v_doublons + 1; continue;
    end if;
    insert into public.broker_carriers(broker_id, full_name, phone, email, siret, transport_type, source)
    values (v_id, left(btrim(v_item ->> 'full_name'), 160), v_tel, v_mail,
            secoto_private.siret_propre(v_item ->> 'siret'), v_type,
            case when v_item ->> 'source' = 'contacts' then 'contacts' else 'manuel' end);
    v_ajoutes := v_ajoutes + 1;
  end loop;
  return jsonb_build_object('ajoutes', v_ajoutes, 'doublons', v_doublons, 'invalides', v_invalides);
end;
$f$;

create or replace function public.secoto_apporteur_modifier(p_id uuid, p_patch jsonb)
returns void language plpgsql volatile security definer set search_path = ''
as $f$
declare v_id uuid := secoto_private.assert_broker(); v_c public.broker_carriers%rowtype;
begin
  select * into v_c from public.broker_carriers c where c.id = p_id and c.broker_id = v_id for update;
  if not found then raise exception 'Transporteur introuvable dans votre carnet.'; end if;
  if p_patch ? 'siret' and nullif(p_patch ->> 'siret', '') is not null and secoto_private.siret_propre(p_patch ->> 'siret') is null then
    raise exception 'Le SIRET comporte 14 chiffres.';
  end if;
  update public.broker_carriers set
    full_name = case when length(btrim(coalesce(p_patch ->> 'full_name', ''))) >= 2 then left(btrim(p_patch ->> 'full_name'), 160) else full_name end,
    transport_type = case when p_patch ->> 'transport_type' in ('plateau_vl', 'porte_voitures_pl', 'camionnette_moto', 'convoyeur')
                          then p_patch ->> 'transport_type' else transport_type end,
    siret = case when p_patch ? 'siret' and carrier_account_id is null then secoto_private.siret_propre(p_patch ->> 'siret') else siret end,
    updated_at = now()
  where id = p_id;
end;
$f$;

create or replace function public.secoto_apporteur_retirer(p_id uuid)
returns void language plpgsql volatile security definer set search_path = ''
as $f$
declare v_id uuid := secoto_private.assert_broker();
begin
  -- Un transporteur inscrit reste dans le carnet (preuve du rattachement).
  delete from public.broker_carriers c where c.id = p_id and c.broker_id = v_id and c.carrier_account_id is null;
  if not found then raise exception 'Ce transporteur a déjà rejoint SECOTO : il reste dans votre carnet.'; end if;
end;
$f$;

-- Invitation : SMS ou e-mail envoyé par SECOTO, ou texte à partager depuis
-- le téléphone de l'apporteur. 1 invitation par jour et 3 au total par contact.
create or replace function public.secoto_apporteur_inviter(p_id uuid, p_canal text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_id uuid := secoto_private.assert_broker();
  v_c public.broker_carriers%rowtype;
  v_nom text;
  v_lien text;
  v_texte text;
  v_max integer := coalesce((secoto_private.apporteurs_reglages() ->> 'invitations_jour_max')::int, 50);
begin
  if p_canal not in ('sms', 'email', 'partage') then raise exception 'Canal inconnu.'; end if;
  select * into v_c from public.broker_carriers c where c.id = p_id and c.broker_id = v_id for update;
  if not found then raise exception 'Transporteur introuvable dans votre carnet.'; end if;
  if v_c.carrier_account_id is not null then raise exception 'Ce transporteur a déjà rejoint SECOTO.'; end if;
  select coalesce(nullif(a.company_name, ''), a.full_name) into v_nom from public.accounts a where a.id = v_id;
  v_lien := 'https://app.secoto-transport.fr/?invitation_apporteur=' || v_c.invite_token;
  v_texte := format('SECOTO : %s vous invite a rejoindre SECOTO pour recevoir ses missions de transport de vehicules. Inscription gratuite : %s', v_nom, v_lien);
  -- 152 : un contact pas encore inscrit = SMS de prospection (type marketing, mention STOP).

  if p_canal in ('sms', 'email') then
    if v_c.invite_count >= 3 then raise exception 'Ce contact a déjà reçu 3 invitations.'; end if;
    if v_c.invited_at > now() - interval '24 hours' then raise exception 'Invitation déjà envoyée aujourd''hui à ce contact.'; end if;
    if (select count(*) from public.broker_carriers c where c.broker_id = v_id and c.invited_at > now() - interval '24 hours') >= v_max then
      raise exception 'Limite de % invitations par jour atteinte.', v_max;
    end if;
  end if;

  if p_canal = 'sms' then
    if v_c.phone is null then raise exception 'Pas de téléphone pour ce contact.'; end if;
    insert into public.sms_outbox(account_id, to_phone, body, event_key, sms_type)
    values (null, v_c.phone, v_texte || ' STOP : [STOP CODE]',
            'invitation-apporteur:' || v_c.id::text || ':' || (v_c.invite_count + 1), 'marketing')
    on conflict (event_key) do nothing;
  elsif p_canal = 'email' then
    if v_c.email is null then raise exception 'Pas d''e-mail pour ce contact.'; end if;
    insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
    values (null, v_c.email, format('%s vous invite sur SECOTO', v_nom),
      format(E'Bonjour %s,\n\n%s vous invite à rejoindre SECOTO, la plateforme de mise en relation pour le transport de véhicules, pour recevoir ses missions.\n\nL''inscription est gratuite : %s\n\nVous recevrez aussi les missions du réseau SECOTO correspondant à votre activité.\n\nL''Équipe SECOTO',
             v_c.full_name, v_nom, v_lien),
      'invitation-apporteur:' || v_c.id::text || ':' || (v_c.invite_count + 1))
    on conflict (event_key) do nothing;
  end if;

  if p_canal in ('sms', 'email') then
    update public.broker_carriers set invited_at = now(), invite_count = invite_count + 1, updated_at = now() where id = v_c.id;
  end if;
  return jsonb_build_object('lien', v_lien, 'texte', v_texte, 'canal', p_canal);
end;
$f$;

-- Invitation lue avant l'inscription (nom de l'apporteur, type, pré-remplissage).
create or replace function public.secoto_invitation_apporteur(p_token text)
returns jsonb language sql stable security definer set search_path = ''
as $f$
  select jsonb_build_object('apporteur', coalesce(nullif(a.company_name, ''), a.full_name),
                            'full_name', c.full_name, 'transport_type', c.transport_type)
    from public.broker_carriers c join public.accounts a on a.id = c.broker_id
   where c.invite_token = p_token and c.carrier_account_id is null and length(coalesce(p_token, '')) = 64;
$f$;

-- 7. Admin ------------------------------------------------------------------
create or replace function public.secoto_admin_apporteurs()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
begin
  perform secoto_private.assert_admin();
  return jsonb_build_object(
    'reglages', secoto_private.apporteurs_reglages(),
    'apporteurs', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.id, 'nom', coalesce(nullif(a.company_name, ''), a.full_name), 'email', a.email, 'phone', a.phone,
        'created_at', a.created_at, 'plan', coalesce(p.plan, 'commission'), 'commission_pct', p.commission_pct,
        'siret', p.siret, 'cgu_accepted_at', p.cgu_accepted_at, 'suspendu', p.suspended_at is not null,
        'carnet', (select count(*) from public.broker_carriers c where c.broker_id = a.id),
        'inscrits', (select count(*) from public.broker_carriers c where c.broker_id = a.id and c.carrier_account_id is not null),
        'rattaches', (select count(*) from public.broker_carrier_links l where l.broker_id = a.id
                       and l.revoked_at is null and l.expires_at > now())) order by a.created_at desc)
      from public.accounts a left join public.broker_profiles p on p.account_id = a.id
      where a.role = 'broker' and a.deleted_at is null), '[]'::jsonb));
end;
$f$;

create or replace function public.secoto_admin_apporteur_maj(p_id uuid, p_patch jsonb)
returns void language plpgsql volatile security definer set search_path = ''
as $f$
begin
  perform secoto_private.assert_admin();
  if secoto_private.account_role(p_id) is distinct from 'broker' then raise exception 'Apporteur introuvable.'; end if;
  insert into public.broker_profiles(account_id) values (p_id) on conflict (account_id) do nothing;
  if p_patch ? 'commission_pct' and p_patch ->> 'commission_pct' is not null
     and (p_patch ->> 'commission_pct')::numeric not between 0 and 20 then
    raise exception 'Taux de commission entre 0 et 20 %%.';
  end if;
  update public.broker_profiles set
    plan = case when p_patch ->> 'plan' in ('commission', 'abonnement') then p_patch ->> 'plan' else plan end,
    commission_pct = case when p_patch ? 'commission_pct' then (p_patch ->> 'commission_pct')::numeric else commission_pct end,
    suspended_at = case when p_patch ? 'suspendu' then case when (p_patch ->> 'suspendu')::boolean then coalesce(suspended_at, now()) end else suspended_at end,
    suspended_reason = case when p_patch ? 'suspendu' then case when (p_patch ->> 'suspendu')::boolean then left(p_patch ->> 'motif', 300) end else suspended_reason end,
    updated_at = now()
  where account_id = p_id;
  perform secoto_private.audit('apporteur_maj', 'account', p_id::text, p_patch);
end;
$f$;

create or replace function public.secoto_admin_apporteurs_reglages(p_patch jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare v jsonb := secoto_private.apporteurs_reglages();
begin
  perform secoto_private.assert_admin();
  if p_patch ? 'commission_pct' then
    if (p_patch ->> 'commission_pct')::numeric not between 0 and 20 then raise exception 'Commission entre 0 et 20 %%.'; end if;
    v := v || jsonb_build_object('commission_pct', (p_patch ->> 'commission_pct')::numeric);
  end if;
  if p_patch ? 'rattachement_jours' then
    if (p_patch ->> 'rattachement_jours')::int not between 0 and 730 then raise exception 'Durée entre 0 et 730 jours.'; end if;
    v := v || jsonb_build_object('rattachement_jours', (p_patch ->> 'rattachement_jours')::int);
  end if;
  if p_patch ? 'rattachement_pct' then
    if (p_patch ->> 'rattachement_pct')::numeric not between 0 and 5 then raise exception 'Part de rattachement entre 0 et 5 %%.'; end if;
    v := v || jsonb_build_object('rattachement_pct', (p_patch ->> 'rattachement_pct')::numeric);
  end if;
  if p_patch ? 'priority_window' then
    v := v || jsonb_build_object('priority_window', (p_patch ->> 'priority_window')::boolean);
  end if;
  insert into public.app_settings(key, value, updated_at) values ('apporteurs', v, now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  perform secoto_private.audit('apporteurs_reglages', 'app_settings', 'apporteurs', p_patch);
  return v;
end;
$f$;

create or replace function public.secoto_admin_apporteur_carnet(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
begin
  perform secoto_private.assert_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'full_name', c.full_name, 'phone', c.phone, 'email', c.email, 'siret', c.siret,
      'transport_type', c.transport_type, 'source', c.source, 'invite_count', c.invite_count,
      'joined_at', c.joined_at, 'deja_inscrit', c.deja_inscrit,
      'rattache_jusqu_au', (select max(l.expires_at) from public.broker_carrier_links l
                             where l.broker_carrier_id = c.id and l.revoked_at is null and l.expires_at > now()))
      order by c.created_at desc)
    from public.broker_carriers c where c.broker_id = p_id), '[]'::jsonb);
end;
$f$;

-- 8. Droits -----------------------------------------------------------------
revoke all on function secoto_private.apporteurs_reglages(), secoto_private.assert_broker(),
  secoto_private.broker_link_actif(uuid), secoto_private.transporteur_deja_connu(uuid, text, text, text),
  secoto_private.trg_apporteur_inscription(), secoto_private.trg_apporteur_siren()
  from public, anon, authenticated;
revoke all on function public.secoto_apporteur_profil(), public.secoto_apporteur_carnet(),
  public.secoto_apporteur_ajouter(jsonb), public.secoto_apporteur_modifier(uuid, jsonb),
  public.secoto_apporteur_retirer(uuid), public.secoto_apporteur_inviter(uuid, text),
  public.secoto_invitation_apporteur(text),
  public.secoto_admin_apporteurs(), public.secoto_admin_apporteur_maj(uuid, jsonb),
  public.secoto_admin_apporteurs_reglages(jsonb), public.secoto_admin_apporteur_carnet(uuid)
  from public, anon;
grant execute on function public.secoto_apporteur_profil(), public.secoto_apporteur_carnet(),
  public.secoto_apporteur_ajouter(jsonb), public.secoto_apporteur_modifier(uuid, jsonb),
  public.secoto_apporteur_retirer(uuid), public.secoto_apporteur_inviter(uuid, text),
  public.secoto_admin_apporteurs(), public.secoto_admin_apporteur_maj(uuid, jsonb),
  public.secoto_admin_apporteurs_reglages(jsonb), public.secoto_admin_apporteur_carnet(uuid)
  to authenticated;
-- L'écran d'inscription (pas encore connecté) lit le nom de l'apporteur.
grant execute on function public.secoto_invitation_apporteur(text) to anon, authenticated;
