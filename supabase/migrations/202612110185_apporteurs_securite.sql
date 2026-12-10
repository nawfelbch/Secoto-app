-- ============================================================================
-- SECOTO 185 — Apporteurs d'affaires : correctifs de sécurité de la 184
-- ----------------------------------------------------------------------------
-- Audit du 11/12/2026 (tests d'attaque : tests/db/apporteurs-securite-185.dbtest.mjs).
-- Failles corrigées :
--   1. Spam : les limites d'invitation (3 par contact, 1 par jour, 50 par jour)
--      étaient lues sur la ligne du carnet. Retirer puis rajouter un contact
--      remettait ses compteurs à zéro et libérait le quota du jour ; plusieurs
--      comptes apporteurs pouvaient viser le même numéro ; deux appels
--      simultanés dépassaient la limite. -> journal des envois
--      (secoto_private.broker_invitations) qui ne s'efface jamais avec le
--      carnet, limites par destinataire tous apporteurs confondus, verrou par
--      apporteur et par destinataire.
--   2. SMS surtaxés / internationaux : tout numéro « +… » était accepté
--      (fraude aux SMS payés par SECOTO). -> SMS SECOTO seulement vers un
--      mobile français (06 / 07) ; sinon, partage depuis le téléphone.
--   3. Comptes jetables : l'inscription apporteur est libre. -> SMS et e-mails
--      envoyés par SECOTO seulement après validation du compte par l'admin
--      (broker_profiles.valide_at) ; le partage depuis le téléphone reste libre.
--   4. Injection : le nom de l'apporteur (et celui du contact) partait tel quel
--      dans le SMS / l'e-mail signé SECOTO (lien de hameçonnage possible).
--      -> nom nettoyé (lettres, chiffres limités, espaces), 40 caractères.
--   5. Rattachement détourné : le SIREN du lien venait du SIRET tapé par
--      l'apporteur, et tout compte portant ce SIREN lui était rattaché (la
--      vraie entreprise touchée par un « prête-nom »). -> le SIREN du lien
--      vient du transporteur lui-même ; l'extension à un autre compte par SIREN
--      exige un IBAN vérifié par l'admin ; un SIREN déjà connu chez SECOTO
--      (compte ou IBAN) annule le rattachement.
--   6. Auto-rattachement : l'apporteur pouvait s'inscrire comme transporteur
--      avec sa propre invitation. -> refusé (même téléphone, e-mail ou SIREN).
--   7. Apporteur suspendu : ses liens déjà envoyés rattachaient encore. -> plus
--      de rattachement ni d'affichage de l'invitation.
--   8. Régression conditions : secoto_terms_status exigeait l'acceptation d'un
--      apporteur mais secoto_accept_terms la refusait (« non_concerne ») :
--      apporteur bloqué à chaque nouvelle version. -> broker accepté.
-- Aucun prix, paiement ni parcours client / transporteur modifié.
-- Rejouable (if not exists, create or replace, patchs idempotents).
-- ============================================================================

-- 0. Colonnes et journal --------------------------------------------------------
alter table public.broker_profiles add column if not exists valide_at timestamptz;
alter table public.broker_profiles add column if not exists valide_par uuid references public.accounts(id) on delete set null;

create table if not exists secoto_private.broker_invitations (
  id                uuid primary key default gen_random_uuid(),
  broker_id         uuid not null references public.accounts(id) on delete cascade,
  broker_carrier_id uuid references public.broker_carriers(id) on delete set null,
  canal             text not null check (canal in ('sms', 'email')),
  destinataire      text not null,   -- +336… ou e-mail en minuscules
  created_at        timestamptz not null default now()
);
create index if not exists broker_invitations_broker_idx on secoto_private.broker_invitations(broker_id, created_at desc);
create index if not exists broker_invitations_dest_idx on secoto_private.broker_invitations(destinataire, created_at desc);
alter table secoto_private.broker_invitations enable row level security;
revoke all on table secoto_private.broker_invitations from public, anon, authenticated;

-- Reprise des envois déjà faits (184) : rien ne se perd.
insert into secoto_private.broker_invitations(broker_id, broker_carrier_id, canal, destinataire, created_at)
select c.broker_id, c.id, 'sms', c.phone, coalesce(c.invited_at, now())
  from public.broker_carriers c
 where c.invite_count > 0 and c.phone is not null
   and not exists (select 1 from secoto_private.broker_invitations i where i.broker_carrier_id = c.id);

-- 1. Outils ----------------------------------------------------------------------
-- Nom affichable dans un SMS / e-mail signé SECOTO : lettres, espaces,
-- apostrophe, tiret, & ; jamais de « . », « : », « / » (donc pas de lien) ;
-- chiffres retirés s'il y en a plus de 4 (pas de numéro surtaxé).
create or replace function secoto_private.nom_sur(p text, p_max integer default 40)
returns text language sql immutable set search_path = ''
as $f$
  with a as (select regexp_replace(coalesce(p, ''), '[^[:alpha:][:digit:] ''’&-]', ' ', 'g') v),
       b as (select case when length(regexp_replace(v, '[^0-9]', '', 'g')) > 4
                         then regexp_replace(v, '[0-9]', '', 'g') else v end v from a),
       c as (select btrim(regexp_replace(v, '\s+', ' ', 'g')) v from b)
  select case when length(v) >= 2 then btrim(left(v, p_max)) end from c;
$f$;

-- Mobile français seulement (+336 / +337) : pas de numéros surtaxés ni étrangers.
create or replace function secoto_private.mobile_fr(p text)
returns text language sql immutable set search_path = ''
as $f$
  select case when t ~ '^\+33[67][0-9]{8}$' then t end
    from (select secoto_private.tel_propre(p) t) x;
$f$;

-- SIREN connu chez SECOTO (autre compte transporteur ou IBAN) ?
create or replace function secoto_private.siren_deja_connu(p_siren text, p_sauf uuid)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select p_siren is not null and (
    exists (select 1 from public.accounts a
             where a.role = 'transporter' and a.deleted_at is null and a.id is distinct from p_sauf
               and a.billing_siren = p_siren)
    or exists (select 1 from public.partner_bank_accounts b
                where b.account_id is distinct from p_sauf and b.siren = p_siren));
$f$;

create or replace function secoto_private.transporteur_deja_connu(p_account uuid, p_phone text, p_email text, p_siren text)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select exists (
    select 1 from public.accounts a
     where a.role = 'transporter' and a.deleted_at is null and a.id <> p_account
       and ((p_phone is not null and secoto_private.tel_propre(a.phone) = secoto_private.tel_propre(p_phone))
         or (p_email is not null and lower(a.email) = lower(p_email))))
    or secoto_private.siren_deja_connu(p_siren, p_account);
$f$;

-- Lien en cours : par compte ; par SIREN seulement si le SIREN du lien est
-- celui d'un IBAN vérifié par l'admin sur le compte rattaché.
create or replace function secoto_private.broker_link_actif(p_carrier uuid)
returns public.broker_carrier_links language sql stable security definer set search_path = ''
as $f$
  select l.* from public.broker_carrier_links l
   where l.revoked_at is null and l.expires_at > now()
     and (l.carrier_account_id = p_carrier
          or (l.siren is not null
              and exists (select 1 from public.partner_bank_accounts v
                           where v.account_id = l.carrier_account_id and v.siren = l.siren and v.verified_at is not null)
              and l.siren in (
                select nullif(a.billing_siren, '') from public.accounts a where a.id = p_carrier
                union select nullif(b.siren, '') from public.partner_bank_accounts b where b.account_id = p_carrier)))
   order by l.created_at
   limit 1;
$f$;

-- 2. Inscription par invitation -------------------------------------------------
create or replace function secoto_private.trg_apporteur_inscription()
returns trigger language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_meta jsonb;
  v_version text := secoto_private.terms_current() ->> 'version';
  v_carnet public.broker_carriers%rowtype;
  v_broker public.accounts%rowtype;
  v_profil public.broker_profiles%rowtype;
  v_refus text;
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
      format('%s%s · à valider avant ses SMS / e-mails', coalesce(nullif(new.company_name, ''), new.full_name),
             case when secoto_private.siret_propre(v_meta ->> 'siret') is null then ' · SIRET non renseigné' else '' end),
      'apporteurs', 'apporteur-inscrit:' || new.id::text, new.id);
    return new;
  end if;

  if new.role = 'transporter' and nullif(v_meta ->> 'invitation_apporteur', '') is not null then
    select * into v_carnet from public.broker_carriers c
     where c.invite_token = v_meta ->> 'invitation_apporteur' and c.carrier_account_id is null
     for update;
    if found then
      select * into v_broker from public.accounts a where a.id = v_carnet.broker_id;
      select * into v_profil from public.broker_profiles p where p.account_id = v_carnet.broker_id;
      update public.broker_carriers
         set carrier_account_id = new.id, joined_at = now(), updated_at = now(),
             deja_inscrit = secoto_private.transporteur_deja_connu(new.id, new.phone, new.email, null)
       where id = v_carnet.id
      returning * into v_carnet;
      -- 185 : jamais de rattachement pour un apporteur suspendu, ni à lui-même.
      v_refus := case
        when v_profil.suspended_at is not null or v_broker.deleted_at is not null then 'apporteur_suspendu'
        when (new.phone is not null and secoto_private.tel_propre(new.phone) = secoto_private.tel_propre(v_broker.phone))
          or (new.email is not null and lower(new.email) = lower(v_broker.email))
          or (v_profil.siret is not null and nullif(new.billing_siren, '') = left(v_profil.siret, 9))
          then 'meme_personne_que_l_apporteur'
      end;
      if not v_carnet.deja_inscrit and secoto_private.broker_link_actif(new.id) is null then
        -- 185 : le SIREN du lien viendra du transporteur (trg_apporteur_siren),
        -- jamais du SIRET tapé par l'apporteur (gardé pour information).
        insert into public.broker_carrier_links(broker_id, carrier_account_id, broker_carrier_id, siret, siren,
                                                expires_at, revoked_at, revoked_reason)
        values (v_carnet.broker_id, new.id, v_carnet.id, v_carnet.siret, null,
                now() + make_interval(days => v_jours),
                case when v_refus is not null then now() end, v_refus);
      end if;
      if v_refus is distinct from 'apporteur_suspendu' then
        perform secoto_private.notify_event(v_carnet.broker_id, 'new_request', 'Transporteur inscrit',
          format('%s a créé son compte SECOTO depuis votre invitation.', v_carnet.full_name)
            || case when v_carnet.deja_inscrit then ' Il était déjà inscrit chez SECOTO : pas de rattachement.'
                    when v_refus is not null then ' Pas de rattachement.' else '' end,
          null, 'apporteur_carnet', 'apporteur-carnet-inscrit:' || v_carnet.id::text, v_carnet.id);
      end if;
    end if;
  end if;
  return new;
exception when others then
  raise warning '[184/185] inscription apporteur/rattachement : %', sqlerrm;
  return new;
end;
$f$;

-- SIREN déclaré par le transporteur (mandat ou IBAN) : complété sur son lien,
-- ou lien annulé si ce SIREN est déjà connu chez SECOTO (prête-nom).
create or replace function secoto_private.apporteur_siren_declare(p_account uuid, p_siren text)
returns void language plpgsql volatile security definer set search_path = ''
as $f$
begin
  if p_siren is null or p_siren !~ '^[0-9]{9}$' then return; end if;
  -- SIREN de l'apporteur lui-même : auto-rattachement.
  update public.broker_carrier_links l
     set revoked_at = now(), revoked_reason = 'meme_personne_que_l_apporteur'
    from public.broker_profiles p
   where l.carrier_account_id = p_account and l.revoked_at is null
     and p.account_id = l.broker_id and left(p.siret, 9) = p_siren;
  -- SIREN déjà connu chez SECOTO AVANT le rattachement (autre compte ou IBAN) :
  -- prête-nom, rattachement annulé. Un compte créé après (second compte du
  -- même transporteur) ne l'annule pas.
  update public.broker_carrier_links l
     set revoked_at = now(), revoked_reason = 'siren_deja_connu'
   where l.carrier_account_id = p_account and l.revoked_at is null
     and (exists (select 1 from public.accounts a
                   where a.role = 'transporter' and a.deleted_at is null and a.id <> p_account
                     and a.billing_siren = p_siren and a.created_at < l.created_at)
          or exists (select 1 from public.partner_bank_accounts b join public.accounts a on a.id = b.account_id
                      where b.account_id <> p_account and b.siren = p_siren and a.created_at < l.created_at));
  if found then
    update public.broker_carriers set deja_inscrit = true, updated_at = now()
     where carrier_account_id = p_account and not deja_inscrit;
  end if;
  update public.broker_carrier_links set siren = p_siren
   where carrier_account_id = p_account and siren is null and revoked_at is null;
end;
$f$;

create or replace function secoto_private.trg_apporteur_siren()
returns trigger language plpgsql volatile security definer set search_path = ''
as $f$
begin
  perform secoto_private.apporteur_siren_declare(new.id, nullif(new.billing_siren, ''));
  return new;
end;
$f$;

create or replace function secoto_private.trg_apporteur_siren_iban()
returns trigger language plpgsql volatile security definer set search_path = ''
as $f$
begin
  perform secoto_private.apporteur_siren_declare(new.account_id, nullif(new.siren, ''));
  return new;
end;
$f$;
drop trigger if exists trg_secoto_apporteur_siren_iban on public.partner_bank_accounts;
create trigger trg_secoto_apporteur_siren_iban after insert or update of siren on public.partner_bank_accounts
  for each row execute function secoto_private.trg_apporteur_siren_iban();

-- 3. Fonctions de l'apporteur -------------------------------------------------------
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
    'valide', v_p.valide_at is not null,
    'carnet', (select count(*) from public.broker_carriers c where c.broker_id = v_id),
    'inscrits', (select count(*) from public.broker_carriers c where c.broker_id = v_id and c.carrier_account_id is not null),
    'rattaches', (select count(*) from public.broker_carrier_links l where l.broker_id = v_id
                   and l.revoked_at is null and l.expires_at > now()));
end;
$f$;

-- Ajout : un contact retiré puis rajouté retrouve ses invitations passées.
do $p$
begin
  if position('broker_invitations' in pg_get_functiondef('public.secoto_apporteur_ajouter(jsonb)'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_apporteur_ajouter(jsonb)'::regprocedure,
      $a$    v_ajoutes := v_ajoutes + 1;$a$,
      $n$    update public.broker_carriers c
       set invite_count = h.n, invited_at = h.dernier
      from (select count(*)::int n, max(i.created_at) dernier from secoto_private.broker_invitations i
             where i.broker_id = v_id and i.destinataire in (v_tel, v_mail)) h
     where c.broker_id = v_id and h.n > 0
       and ((v_tel is not null and c.phone = v_tel) or (v_mail is not null and lower(c.email) = v_mail));
    v_ajoutes := v_ajoutes + 1;$n$);
  end if;
end $p$;

create or replace function public.secoto_apporteur_inviter(p_id uuid, p_canal text)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_id uuid := secoto_private.assert_broker();
  v_c public.broker_carriers%rowtype;
  v_nom text;
  v_contact text;
  v_lien text;
  v_texte text;
  v_dest text;
  v_inv uuid;
  v_max integer := least(greatest(coalesce((secoto_private.apporteurs_reglages() ->> 'invitations_jour_max')::int, 50), 0), 200);
begin
  if p_canal is null or p_canal not in ('sms', 'email', 'partage') then raise exception 'Canal inconnu.'; end if;
  -- 185 : un envoi à la fois par apporteur (pas de dépassement par appels simultanés).
  perform pg_advisory_xact_lock(hashtextextended('apporteur-invitation:' || v_id::text, 0));
  select * into v_c from public.broker_carriers c where c.id = p_id and c.broker_id = v_id for update;
  if not found then raise exception 'Transporteur introuvable dans votre carnet.'; end if;
  if v_c.carrier_account_id is not null then raise exception 'Ce transporteur a déjà rejoint SECOTO.'; end if;
  select coalesce(secoto_private.nom_sur(nullif(a.company_name, '')), secoto_private.nom_sur(a.full_name), 'Un apporteur d''affaires')
    into v_nom from public.accounts a where a.id = v_id;
  v_contact := coalesce(secoto_private.nom_sur(v_c.full_name), '');
  v_lien := 'https://app.secoto-transport.fr/?invitation_apporteur=' || v_c.invite_token;
  v_texte := format('SECOTO : %s vous invite a rejoindre SECOTO pour recevoir ses missions de transport de vehicules. Inscription gratuite : %s', v_nom, v_lien);

  if p_canal = 'partage' then
    return jsonb_build_object('lien', v_lien, 'texte', v_texte, 'canal', p_canal);
  end if;

  -- SMS / e-mail envoyés au nom de SECOTO : compte validé par l'admin.
  if not exists (select 1 from public.broker_profiles p where p.account_id = v_id and p.valide_at is not null) then
    raise exception 'Les SMS et e-mails SECOTO sont ouverts après validation de votre compte par l''Équipe SECOTO. En attendant, utilisez « Inviter depuis mon téléphone ».';
  end if;
  if p_canal = 'sms' then
    if v_c.phone is null then raise exception 'Pas de téléphone pour ce contact.'; end if;
    v_dest := secoto_private.mobile_fr(v_c.phone);
    if v_dest is null then
      raise exception 'SMS SECOTO seulement vers un mobile français (06 ou 07). Utilisez « Inviter depuis mon téléphone ».';
    end if;
  else
    if v_c.email is null then raise exception 'Pas d''e-mail pour ce contact.'; end if;
    v_dest := lower(v_c.email);
  end if;

  perform pg_advisory_xact_lock(hashtextextended('apporteur-destinataire:' || v_dest, 0));
  if (select count(*) from secoto_private.broker_invitations i where i.destinataire = v_dest) >= 3 then
    raise exception 'Ce contact a déjà reçu 3 invitations.';
  end if;
  if exists (select 1 from secoto_private.broker_invitations i
              where i.destinataire = v_dest and i.created_at > now() - interval '24 hours') then
    raise exception 'Invitation déjà envoyée aujourd''hui à ce contact.';
  end if;
  if (select count(*) from secoto_private.broker_invitations i
       where i.broker_id = v_id and i.created_at > now() - interval '24 hours') >= v_max then
    raise exception 'Limite de % invitations par jour atteinte.', v_max;
  end if;

  insert into secoto_private.broker_invitations(broker_id, broker_carrier_id, canal, destinataire)
  values (v_id, v_c.id, p_canal, v_dest) returning id into v_inv;

  if p_canal = 'sms' then
    insert into public.sms_outbox(account_id, to_phone, body, event_key, sms_type)
    values (null, v_dest, v_texte || ' STOP : [STOP CODE]', 'invitation-apporteur:' || v_inv::text, 'marketing')
    on conflict (event_key) do nothing;
  else
    insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
    values (null, v_dest, format('%s vous invite sur SECOTO', v_nom),
      format(E'Bonjour%s,\n\n%s vous invite à rejoindre SECOTO, la plateforme de mise en relation pour le transport de véhicules, pour recevoir ses missions.\n\nL''inscription est gratuite : %s\n\nVous recevrez aussi les missions du réseau SECOTO correspondant à votre activité.\n\nL''Équipe SECOTO',
             case when v_contact <> '' then ' ' || v_contact else '' end, v_nom, v_lien),
      'invitation-apporteur:' || v_inv::text)
    on conflict (event_key) do nothing;
  end if;

  update public.broker_carriers
     set invited_at = now(),
         invite_count = (select count(*) from secoto_private.broker_invitations i
                          where i.broker_id = v_id and i.destinataire in (v_c.phone, lower(v_c.email), v_dest)),
         updated_at = now()
   where id = v_c.id;
  return jsonb_build_object('lien', v_lien, 'texte', v_texte, 'canal', p_canal);
end;
$f$;

-- Invitation lue avant l'inscription : rien pour un apporteur suspendu.
create or replace function public.secoto_invitation_apporteur(p_token text)
returns jsonb language sql stable security definer set search_path = ''
as $f$
  select jsonb_build_object('apporteur', coalesce(secoto_private.nom_sur(nullif(a.company_name, ''), 80),
                                                  secoto_private.nom_sur(a.full_name, 80), 'Un apporteur d''affaires'),
                            'full_name', c.full_name, 'transport_type', c.transport_type)
    from public.broker_carriers c
    join public.accounts a on a.id = c.broker_id and a.deleted_at is null
    left join public.broker_profiles p on p.account_id = c.broker_id
   where c.invite_token = p_token and c.carrier_account_id is null and length(coalesce(p_token, '')) = 64
     and p.suspended_at is null;
$f$;

-- 4. Admin --------------------------------------------------------------------------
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
        'valide', p.valide_at is not null,
        'invitations_24h', (select count(*) from secoto_private.broker_invitations i
                             where i.broker_id = a.id and i.created_at > now() - interval '24 hours'),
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
    -- 185 : validation par l'admin (ouvre les SMS / e-mails SECOTO).
    valide_at = case when p_patch ? 'valide' then case when (p_patch ->> 'valide')::boolean then coalesce(valide_at, now()) end else valide_at end,
    valide_par = case when p_patch ? 'valide' then case when (p_patch ->> 'valide')::boolean then coalesce(valide_par, auth.uid()) end else valide_par end,
    updated_at = now()
  where account_id = p_id;
  perform secoto_private.audit('apporteur_maj', 'account', p_id::text, p_patch);
end;
$f$;

do $p$
begin
  if position('invitations_jour_max' in pg_get_functiondef('public.secoto_admin_apporteurs_reglages(jsonb)'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_admin_apporteurs_reglages(jsonb)'::regprocedure,
      $a$  if p_patch ? 'priority_window' then$a$,
      $n$  if p_patch ? 'invitations_jour_max' then
    if (p_patch ->> 'invitations_jour_max')::int not between 0 and 200 then raise exception 'Invitations par jour entre 0 et 200.'; end if;
    v := v || jsonb_build_object('invitations_jour_max', (p_patch ->> 'invitations_jour_max')::int);
  end if;
  if p_patch ? 'priority_window' then$n$);
  end if;
end $p$;

-- 5. Conditions : un apporteur peut accepter une nouvelle version -----------------
do $p$
begin
  if position('''broker''' in pg_get_functiondef('public.secoto_accept_terms(text,text,text)'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_accept_terms(text,text,text)'::regprocedure,
      $a$v_role not in ('client', 'transporter')$a$,
      $n$v_role not in ('client', 'transporter', 'broker')$n$);
  end if;
end $p$;

-- 6. Droits -------------------------------------------------------------------------
revoke all on function secoto_private.nom_sur(text, integer), secoto_private.mobile_fr(text),
  secoto_private.siren_deja_connu(text, uuid), secoto_private.transporteur_deja_connu(uuid, text, text, text),
  secoto_private.broker_link_actif(uuid), secoto_private.trg_apporteur_inscription(),
  secoto_private.apporteur_siren_declare(uuid, text), secoto_private.trg_apporteur_siren(),
  secoto_private.trg_apporteur_siren_iban()
  from public, anon, authenticated;
revoke all on function public.secoto_apporteur_profil(), public.secoto_apporteur_inviter(uuid, text),
  public.secoto_invitation_apporteur(text), public.secoto_admin_apporteurs(),
  public.secoto_admin_apporteur_maj(uuid, jsonb)
  from public, anon;
grant execute on function public.secoto_apporteur_profil(), public.secoto_apporteur_inviter(uuid, text),
  public.secoto_admin_apporteurs(), public.secoto_admin_apporteur_maj(uuid, jsonb)
  to authenticated;
grant execute on function public.secoto_invitation_apporteur(text) to anon, authenticated;
