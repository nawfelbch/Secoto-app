-- ============================================================================
-- SECOTO 186 — Apporteurs : conservation, horaires des SMS, désinscription
-- ----------------------------------------------------------------------------
-- Suite de l'audit 185 (décisions de Nawfal, 11/12/2026) :
--  1. Contacts jamais inscrits effacés 12 mois après leur ajout ou leur
--     dernière invitation ; journal des invitations effacé après 12 mois
--     (secoto_private.apporteurs_purger, appelée par le tick 151).
--  2. SMS de prospection (type « marketing » : invitations apporteurs et
--     invitations admin) envoyés seulement du lundi au samedi, de 9 h à 20 h
--     (heure de Paris), hors jours fériés. En dehors, ils attendent le créneau
--     suivant (4 jours au plus). Les SMS de service ne changent pas.
--  3. Lien « ne plus recevoir d'invitations » dans l'e-mail : le refus vaut
--     pour tous les apporteurs. Seule une empreinte (SHA-256) de l'adresse ou
--     du numéro est gardée.
-- Rejouable. Aucun prix ni paiement modifié.
-- ============================================================================

-- 1. Refus et lien de désinscription -------------------------------------------
create table if not exists secoto_private.invitations_refus (
  cle        text primary key,          -- SHA-256 du numéro ou de l'e-mail
  created_at timestamptz not null default now()
);
alter table secoto_private.invitations_refus enable row level security;
revoke all on table secoto_private.invitations_refus from public, anon, authenticated;

alter table secoto_private.broker_invitations
  add column if not exists desinscription_token text
  default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));
create unique index if not exists broker_invitations_desinscription_idx
  on secoto_private.broker_invitations(desinscription_token);

create or replace function secoto_private.cle_refus(p text)
returns text language sql immutable set search_path = ''
as $f$
  select case when nullif(btrim(coalesce(p, '')), '') is null then null
              else encode(sha256(convert_to(lower(btrim(p)), 'UTF8')), 'hex') end;
$f$;

create or replace function public.secoto_invitation_refuser(p_token text)
returns boolean language plpgsql volatile security definer set search_path = ''
as $f$
declare v_dest text;
begin
  if p_token is null or p_token !~ '^[0-9a-f]{64}$' then return false; end if;
  select i.destinataire into v_dest from secoto_private.broker_invitations i where i.desinscription_token = p_token;
  if v_dest is null then return false; end if;
  insert into secoto_private.invitations_refus(cle) values (secoto_private.cle_refus(v_dest))
  on conflict (cle) do nothing;
  return true;
end;
$f$;

-- 2. Invitation (reprise de la 185 + refus + lien dans l'e-mail) ---------------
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
  v_tok text;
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
  -- 186 : un contact qui a refusé les invitations n'en reçoit plus, de personne.
  if exists (select 1 from secoto_private.invitations_refus r
              where r.cle in (secoto_private.cle_refus(secoto_private.mobile_fr(v_c.phone)),
                              secoto_private.cle_refus(secoto_private.tel_propre(v_c.phone)),
                              secoto_private.cle_refus(lower(v_c.email)))) then
    raise exception 'Ce contact a demandé à ne plus recevoir d''invitations SECOTO.';
  end if;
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
  values (v_id, v_c.id, p_canal, v_dest) returning id, desinscription_token into v_inv, v_tok;

  if p_canal = 'sms' then
    insert into public.sms_outbox(account_id, to_phone, body, event_key, sms_type)
    values (null, v_dest, v_texte || ' STOP : [STOP CODE]', 'invitation-apporteur:' || v_inv::text, 'marketing')
    on conflict (event_key) do nothing;
  else
    insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
    values (null, v_dest, format('%s vous invite sur SECOTO', v_nom),
      format(E'Bonjour%s,\n\n%s vous invite à rejoindre SECOTO, la plateforme de mise en relation pour le transport de véhicules, pour recevoir ses missions.\n\nL''inscription est gratuite : %s\n\nVous recevrez aussi les missions du réseau SECOTO correspondant à votre activité.\n\nL''Équipe SECOTO\n\n—\nVous recevez ce message car %s vous a ajouté à son carnet de transporteurs sur SECOTO. Pour ne plus recevoir aucune invitation SECOTO : %s',
             case when v_contact <> '' then ' ' || v_contact else '' end, v_nom, v_lien,
             v_nom, 'https://app.secoto-transport.fr/?desinscription_invitation=' || v_tok),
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


-- 3. Créneau des SMS de prospection ----------------------------------------------
create or replace function secoto_private.jour_ferie_fr(p_jour date)
returns boolean language plpgsql immutable set search_path = ''
as $f$
declare
  y integer := extract(year from p_jour)::int;
  a integer; b integer; c integer; d integer; e integer; f integer; g integer;
  h integer; i integer; k integer; l integer; m integer; mois integer; jour integer;
  paques date;
begin
  if to_char(p_jour, 'MM-DD') in ('01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25') then
    return true;
  end if;
  -- Dimanche de Pâques (algorithme grégorien anonyme).
  a := y % 19; b := y / 100; c := y % 100; d := b / 4; e := b % 4;
  f := (b + 8) / 25; g := (b - f + 1) / 3; h := (19 * a + b - d - g + 15) % 30;
  i := c / 4; k := c % 4; l := (32 + 2 * e + 2 * i - h - k) % 7;
  m := (a + 11 * h + 22 * l) / 451;
  mois := (h + l - 7 * m + 114) / 31; jour := ((h + l - 7 * m + 114) % 31) + 1;
  paques := make_date(y, mois, jour);
  return p_jour in (paques + 1, paques + 39, paques + 50);  -- lundi de Pâques, Ascension, lundi de Pentecôte
end;
$f$;

create or replace function secoto_private.creneau_prospection(p_at timestamptz default now())
returns boolean language sql stable set search_path = ''
as $f$
  select extract(isodow from l) between 1 and 6
     and extract(hour from l) >= 9 and extract(hour from l) < 20
     and not secoto_private.jour_ferie_fr(l::date)
    from (select p_at at time zone 'Europe/Paris' l) x;
$f$;

create or replace function public.secoto_sms_a_envoyer(p_limit integer default 20)
returns setof public.sms_outbox
language plpgsql security definer set search_path = ''
as $f$
begin
  -- SMS de service : abandonnés après 12 h. Prospection : après 4 jours (ils
  -- peuvent attendre un week-end ou un jour férié).
  update public.sms_outbox set status = 'skipped', error = 'trop ancien'
   where status = 'pending'
     and ((sms_type is distinct from 'marketing' and created_at < now() - interval '12 hours')
       or (sms_type = 'marketing' and created_at < now() - interval '4 days'));
  return query
    update public.sms_outbox s set status = 'sending'
     where s.id in (select o.id from public.sms_outbox o
                     where o.status = 'pending'
                       and (o.sms_type is distinct from 'marketing' or secoto_private.creneau_prospection(now()))
                     order by o.created_at
                     limit greatest(1, least(coalesce(p_limit, 20), 100)) for update skip locked)
    returning s.*;
end;
$f$;

-- 4. Conservation : 12 mois --------------------------------------------------------
create or replace function secoto_private.apporteurs_purger()
returns integer language plpgsql volatile security definer set search_path = ''
as $f$
declare v_n integer; v_m integer;
begin
  delete from secoto_private.broker_invitations i where i.created_at < now() - interval '12 months';
  get diagnostics v_m = row_count;
  delete from public.broker_carriers c
   where c.carrier_account_id is null
     and c.created_at < now() - interval '12 months'
     and coalesce(c.invited_at, c.created_at) < now() - interval '12 months';
  get diagnostics v_n = row_count;
  return v_n + v_m;
end;
$f$;

do $p$
begin
  if position('apporteurs_purger' in pg_get_functiondef('public.secoto_automatisation_tick()'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_automatisation_tick()'::regprocedure,
      $a$perform secoto_private.purger_rappels();$a$,
      $n$perform secoto_private.purger_rappels(); perform secoto_private.apporteurs_purger();  -- 186$n$);
  end if;
end;
$p$;

-- 5. Droits ------------------------------------------------------------------------
revoke all on function secoto_private.cle_refus(text), secoto_private.jour_ferie_fr(date),
  secoto_private.creneau_prospection(timestamptz), secoto_private.apporteurs_purger()
  from public, anon, authenticated;
revoke all on function public.secoto_invitation_refuser(text), public.secoto_sms_a_envoyer(integer),
  public.secoto_apporteur_inviter(uuid, text) from public, anon, authenticated;
grant execute on function public.secoto_invitation_refuser(text) to anon, authenticated;
grant execute on function public.secoto_sms_a_envoyer(integer) to service_role;
grant execute on function public.secoto_apporteur_inviter(uuid, text) to authenticated;
