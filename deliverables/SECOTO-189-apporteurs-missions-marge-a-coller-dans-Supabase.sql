-- 189 — Espace apporteur d'affaires complet.
--   1. Double activité : un transporteur peut aussi être apporteur (profil
--      apporteur validé par SECOTO), sans perdre ses missions de transporteur.
--   2. Documents : l'apporteur dépose son Kbis et son attestation d'assurance
--      RC pro (même système que les transporteurs). Sans ces deux pièces
--      validées par SECOTO, il ne peut ni attribuer ni créer de mission.
--   3. Missions : l'apporteur voit les missions en recherche de transporteur
--      et les attribue à un transporteur INSCRIT de son carnet, au prix qu'il
--      fixe (au plus la rémunération prévue). Sa marge = rémunération prévue
--      - prix donné à son transporteur ; SECOTO en garde 10 %.
--   4. Missions de l'apporteur : il crée un lien de réservation pour SON client,
--      à son prix. SECOTO garde sa commission (4 % du prix client par défaut)
--      + 10 % de la marge ; les frais de paiement sont pris sur la marge.
--      La mission est diffusée à tout le réseau ; l'apporteur peut aussi
--      l'attribuer lui-même à un transporteur de son carnet.
--   5. Répartition automatique : à la livraison, le transporteur reçoit sa
--      part et l'apporteur sa marge, chacun sur son compte Stripe (Connect),
--      sans passer par un virement manuel. SECOTO garde le reste.
-- SECOTO reste une plateforme de mise en relation. Rejouable.

-- ---------------------------------------------------------------------------
-- 0. Réglages (modifiables en base : app_settings['apporteurs']).
-- ---------------------------------------------------------------------------
create or replace function secoto_private.apporteurs_reglages()
returns jsonb language sql stable security definer set search_path = ''
as $f$
  select jsonb_build_object('commission_pct', 4, 'rattachement_jours', 90, 'rattachement_pct', 1,
                            'priority_window', false, 'priority_minutes', 0, 'invitations_jour_max', 50,
                            'part_secoto_marge_pct', 10, 'frais_paiement_pct', 1.5, 'frais_paiement_fixe_cents', 25)
         || coalesce((select s.value from public.app_settings s where s.key = 'apporteurs'), '{}'::jsonb);
$f$;

-- Petite aide de migration : remplace un passage d'une fonction existante.
-- Rien à faire si le nouveau texte y est déjà (migration rejouée).
create or replace function secoto_private.mig189_patch(p_fn regprocedure, p_old text, p_new text)
returns void language plpgsql set search_path = '' as $f$
declare v_d text := pg_get_functiondef(p_fn);
begin
  if position(p_new in v_d) > 0 then return; end if;
  if position(p_old in v_d) = 0 then
    raise exception '189 : passage introuvable dans %', p_fn;
  end if;
  execute replace(v_d, p_old, p_new);
end;
$f$;
revoke all on function secoto_private.mig189_patch(regprocedure, text, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. Double activité.
-- ---------------------------------------------------------------------------
create or replace function secoto_private.a_activite_apporteur(p_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select exists (
    select 1 from public.accounts a
     where a.id = p_id and a.deleted_at is null
       and (a.role::text = 'broker'
            or (a.role::text = 'transporter'
                and exists (select 1 from public.broker_profiles b
                             where b.account_id = a.id and b.valide_at is not null))));
$f$;
revoke all on function secoto_private.a_activite_apporteur(uuid) from public, anon, authenticated;

create or replace function secoto_private.assert_broker()
returns uuid language plpgsql stable security definer set search_path = ''
as $f$
declare v_id uuid := auth.uid(); v_susp timestamptz;
begin
  if v_id is null or not secoto_private.a_activite_apporteur(v_id) then
    raise exception using errcode = '42501', message = 'Espace réservé aux apporteurs d''affaires SECOTO.';
  end if;
  select p.suspended_at into v_susp from public.broker_profiles p where p.account_id = v_id;
  if v_susp is not null then
    raise exception using errcode = '42501', message = 'Votre espace apporteur est suspendu. Contactez l''Équipe SECOTO.';
  end if;
  return v_id;
end;
$f$;

-- ---------------------------------------------------------------------------
-- 2. Documents de l'apporteur (Kbis + assurance RC pro validés).
-- ---------------------------------------------------------------------------
create or replace function secoto_private.apporteur_documents_ok(p_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select (select count(distinct d.type) from public.documents d
           where d.account_id = p_id and d.doc_type is null and d.status = 'validated'
             and d.type in ('kbis_siren', 'assurance_rc_pro')
             and (d.valid_until is null or d.valid_until >= current_date)) = 2;
$f$;
revoke all on function secoto_private.apporteur_documents_ok(uuid) from public, anon, authenticated;

-- Apporteur validé par SECOTO, documents validés : il peut agir sur les missions.
create or replace function secoto_private.assert_apporteur_operationnel()
returns uuid language plpgsql stable security definer set search_path = ''
as $f$
declare v_id uuid := secoto_private.assert_broker(); v_valide timestamptz;
begin
  select p.valide_at into v_valide from public.broker_profiles p where p.account_id = v_id;
  if v_valide is null then
    raise exception using errcode = '42501', message = 'Votre espace apporteur est en cours de validation par SECOTO.';
  end if;
  if not secoto_private.apporteur_documents_ok(v_id) then
    raise exception using errcode = '42501',
      message = 'Ajoutez votre Kbis et votre attestation d''assurance RC pro dans « Mes documents » : SECOTO les valide avant votre première mission.';
  end if;
  return v_id;
end;
$f$;
revoke all on function secoto_private.assert_apporteur_operationnel() from public, anon, authenticated;

-- L'apporteur dépose ses pièces comme un transporteur.
select secoto_private.mig189_patch('public.secoto_register_transporter_document(text,text,text,text,bigint,uuid,timestamp with time zone)'::regprocedure,
  $a$secoto_private.account_role(v_user_id) <> 'transporter' then$a$,
  $n$secoto_private.account_role(v_user_id) not in ('transporter', 'broker') then  -- 189$n$);

-- Stockage : dossier privé <compte>/account/ ouvert aussi au rôle apporteur.
do $p$
declare r record; v_q text; v_c text;
  v_old constant text := $x$(secoto_private."current_role"() = 'transporter'::text)$x$;
  v_new constant text := $x$(secoto_private."current_role"() = ANY (ARRAY['transporter'::text, 'broker'::text]))$x$;
begin
  for r in select policyname, qual, with_check from pg_policies
            where schemaname = 'storage' and tablename = 'objects'
              and policyname in ('secoto_sensitive_insert_barrier', 'secoto_sensitive_read_barrier') loop
    v_q := replace(r.qual, v_old, v_new);
    v_c := replace(r.with_check, v_old, v_new);
    if v_q is distinct from r.qual then
      execute format('alter policy %I on storage.objects using (%s)', r.policyname, v_q);
    end if;
    if v_c is distinct from r.with_check then
      execute format('alter policy %I on storage.objects with check (%s)', r.policyname, v_c);
    end if;
  end loop;
end $p$;

-- ---------------------------------------------------------------------------
-- 3. Colonnes : qui a apporté la mission, et qui touche quoi.
-- ---------------------------------------------------------------------------
alter table public.transport_quotes
  add column if not exists broker_id uuid references public.accounts(id),
  add column if not exists broker_part_cents integer,
  add column if not exists broker_secoto_cents integer;

alter table public.transport_orders
  add column if not exists broker_id uuid references public.accounts(id),
  add column if not exists broker_propre boolean not null default false,
  add column if not exists broker_base_cents integer,
  add column if not exists broker_part_cents integer,
  add column if not exists broker_secoto_cents integer,
  add column if not exists broker_carrier_id uuid references public.accounts(id),
  add column if not exists broker_attribue_at timestamptz;
create index if not exists transport_orders_broker_idx on public.transport_orders(broker_id) where broker_id is not null;

-- Versement de la marge apporteur : une ligne « apporteur » par commande.
do $p$
declare v_nom text;
begin
  select c.conname into v_nom from pg_constraint c
   where c.conrelid = 'public.partner_payouts'::regclass and c.contype = 'c'
     and pg_get_constraintdef(c.oid) like '%kind%' and pg_get_constraintdef(c.oid) not like '%apporteur%';
  if v_nom is not null then
    execute format('alter table public.partner_payouts drop constraint %I', v_nom);
    alter table public.partner_payouts add constraint partner_payouts_kind_check
      check (kind = any (array['mission', 'late_cancel', 'frais', 'apporteur']));
  end if;
end $p$;
create unique index if not exists partner_payouts_apporteur_uidx on public.partner_payouts(order_id) where kind = 'apporteur';

-- ---------------------------------------------------------------------------
-- 4. Répartition (seule source de vérité ; l'écran l'affiche à l'identique).
-- ---------------------------------------------------------------------------
-- Course SECOTO attribuée par l'apporteur : marge = rémunération prévue - prix
-- donné au transporteur ; SECOTO en garde part_secoto_marge_pct (10 %).
create or replace function secoto_private.apporteur_repartition_course(p_base integer, p_transporteur integer)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare
  v_r jsonb := secoto_private.apporteurs_reglages();
  v_marge integer := greatest(coalesce(p_base, 0) - coalesce(p_transporteur, 0), 0);
  v_part integer := round(v_marge * coalesce((v_r ->> 'part_secoto_marge_pct')::numeric, 10) / 100.0);
begin
  return jsonb_build_object('marge_brute_cents', v_marge, 'part_secoto_marge_cents', v_part,
    'frais_cents', 0, 'commission_cents', 0,
    'part_secoto_cents', v_part, 'marge_apporteur_cents', v_marge - v_part);
end;
$f$;

-- Mission de l'apporteur : SECOTO garde sa commission (commission_pct du prix
-- client, ou le taux propre à l'apporteur) + 10 % de la marge ; les frais de
-- paiement sont pris sur la marge de l'apporteur.
create or replace function secoto_private.apporteur_repartition_propre(p_client integer, p_transporteur integer, p_broker uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare
  v_r jsonb := secoto_private.apporteurs_reglages();
  v_pct numeric := coalesce((select b.commission_pct from public.broker_profiles b where b.account_id = p_broker),
                            (v_r ->> 'commission_pct')::numeric, 4);
  v_comm integer := round(coalesce(p_client, 0) * v_pct / 100.0);
  v_frais integer := round(coalesce(p_client, 0) * coalesce((v_r ->> 'frais_paiement_pct')::numeric, 1.5) / 100.0)
                     + coalesce((v_r ->> 'frais_paiement_fixe_cents')::int, 25);
  v_brute integer := coalesce(p_client, 0) - coalesce(p_transporteur, 0) - v_comm;
  v_part integer := round(greatest(v_brute, 0) * coalesce((v_r ->> 'part_secoto_marge_pct')::numeric, 10) / 100.0);
begin
  return jsonb_build_object('commission_cents', v_comm, 'commission_pct', v_pct, 'frais_cents', v_frais,
    'marge_brute_cents', v_brute, 'part_secoto_marge_cents', v_part,
    'part_secoto_cents', v_comm + v_part, 'marge_apporteur_cents', v_brute - v_part - v_frais);
end;
$f$;
revoke all on function secoto_private.apporteur_repartition_course(integer, integer) from public, anon, authenticated;
revoke all on function secoto_private.apporteur_repartition_propre(integer, integer, uuid) from public, anon, authenticated;

create or replace function public.secoto_apporteur_repartition(p_order_id uuid, p_prix_client_cents integer, p_prix_transporteur_cents integer)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare v_me uuid := secoto_private.assert_broker(); v_o public.transport_orders%rowtype;
begin
  if p_order_id is null then
    return secoto_private.apporteur_repartition_propre(p_prix_client_cents, p_prix_transporteur_cents, v_me);
  end if;
  select * into v_o from public.transport_orders o where o.id = p_order_id;
  if not found or (v_o.broker_id is not null and v_o.broker_id <> v_me) then raise exception 'Mission introuvable.'; end if;
  return secoto_private.apporteur_repartition_course(coalesce(v_o.broker_base_cents, v_o.partner_pay_cents), p_prix_transporteur_cents);
end;
$f$;
revoke all on function public.secoto_apporteur_repartition(uuid, integer, integer) from public, anon;
grant execute on function public.secoto_apporteur_repartition(uuid, integer, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. Profil de l'apporteur (double activité, documents, réglages).
-- ---------------------------------------------------------------------------
create or replace function public.secoto_apporteur_profil()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare v_id uuid := secoto_private.assert_broker(); v_p public.broker_profiles%rowtype;
  v_r jsonb := secoto_private.apporteurs_reglages(); v_a public.accounts%rowtype;
begin
  select * into v_p from public.broker_profiles p where p.account_id = v_id;
  select * into v_a from public.accounts a where a.id = v_id;
  return jsonb_build_object(
    'plan', coalesce(v_p.plan, 'commission'),
    'commission_pct', coalesce(v_p.commission_pct, (v_r ->> 'commission_pct')::numeric),
    'part_secoto_marge_pct', (v_r ->> 'part_secoto_marge_pct')::numeric,
    'frais_paiement_pct', (v_r ->> 'frais_paiement_pct')::numeric,
    'frais_paiement_fixe_cents', (v_r ->> 'frais_paiement_fixe_cents')::int,
    'rattachement_jours', (v_r ->> 'rattachement_jours')::int,
    'rattachement_pct', (v_r ->> 'rattachement_pct')::numeric,
    'siret', v_p.siret,
    'cgu_accepted_at', v_p.cgu_accepted_at,
    'suspendu', v_p.suspended_at is not null,
    'valide', v_p.valide_at is not null,
    'est_transporteur', v_a.role::text = 'transporter',
    'paiements_actifs', coalesce(v_a.stripe_transfers_enabled, false),
    'documents_ok', secoto_private.apporteur_documents_ok(v_id),
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'type', d.type, 'status', d.status,
                    'file_name', d.file_name, 'created_at', d.created_at, 'valid_until', d.valid_until) order by d.created_at desc)
                   from public.documents d where d.account_id = v_id and d.doc_type is null), '[]'::jsonb),
    'carnet', (select count(*) from public.broker_carriers c where c.broker_id = v_id),
    'inscrits', (select count(*) from public.broker_carriers c where c.broker_id = v_id and c.carrier_account_id is not null),
    'rattaches', (select count(*) from public.broker_carrier_links l where l.broker_id = v_id
                   and l.revoked_at is null and l.expires_at > now()));
end;
$f$;

-- Transporteurs INSCRITS de son carnet (et lui-même s'il est transporteur).
create or replace function public.secoto_apporteur_transporteurs()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare v_me uuid := secoto_private.assert_broker();
begin
  return coalesce((
    select jsonb_agg(t order by t ->> 'moi' desc, t ->> 'nom')
      from (
        select distinct on (a.id) jsonb_build_object(
          'id', a.id, 'moi', a.id = v_me,
          'nom', coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), c.full_name),
          'contact', c.full_name, 'telephone', a.phone,
          'type', a.transporter_type, 'verifie', coalesce(a.is_verified, false) and a.status::text = 'active',
          'paiements_actifs', coalesce(a.stripe_transfers_enabled, false)) t
          from public.accounts a
          left join public.broker_carriers c on c.carrier_account_id = a.id and c.broker_id = v_me
         where a.deleted_at is null and a.role::text = 'transporter'
           and (c.id is not null or a.id = v_me)
         order by a.id
      ) x), '[]'::jsonb);
end;
$f$;
revoke all on function public.secoto_apporteur_transporteurs() from public, anon;
grant execute on function public.secoto_apporteur_transporteurs() to authenticated;

-- ---------------------------------------------------------------------------
-- 6. Missions visibles par l'apporteur.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_apporteur_missions()
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
declare v_me uuid := secoto_private.assert_broker();
begin
  return jsonb_build_object(
    'disponibles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'ref', o.public_ref, 'mode', o.mode, 'propre', o.broker_id = v_me,
        'depart', q.pickup ->> 'city', 'depart_cp', q.pickup ->> 'postcode',
        'arrivee', q.delivery ->> 'city', 'arrivee_cp', q.delivery ->> 'postcode',
        'pickup_at', o.pickup_at,
        'vehicule', coalesce(q.vehicle ->> 'model', ''), 'gabarit', q.vehicle ->> 'gabarit',
        'roulant', coalesce((q.vehicle ->> 'rolling')::boolean, true),
        'remuneration_cents', coalesce(o.broker_base_cents, o.partner_pay_cents),
        'paiement_garanti', coalesce(p.status = 'paid' or p.empreinte_statut = 'ok', false)) order by o.pickup_at)
        from public.transport_orders o
        join public.transport_quotes q on q.id = o.quote_id
        left join public.payments p on p.id = o.payment_id
       where o.status = 'searching_partner'
         and (o.broker_id is null or o.broker_id = v_me)
         and coalesce(o.mode_reglement, '') <> 'especes'
         and coalesce(o.payment_circuit, '') <> 'direct'), '[]'::jsonb),
    'miennes', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', o.id, 'ref', o.public_ref, 'statut', o.status, 'mode', o.mode, 'propre', o.broker_propre,
        'depart', q.pickup ->> 'city', 'arrivee', q.delivery ->> 'city', 'pickup_at', o.pickup_at,
        'vehicule', coalesce(q.vehicle ->> 'model', ''),
        'prix_client_cents', case when o.broker_propre then o.client_price_cents end,
        'transporteur_cents', o.partner_pay_cents,
        'marge_apporteur_cents', o.broker_part_cents,
        'part_secoto_cents', o.broker_secoto_cents,
        'transporteur', (select coalesce(nullif(a.company_name, ''), a.full_name) from public.accounts a
                          where a.id = o.assigned_partner_id),
        'versement', (select pp.status from public.partner_payouts pp where pp.order_id = o.id and pp.kind = 'apporteur'))
        order by o.created_at desc)
        from public.transport_orders o join public.transport_quotes q on q.id = o.quote_id
       where o.broker_id = v_me), '[]'::jsonb),
    'liens', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', q.id, 'depart', q.pickup ->> 'city', 'arrivee', q.delivery ->> 'city', 'pickup_at', q.pickup_at,
        'prix_client_cents', q.client_price_cents, 'transporteur_cents', q.partner_pay_cents,
        'marge_apporteur_cents', q.broker_part_cents, 'valable_jusqu_au', q.valid_until,
        'statut', q.status) order by q.created_at desc)
        from public.transport_quotes q
       where q.broker_id = v_me and q.created_at > now() - interval '30 days'
         and not exists (select 1 from public.transport_orders o where o.quote_id = q.id)), '[]'::jsonb));
end;
$f$;
revoke all on function public.secoto_apporteur_missions() from public, anon;
grant execute on function public.secoto_apporteur_missions() to authenticated;

-- ---------------------------------------------------------------------------
-- 7. Attribuer une mission à un transporteur de son carnet.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_apporteur_attribuer(p_order_id uuid, p_transporteur_id uuid, p_prix_transporteur_cents integer)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare
  v_me uuid := secoto_private.assert_apporteur_operationnel();
  v_o public.transport_orders%rowtype;
  v_base integer; v_t integer; v_rep jsonb; v_offer uuid; v_res jsonb;
begin
  select * into v_o from public.transport_orders o where o.id = p_order_id for update;
  if not found then raise exception 'Mission introuvable.'; end if;
  if v_o.status <> 'searching_partner' then raise exception 'Cette mission n''est plus disponible.'; end if;
  if v_o.broker_id is not null and v_o.broker_id <> v_me then raise exception 'Cette mission est gérée par un autre apporteur.'; end if;
  if coalesce(v_o.mode_reglement, '') = 'especes' or coalesce(v_o.payment_circuit, '') = 'direct' then
    raise exception 'Cette mission ne peut pas être attribuée par un apporteur (règlement direct au transporteur).';
  end if;
  if p_transporteur_id is distinct from v_me and not exists (
       select 1 from public.broker_carriers c where c.broker_id = v_me and c.carrier_account_id = p_transporteur_id) then
    raise exception 'Ce transporteur n''est pas inscrit dans votre carnet. Ajoutez-le et invitez-le à s''inscrire sur SECOTO.';
  end if;

  if p_transporteur_id = v_me and not v_o.broker_propre then
    raise exception 'Pour faire cette mission vous-même, acceptez-la depuis votre espace transporteur.';
  end if;

  if v_o.broker_propre then
    v_t := v_o.partner_pay_cents;  -- prix fixé à la création de sa mission
  else
    v_base := coalesce(v_o.broker_base_cents, v_o.partner_pay_cents);
    v_t := p_prix_transporteur_cents;
    if v_t is null or v_t < 100 or v_t > v_base then
      raise exception 'Prix transporteur invalide : entre 1 € et %.', secoto_private.reglement_eur(v_base);
    end if;
    v_rep := secoto_private.apporteur_repartition_course(v_base, v_t);
    update public.transport_orders
       set broker_id = v_me, broker_base_cents = v_base,
           broker_part_cents = (v_rep ->> 'marge_apporteur_cents')::int,
           broker_secoto_cents = (v_rep ->> 'part_secoto_cents')::int
     where id = p_order_id;
  end if;
  update public.transport_orders set broker_carrier_id = p_transporteur_id, broker_attribue_at = now() where id = p_order_id;

  -- Une proposition au transporteur choisi, à son prix, puis le circuit habituel
  -- (paiement garanti -> attribution ; sinon il attend la garantie du client).
  insert into public.transport_offers(order_id, partner_id, round, status, partner_pay_cents, expires_at)
  values (p_order_id, p_transporteur_id, v_o.dispatch_round, 'sent', v_t, now() + interval '2 hours')
  on conflict (order_id, partner_id, round) do update
     set status = 'sent', partner_pay_cents = excluded.partner_pay_cents, expires_at = excluded.expires_at
  returning id into v_offer;

  v_res := secoto_private.od_try_accept(p_order_id, v_offer, p_transporteur_id);
  if coalesce(v_res ->> 'result', '') not in ('confirmed', 'disponible') then
    raise exception '%', case v_res ->> 'result'
      when 'not_eligible' then 'Ce transporteur ne peut pas prendre cette mission : compte non vérifié par SECOTO, type de transport différent, documents expirés ou part SECOTO en retard.'
      when 'pending_capture' then 'Paiement du client en cours de vérification : réessayez dans quelques minutes.'
      when 'payment_account_required' then 'Ce transporteur doit d''abord activer ses paiements.'
      else 'Cette mission n''est plus disponible.' end;
  end if;

  if p_transporteur_id <> v_me then
    perform secoto_private.notify_event(p_transporteur_id, 'order_update', 'Mission attribuée par votre apporteur',
      format('Mission %s : %s, rémunération %s. Retrouvez-la dans vos missions.', v_o.public_ref,
        (select coalesce(q.pickup ->> 'city', '') || ' → ' || coalesce(q.delivery ->> 'city', '')
           from public.transport_quotes q where q.id = v_o.quote_id),
        secoto_private.reglement_eur(v_t)),
      v_o.mission_id, 'offre', 'apporteur-attribution:' || p_order_id::text || ':' || p_transporteur_id::text, p_order_id);
  end if;
  perform secoto_private.audit('apporteur_attribution', 'transport_order', p_order_id::text,
    jsonb_build_object('apporteur', v_me, 'transporteur', p_transporteur_id, 'prix_cents', v_t, 'resultat', v_res ->> 'result'));
  return jsonb_build_object('result', v_res ->> 'result', 'transporteur_cents', v_t,
    'marge_apporteur_cents', (select o.broker_part_cents from public.transport_orders o where o.id = p_order_id));
end;
$f$;
revoke all on function public.secoto_apporteur_attribuer(uuid, uuid, integer) from public, anon;
grant execute on function public.secoto_apporteur_attribuer(uuid, uuid, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- 8. Mission de l'apporteur : lien de réservation pour SON client.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_apporteur_creer_lien(
  p_payload jsonb, p_route jsonb, p_prix_client_cents integer, p_prix_transporteur_cents integer,
  p_telephone text default null, p_email text default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare
  v_me uuid := secoto_private.assert_apporteur_operationnel();
  v_rep jsonb; v_json jsonb; v_id uuid; v_q public.transport_quotes%rowtype;
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_tel text := nullif(regexp_replace(coalesce(p_telephone, ''), '[^0-9+]', '', 'g'), '');
  v_mail text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_marge integer;
begin
  if v_mail is not null and v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Adresse e-mail invalide.'; end if;
  if p_prix_client_cents is null or p_prix_client_cents < 1000 or p_prix_client_cents > 5000000 then
    raise exception 'Prix client invalide (entre 10 € et 50 000 €).';
  end if;
  if p_prix_transporteur_cents is null or p_prix_transporteur_cents < 100 or p_prix_transporteur_cents >= p_prix_client_cents then
    raise exception 'Le prix du transporteur doit être inférieur au prix client.';
  end if;
  v_rep := secoto_private.apporteur_repartition_propre(p_prix_client_cents, p_prix_transporteur_cents, v_me);
  v_marge := (v_rep ->> 'marge_apporteur_cents')::int;
  if v_marge < 0 then
    raise exception 'Prix trop bas : après la part SECOTO (%) et les frais de paiement (%), votre marge serait négative.',
      secoto_private.reglement_eur((v_rep ->> 'part_secoto_cents')::int), secoto_private.reglement_eur((v_rep ->> 'frais_cents')::int);
  end if;

  v_json := public.secoto_quote_create(null, p_payload, p_route);
  v_id := (v_json ->> 'id')::uuid;
  update public.transport_quotes set
    anon_token = v_token,
    anon_ip_hash = 'apporteur-lien:' || v_me::text,
    utm_source = 'apporteur', utm_medium = 'apporteur',
    contact_phone = coalesce(v_tel, contact_phone),
    contact_email = coalesce(v_mail, contact_email),
    contact_at = case when v_tel is not null or v_mail is not null then now() else contact_at end,
    admin_note = nullif(left(btrim(coalesce(p_note, '')), 1000), ''),
    status = 'manual_priced',
    client_price_cents = p_prix_client_cents,
    partner_pay_cents = p_prix_transporteur_cents,
    margin_cents = p_prix_client_cents - p_prix_transporteur_cents,
    collect_cents = p_prix_client_cents,
    transport_direct_cents = 0,
    breakdown = coalesce(breakdown, '{}'::jsonb) || jsonb_build_object('lines', jsonb_build_array(
      jsonb_build_object('label', 'Transport de véhicule (mise en relation SECOTO)', 'eur', p_prix_client_cents / 100.0))),
    priced_by = v_me,
    broker_id = v_me,
    broker_part_cents = v_marge,
    broker_secoto_cents = (v_rep ->> 'part_secoto_cents')::int,
    valid_until = greatest(coalesce(valid_until, now()), least(now() + interval '7 days', greatest(pickup_at, now() + interval '1 hour'))),
    updated_at = now()
  where id = v_id returning * into v_q;

  perform secoto_private.audit('apporteur_lien', 'transport_quote', v_id::text,
    jsonb_build_object('apporteur', v_me, 'prix_cents', p_prix_client_cents, 'transporteur_cents', p_prix_transporteur_cents));
  return jsonb_build_object(
    'quote_id', v_id,
    'url', 'https://app.secoto-transport.fr/?reprendre=' || v_token || '&prix=' || p_prix_client_cents
           || '&trajet=' || secoto_private.url_encode(coalesce(v_q.pickup ->> 'city', '') || ' → ' || coalesce(v_q.delivery ->> 'city', '')),
    'prix_cents', p_prix_client_cents, 'transporteur_cents', p_prix_transporteur_cents,
    'repartition', v_rep, 'valable_jusqu_au', v_q.valid_until);
end;
$f$;
revoke all on function public.secoto_apporteur_creer_lien(jsonb, jsonb, integer, integer, text, text, text) from public, anon;
grant execute on function public.secoto_apporteur_creer_lien(jsonb, jsonb, integer, integer, text, text, text) to authenticated;

-- La commande reprend l'apporteur de son devis.
create or replace function secoto_private.trg_order_apporteur_devis()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare v_q public.transport_quotes%rowtype;
begin
  if new.broker_id is null and new.quote_id is not null then
    select * into v_q from public.transport_quotes q where q.id = new.quote_id;
    if v_q.broker_id is not null then
      new.broker_id := v_q.broker_id;
      new.broker_propre := true;
      new.broker_base_cents := v_q.partner_pay_cents;
      new.broker_part_cents := v_q.broker_part_cents;
      new.broker_secoto_cents := v_q.broker_secoto_cents;
    end if;
  end if;
  return new;
end;
$f$;
drop trigger if exists trg_order_apporteur_devis on public.transport_orders;
create trigger trg_order_apporteur_devis before insert on public.transport_orders
  for each row execute function secoto_private.trg_order_apporteur_devis();

-- ---------------------------------------------------------------------------
-- 9. Notifications de l'apporteur et versement automatique de sa marge.
-- ---------------------------------------------------------------------------
create or replace function secoto_private.trg_order_apporteur_suivi()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare v_trajet text; v_droit boolean;
begin
  if new.broker_id is null then return new; end if;
  select coalesce(q.pickup ->> 'city', '') || ' → ' || coalesce(q.delivery ->> 'city', '') into v_trajet
    from public.transport_quotes q where q.id = new.quote_id;

  if tg_op = 'INSERT' then
    perform secoto_private.notify_event(new.broker_id, 'order_update', 'Votre client a réservé',
      format('Mission %s (%s) : votre client a réservé. Elle est diffusée aux transporteurs ; vous pouvez aussi l''attribuer à un transporteur de votre carnet.', new.public_ref, v_trajet),
      null, 'offre', 'apporteur-reservation:' || new.id::text, new.id);
    return new;
  end if;

  if new.status = 'partner_confirmed' and old.status is distinct from 'partner_confirmed' then
    perform secoto_private.notify_event(new.broker_id, 'order_update', 'Mission attribuée',
      format('Mission %s (%s) attribuée à %s.', new.public_ref, v_trajet,
        coalesce((select coalesce(nullif(a.company_name, ''), a.full_name) from public.accounts a where a.id = new.assigned_partner_id), 'un transporteur')),
      new.mission_id, 'offre', 'apporteur-attribuee:' || new.id::text, new.id);
  end if;

  -- Marge versée seulement si la mission est la sienne, ou si c'est son
  -- transporteur qui l'a réalisée.
  v_droit := new.broker_propre or new.assigned_partner_id = new.broker_carrier_id;
  if new.status = 'delivered' and old.status is distinct from 'delivered'
     and v_droit and coalesce(new.broker_part_cents, 0) > 0 then
    insert into public.partner_payouts(order_id, partner_id, amount_cents, due_at, mode, kind)
    values (new.id, new.broker_id, new.broker_part_cents,
            now() + make_interval(hours => secoto_private.policy_num('payout_delay_hours', 48)::int), new.mode, 'apporteur')
    on conflict (order_id) where kind = 'apporteur' do nothing;
    perform secoto_private.notify_event(new.broker_id, 'payment', 'Votre marge est en route',
      format('Mission %s livrée : votre marge de %s est versée sous 48 heures sur votre compte de paiement.',
        new.public_ref, secoto_private.reglement_eur(new.broker_part_cents)),
      new.mission_id, 'paiement', 'apporteur-marge:' || new.id::text, new.id);
  end if;
  return new;
end;
$f$;
drop trigger if exists trg_order_apporteur_suivi on public.transport_orders;
create trigger trg_order_apporteur_suivi after insert or update of status on public.transport_orders
  for each row execute function secoto_private.trg_order_apporteur_suivi();

-- Mission retirée à son transporteur (republiée) : l'attribution de l'apporteur tombe.
create or replace function secoto_private.trg_order_apporteur_republiee()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  if new.status = 'searching_partner' and old.status in ('partner_confirmed', 'partner_locked')
     and new.broker_carrier_id is not null and not new.broker_propre then
    new.partner_pay_cents := coalesce(new.broker_base_cents, new.partner_pay_cents);
    new.broker_id := null; new.broker_part_cents := null; new.broker_secoto_cents := null;
    new.broker_carrier_id := null; new.broker_attribue_at := null; new.broker_base_cents := null;
  end if;
  return new;
end;
$f$;
drop trigger if exists trg_order_apporteur_republiee on public.transport_orders;
create trigger trg_order_apporteur_republiee before update of status on public.transport_orders
  for each row execute function secoto_private.trg_order_apporteur_republiee();

-- ---------------------------------------------------------------------------
-- 10. Administration.
-- ---------------------------------------------------------------------------
-- La liste des apporteurs inclut les transporteurs qui ont aussi l'activité.
select secoto_private.mig189_patch('public.secoto_admin_apporteurs()'::regprocedure,
  $a$where a.role = 'broker' and a.deleted_at is null$a$,
  $n$where (a.role = 'broker' or p.account_id is not null) and a.deleted_at is null$n$);
select secoto_private.mig189_patch('public.secoto_admin_apporteurs()'::regprocedure,
  $a$'valide', p.valide_at is not null,$a$,
  $n$'valide', p.valide_at is not null, 'documents_ok', secoto_private.apporteur_documents_ok(a.id),
        'est_transporteur', a.role::text = 'transporter', 'paiements_actifs', coalesce(a.stripe_transfers_enabled, false),$n$);

create or replace function public.secoto_admin_apporteur_details(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = ''
as $f$
begin
  perform secoto_private.assert_admin();
  return jsonb_build_object(
    'documents', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'type', d.type, 'status', d.status,
        'file_name', d.file_name, 'file_path', d.file_path, 'created_at', d.created_at, 'valid_until', d.valid_until)
        order by d.created_at desc) from public.documents d where d.account_id = p_id and d.doc_type is null), '[]'::jsonb),
    'missions', coalesce((select jsonb_agg(jsonb_build_object('ref', o.public_ref, 'statut', o.status, 'propre', o.broker_propre,
        'prix_client_cents', o.client_price_cents, 'transporteur_cents', o.partner_pay_cents,
        'marge_apporteur_cents', o.broker_part_cents, 'part_secoto_cents', o.broker_secoto_cents,
        'transporteur', (select coalesce(nullif(a.company_name, ''), a.full_name) from public.accounts a where a.id = o.assigned_partner_id))
        order by o.created_at desc) from public.transport_orders o where o.broker_id = p_id), '[]'::jsonb),
    'versements', coalesce((select jsonb_agg(jsonb_build_object('id', pp.id, 'montant_cents', pp.amount_cents, 'statut', pp.status,
        'echeance', pp.due_at, 'ref', (select o.public_ref from public.transport_orders o where o.id = pp.order_id),
        'erreur', pp.last_error) order by pp.created_at desc)
        from public.partner_payouts pp where pp.partner_id = p_id and pp.kind = 'apporteur'), '[]'::jsonb));
end;
$f$;
revoke all on function public.secoto_admin_apporteur_details(uuid) from public, anon;
grant execute on function public.secoto_admin_apporteur_details(uuid) to authenticated;

-- Donner (ou retirer) l'activité apporteur à un transporteur existant.
create or replace function public.secoto_admin_apporteur_activer(p_email text, p_actif boolean default true)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_a public.accounts%rowtype;
begin
  perform secoto_private.assert_admin();
  select * into v_a from public.accounts a where lower(a.email) = lower(btrim(coalesce(p_email, ''))) and a.deleted_at is null;
  if not found then raise exception 'Aucun compte avec cet e-mail.'; end if;
  if v_a.role::text not in ('transporter', 'broker') then raise exception 'Seul un transporteur peut recevoir l''activité apporteur.'; end if;
  if p_actif then
    insert into public.broker_profiles(account_id, valide_at, valide_par)
    values (v_a.id, now(), auth.uid())
    on conflict (account_id) do update
       set valide_at = coalesce(public.broker_profiles.valide_at, now()),
           valide_par = coalesce(public.broker_profiles.valide_par, auth.uid()),
           suspended_at = null, suspended_reason = null, updated_at = now();
  else
    update public.broker_profiles set suspended_at = now(), suspended_reason = 'Activité retirée par SECOTO', updated_at = now()
     where account_id = v_a.id;
  end if;
  perform secoto_private.audit('apporteur_activite', 'account', v_a.id::text, jsonb_build_object('actif', p_actif));
  return jsonb_build_object('id', v_a.id, 'nom', coalesce(nullif(v_a.company_name, ''), v_a.full_name), 'actif', p_actif);
end;
$f$;
revoke all on function public.secoto_admin_apporteur_activer(text, boolean) from public, anon;
grant execute on function public.secoto_admin_apporteur_activer(text, boolean) to authenticated;
