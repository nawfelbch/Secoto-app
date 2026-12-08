-- ============================================================================
-- SECOTO 172 — Empreinte bancaire au moment où le transporteur est validé
-- ----------------------------------------------------------------------------
-- Décision de Nawfal du 08/12/2026 (impayé CMD-2026-09A329A5 : carte vide
-- découverte APRÈS la livraison).
--
-- Règle :
--  · Réservation : rien ne change, 0 € prélevé, la carte est enregistrée.
--  · Transporteur validé (commande « partner_confirmed ») :
--      carte, virement, espèces -> le montant total est RÉSERVÉ sur la carte
--        enregistrée (autorisation Stripe, capture manuelle), sans débit.
--        Une réservation carte ne vit que 7 jours : si l'enlèvement est loin,
--        elle est faite 5 jours avant la date d'enlèvement.
--      Klarna -> le client valide son paiement Klarna, lui aussi en simple
--        réservation : rien n'est encaissé avant la livraison.
--  · Enlèvement : bloqué tant que le montant n'est pas réservé
--    (« Paiement en attente : ne chargez pas le véhicule »).
--  · Livraison : la réservation est encaissée (carte, Klarna) ; pour le
--    virement et les espèces, elle reste la garantie et n'est encaissée que si
--    le règlement n'arrive pas ; sinon elle est levée.
--  · Annulation : la réservation est levée, rien n'est débité.
--
-- Interrupteur : app_settings.reglement_arrivee.empreinte_active (1 par défaut,
-- 0 = ancien fonctionnement). Les commandes déjà confirmées avant cette
-- migration ne sont pas concernées. Migration rejouable.
-- ============================================================================

-- 1. Colonnes ----------------------------------------------------------------
alter table public.payments add column if not exists empreinte_statut text;
alter table public.payments add column if not exists empreinte_due_at timestamptz;
alter table public.payments add column if not exists empreinte_intent_id text;
alter table public.payments add column if not exists empreinte_expire_at timestamptz;
alter table public.payments add column if not exists empreinte_tentatives integer not null default 0;
alter table public.payments add column if not exists empreinte_tente_at timestamptz;
alter table public.payments add column if not exists empreinte_erreur text;
alter table public.payments add column if not exists empreinte_ok_at timestamptz;
alter table public.payments add column if not exists empreinte_client_session_id text;
alter table public.payments add column if not exists empreinte_client_intent_id text;
alter table public.payments add column if not exists empreinte_ancien_intent_id text;

alter table public.payments drop constraint if exists payments_empreinte_statut_check;
alter table public.payments add constraint payments_empreinte_statut_check check (
  empreinte_statut is null or empreinte_statut in (
    'a_faire',        -- réservation automatique à faire (carte enregistrée)
    'attente_client', -- le client doit valider (Klarna, ou carte refusée)
    'ok',             -- montant réservé
    'a_lever',        -- réservation à annuler chez Stripe
    'levee',          -- réservation annulée, rien débité
    'encaissee',      -- réservation encaissée à la livraison
    'expiree',        -- réservation expirée (encaissement de secours par carte)
    'dispensee',      -- dispense accordée par SECOTO
    'annulee'         -- commande annulée avant toute réservation
  ));

create index if not exists payments_empreinte_due_idx on public.payments (empreinte_due_at)
  where empreinte_statut in ('a_faire', 'ok', 'a_lever');

-- 2. Transporteur validé : programmer la réservation --------------------------
create or replace function secoto_private.trg_empreinte_programmer()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare
  v_payment public.payments%rowtype;
  v_due timestamptz;
  v_montant text;
begin
  if new.status <> 'partner_confirmed' or old.status = 'partner_confirmed' then return new; end if;
  if secoto_private.reglement_num('empreinte_active', 1) <> 1 then return new; end if;
  select * into v_payment from public.payments p where p.id = new.payment_id for update;
  if not found or not coalesce(v_payment.debit_a_livraison, false)
     or v_payment.status not in ('requires_capture', 'capture_failed')
     or v_payment.empreinte_statut is not null then
    return new;
  end if;
  v_montant := secoto_private.reglement_eur(v_payment.amount_cents);

  if new.mode_reglement = 'klarna' then
    update public.payments set empreinte_statut = 'attente_client', empreinte_due_at = now(), updated_at = now()
     where id = v_payment.id;
    perform secoto_private.notify_event(new.account_id, 'payment', 'Transporteur confirmé : validez Klarna',
      format('Commande %s : un transporteur est confirmé. Validez maintenant votre paiement Klarna de %s depuis votre commande. Rien n''est débité avant la livraison de votre véhicule.',
        new.public_ref, v_montant),
      new.mission_id, 'courses', 'od-empreinte-klarna:' || new.id::text, new.id);
  else
    -- Une réservation carte dure 7 jours : 5 jours avant l'enlèvement au plus tôt.
    v_due := greatest(now(), coalesce(new.pickup_at, now()) - interval '5 days');
    update public.payments set empreinte_statut = 'a_faire', empreinte_due_at = v_due, updated_at = now()
     where id = v_payment.id;
    perform secoto_private.notify_event(new.account_id, 'payment', 'Transporteur confirmé',
      format(case when v_due > now() + interval '1 hour'
               then 'Commande %s : le %s, %s seront réservés sur votre carte, sans être débités. Ils ne seront prélevés qu''une fois votre véhicule livré.'
               else 'Commande %s : %3$s vont être réservés sur votre carte, sans être débités. Ils ne seront prélevés qu''une fois votre véhicule livré.' end,
        new.public_ref, to_char(v_due at time zone 'Europe/Paris', 'DD/MM'), v_montant),
      new.mission_id, 'courses', 'od-empreinte-annonce:' || new.id::text, new.id);
  end if;
  return new;
end;
$f$;
revoke all on function secoto_private.trg_empreinte_programmer() from public, anon, authenticated;

drop trigger if exists trg_secoto_empreinte_programmer on public.transport_orders;
create trigger trg_secoto_empreinte_programmer
  after update of status on public.transport_orders
  for each row execute function secoto_private.trg_empreinte_programmer();

-- 3. Annulation de la commande : lever la réservation -------------------------
create or replace function secoto_private.trg_empreinte_annulation()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  if new.status <> 'cancelled' or old.status = 'cancelled' then return new; end if;
  update public.payments
     set empreinte_statut = case when empreinte_statut = 'ok' then 'a_lever' else 'annulee' end,
         updated_at = now()
   where id = new.payment_id and empreinte_statut in ('a_faire', 'attente_client', 'ok');
  return new;
end;
$f$;
revoke all on function secoto_private.trg_empreinte_annulation() from public, anon, authenticated;

drop trigger if exists trg_secoto_empreinte_annulation on public.transport_orders;
create trigger trg_secoto_empreinte_annulation
  after update of status on public.transport_orders
  for each row execute function secoto_private.trg_empreinte_annulation();

-- 4. Paiement réglé autrement (espèces reçues, virement, autre carte) :
--    la réservation est levée ; réglé PAR la réservation : « encaissée ».
create or replace function secoto_private.trg_empreinte_suivi_paiement()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  if new.empreinte_statut is distinct from 'ok' then return new; end if;
  if new.status = 'paid' and old.status is distinct from 'paid' then
    new.empreinte_statut := case when new.provider_intent_id = new.empreinte_intent_id then 'encaissee' else 'a_lever' end;
  elsif new.status in ('cancelled', 'refunded') and old.status is distinct from new.status then
    new.empreinte_statut := 'a_lever';
  elsif new.especes_statut = 'recu' and old.especes_statut is distinct from 'recu' then
    new.empreinte_statut := 'a_lever';
  end if;
  return new;
end;
$f$;
revoke all on function secoto_private.trg_empreinte_suivi_paiement() from public, anon, authenticated;

drop trigger if exists trg_secoto_empreinte_suivi_paiement on public.payments;
create trigger trg_secoto_empreinte_suivi_paiement
  before update of status, especes_statut on public.payments
  for each row execute function secoto_private.trg_empreinte_suivi_paiement();

-- 5. Enlèvement bloqué tant que le paiement n'est pas garanti -----------------
create or replace function secoto_private.empreinte_bloquante(p_mission_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select exists (
    select 1 from public.transport_orders o
      join public.payments p on p.id = o.payment_id
     where o.mission_id = p_mission_id
       and o.status in ('partner_confirmed', 'picked_up')
       and p.status <> 'paid'
       and p.empreinte_statut in ('a_faire', 'attente_client')
  );
$f$;
revoke all on function secoto_private.empreinte_bloquante(uuid) from public, anon, authenticated;

create or replace function secoto_private.trg_empreinte_enlevement()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  if new.event_type::text = 'pickup_inspection' and secoto_private.empreinte_bloquante(new.mission_id) then
    raise exception 'Paiement du client pas encore garanti : ne chargez pas le véhicule. SECOTO est prévenu et revient vers vous ; réessayez dans quelques minutes.';
  end if;
  return new;
end;
$f$;
revoke all on function secoto_private.trg_empreinte_enlevement() from public, anon, authenticated;

drop trigger if exists trg_secoto_empreinte_enlevement on public.mission_tracking_events;
create trigger trg_secoto_empreinte_enlevement
  before insert on public.mission_tracking_events
  for each row execute function secoto_private.trg_empreinte_enlevement();

-- 6. Maintenance : réservations à faire / à renouveler / à lever ---------------
create or replace function public.secoto_empreintes_a_traiter(p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_rows jsonb;
begin
  with dus as (
    select p.id,
           case when p.empreinte_statut = 'a_lever' then 'lever'
                when p.empreinte_statut = 'ok' then 'renouveler'
                else 'reserver' end as action
      from public.payments p
      join public.transport_orders o on o.id = p.order_id
     where (
             (p.empreinte_statut = 'a_faire' and p.empreinte_due_at <= now()
              and o.status in ('partner_confirmed', 'picked_up') and p.status <> 'paid'
              and p.empreinte_tentatives < 3 and p.saved_payment_method_id is not null)
          or (p.empreinte_statut = 'ok' and p.empreinte_expire_at is not null
              and p.empreinte_expire_at < now() + interval '12 hours'
              and o.status in ('partner_confirmed', 'picked_up') and p.status <> 'paid'
              and p.empreinte_tentatives < 3 and p.saved_payment_method_id is not null)
          or (p.empreinte_statut = 'a_lever')
           )
       and (p.empreinte_tente_at is null or p.empreinte_tente_at < now() - interval '15 minutes')
     order by p.empreinte_due_at nulls first
     limit greatest(coalesce(p_limit, 20), 1)
     for update of p skip locked
  ), pris as (
    update public.payments p set empreinte_tente_at = now(), updated_at = now()
      from dus where p.id = dus.id returning p.*, dus.action
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'action', pr.action, 'payment_id', pr.id, 'order_id', o.id, 'public_ref', o.public_ref,
      'amount_cents', pr.amount_cents, 'currency', coalesce(pr.currency, 'eur'),
      'customer_id', a.stripe_customer_id, 'payment_method_id', pr.saved_payment_method_id,
      'empreinte_intent_id', pr.empreinte_intent_id, 'tentative', pr.empreinte_tentatives,
      'client_intent_id', pr.empreinte_client_intent_id, 'client_session_id', pr.empreinte_client_session_id)), '[]'::jsonb)
    into v_rows
    from pris pr join public.transport_orders o on o.id = pr.order_id
    join public.accounts a on a.id = pr.account_id;
  return v_rows;
end;
$f$;
revoke all on function public.secoto_empreintes_a_traiter(integer) from public, anon, authenticated;
grant execute on function public.secoto_empreintes_a_traiter(integer) to service_role;

-- Résultat d'une réservation (maintenance ou webhook). Idempotent.
create or replace function public.secoto_empreinte_resultat(
  p_payment_id uuid, p_resultat text, p_intent_id text, p_expire_at timestamptz, p_error text)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare
  v_payment public.payments%rowtype;
  v_order public.transport_orders%rowtype;
  v_montant text;
  v_ancien text;
begin
  select * into v_payment from public.payments p where p.id = p_payment_id for update;
  if not found or v_payment.empreinte_statut is null then return jsonb_build_object('result', 'ignored'); end if;
  select * into v_order from public.transport_orders o where o.id = v_payment.order_id;
  v_montant := secoto_private.reglement_eur(v_payment.amount_cents);

  if p_resultat = 'ok' then
    if v_payment.status = 'paid' or v_order.status = 'cancelled' then
      -- Réglé ou annulé entre-temps : cette réservation est levée tout de suite
      -- par l'appelant ; à défaut, la maintenance la lèvera.
      if v_payment.empreinte_statut in ('a_faire', 'attente_client', 'annulee') then
        update public.payments set empreinte_statut = 'a_lever', empreinte_intent_id = p_intent_id, updated_at = now()
         where id = p_payment_id;
      end if;
      return jsonb_build_object('result', 'a_lever', 'lever_intent_id', p_intent_id);
    end if;
    if v_payment.empreinte_statut = 'ok' and v_payment.empreinte_intent_id = p_intent_id then
      return jsonb_build_object('result', 'ok');
    end if;
    -- Renouvellement (ou seconde réservation) : l'ancienne est à lever par l'appelant.
    v_ancien := case when v_payment.empreinte_statut = 'ok' then v_payment.empreinte_intent_id end;
    update public.payments
       set empreinte_ancien_intent_id = coalesce(v_ancien, empreinte_ancien_intent_id),
           empreinte_statut = 'ok', empreinte_intent_id = p_intent_id,
           -- Date limite d'encaissement lue chez Stripe (null : pas de renouvellement automatique).
           empreinte_expire_at = p_expire_at,
           empreinte_ok_at = coalesce(empreinte_ok_at, now()), empreinte_erreur = null,
           empreinte_tentatives = 0, updated_at = now()
     where id = p_payment_id;
    if v_ancien is not null then
      return jsonb_build_object('result', 'ok', 'lever_intent_id', v_ancien);
    end if;
    perform secoto_private.notify_event(v_order.account_id, 'payment', 'Montant réservé',
      format('Commande %s : %s sont réservés sur votre moyen de paiement, sans être débités. Ils ne seront prélevés qu''une fois votre véhicule livré.', v_order.public_ref, v_montant),
      v_order.mission_id, 'courses', 'od-empreinte-ok:' || v_order.id::text, v_order.id);
    perform secoto_private.notify_event(v_order.assigned_partner_id, 'payment', 'Paiement garanti',
      format('Commande %s : le paiement du client est garanti. Vous pouvez charger le véhicule le jour prévu.', v_order.public_ref),
      v_order.mission_id, 'assigned', 'od-empreinte-ok-partenaire:' || v_order.id::text, v_order.id);
    return jsonb_build_object('result', 'ok');

  elsif p_resultat in ('refuse', 'action') then
    if v_payment.empreinte_statut = 'ok' then
      -- Renouvellement refusé : l'ancienne réservation reste valable jusqu'à son terme.
      update public.payments set empreinte_tentatives = empreinte_tentatives + 1,
             empreinte_erreur = left(coalesce(p_error, p_resultat), 300), updated_at = now()
       where id = p_payment_id;
      return jsonb_build_object('result', 'ok_ancienne');
    end if;
    update public.payments set empreinte_statut = 'attente_client',
           empreinte_tentatives = empreinte_tentatives + 1,
           empreinte_erreur = left(coalesce(p_error, p_resultat), 300), updated_at = now()
     where id = p_payment_id returning * into v_payment;
    perform secoto_private.notify_event(v_order.account_id, 'payment_failed', 'Paiement à garantir',
      format(case when p_resultat = 'action'
               then 'Commande %s : votre banque demande une validation pour réserver %s (rien n''est débité avant la livraison). Ouvrez votre commande et touchez « Garantir mon paiement ».'
               else 'Commande %s : votre carte n''a pas pu réserver %s (rien n''est débité avant la livraison). Ouvrez votre commande et touchez « Garantir mon paiement » (autre carte ou Klarna) : le transporteur attend cette garantie pour charger votre véhicule.' end,
        v_order.public_ref, v_montant),
      v_order.mission_id, 'courses', 'od-empreinte-refus:' || v_order.id::text || ':' || v_payment.empreinte_tentatives, v_order.id);
    perform secoto_private.notify_event(v_order.assigned_partner_id, 'payment', 'Paiement en attente',
      format('Commande %s : le paiement du client n''est pas encore garanti. Ne chargez pas le véhicule avant la notification « Paiement garanti ». SECOTO s''en occupe.', v_order.public_ref),
      v_order.mission_id, 'assigned', 'od-empreinte-refus-partenaire:' || v_order.id::text, v_order.id);
    perform secoto_private.notify_admins_event('payment_failed', 'Empreinte bancaire refusée',
      format('%s · %s · %s', v_order.public_ref, v_montant, coalesce(p_error, p_resultat)),
      'requests', 'od-empreinte-refus-admin:' || v_order.id::text || ':' || v_payment.empreinte_tentatives, v_order.id);
    return jsonb_build_object('result', 'attente_client');

  elsif p_resultat = 'levee' then
    update public.payments
       set empreinte_statut = case when empreinte_statut in ('a_lever', 'ok') and coalesce(empreinte_intent_id, '') = coalesce(p_intent_id, empreinte_intent_id, '')
                                   then 'levee' else empreinte_statut end,
           empreinte_ancien_intent_id = case when empreinte_ancien_intent_id = p_intent_id then null else empreinte_ancien_intent_id end,
           updated_at = now()
     where id = p_payment_id;
    return jsonb_build_object('result', 'levee');

  elsif p_resultat = 'expiree' then
    update public.payments set empreinte_statut = 'expiree', updated_at = now()
     where id = p_payment_id and empreinte_statut = 'ok' and empreinte_intent_id = p_intent_id;
    return jsonb_build_object('result', 'expiree');
  end if;
  -- Réseau, Stripe indisponible : nouvel essai dans 15 minutes.
  return jsonb_build_object('result', 'retry');
end;
$f$;
revoke all on function public.secoto_empreinte_resultat(uuid, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.secoto_empreinte_resultat(uuid, text, text, timestamptz, text) to service_role;

-- 7. Livraison : la réservation passe en tête ----------------------------------
--    Carte et Klarna réservés : encaissement tout de suite (plus de délai
--    Klarna de 24 h). Virement et espèces : la réservation reste la garantie.
create or replace function secoto_private.trg_empreinte_livraison()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare v_payment public.payments%rowtype;
begin
  if new.status <> 'delivered' or old.status = 'delivered' then return new; end if;
  select * into v_payment from public.payments p where p.id = new.payment_id for update;
  if not found or v_payment.empreinte_statut is distinct from 'ok'
     or v_payment.status not in ('requires_capture', 'capture_failed') then return new; end if;
  if new.mode_reglement in ('carte', 'klarna') or new.mode_reglement is null then
    update public.payments set reglement_echeance = now(), updated_at = now() where id = v_payment.id;
  end if;
  return new;
end;
$f$;
revoke all on function secoto_private.trg_empreinte_livraison() from public, anon, authenticated;

-- Nommé pour passer APRÈS trg_secoto_reglement_livraison (ordre alphabétique).
drop trigger if exists trg_secoto_reglement_livraison_zempreinte on public.transport_orders;
create trigger trg_secoto_reglement_livraison_zempreinte
  after update of status on public.transport_orders
  for each row execute function secoto_private.trg_empreinte_livraison();

-- Prélèvement à la livraison : la ligne transmet la réservation à encaisser.
create or replace function public.secoto_reglements_a_debiter(p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_rows jsonb;
begin
  with dus as (
    select p.id from public.payments p
      join public.transport_orders o on o.id = p.order_id
     where p.debit_a_livraison and p.status in ('requires_capture', 'capture_failed')
       and o.status = 'delivered'
       and p.reglement_echeance is not null and p.reglement_echeance <= now()
       and p.reglement_tentatives < secoto_private.reglement_num('tentatives_carte_max', 3)
       and (p.reglement_debit_tente_at is null or p.reglement_debit_tente_at < now() - interval '15 minutes')
       and (o.mode_reglement is distinct from 'especes' or p.especes_statut = 'non_recu')
       and (not p.virement_direct or p.especes_statut = 'non_recu')  -- 164
       and (p.saved_payment_method_id is not null or p.empreinte_statut = 'ok')  -- 172
     order by p.reglement_echeance
     limit greatest(coalesce(p_limit, 20), 1)
     for update of p skip locked
  ), pris as (
    update public.payments p set reglement_debit_tente_at = now(), updated_at = now()
      from dus where p.id = dus.id returning p.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'payment_id', pr.id, 'order_id', o.id, 'public_ref', o.public_ref,
      'amount_cents', pr.amount_cents, 'currency', coalesce(pr.currency, 'eur'),
      'customer_id', a.stripe_customer_id, 'payment_method_id', pr.saved_payment_method_id,
      'provider_intent_id', pr.provider_intent_id, 'tentative', pr.reglement_tentatives,
      'mode_reglement', o.mode_reglement, 'purpose', pr.purpose,
      -- 104 : paiement ouvert par le client, à fermer avant tout prélèvement.
      'client_intent_id', pr.reglement_client_intent_id,
      'client_session_id', pr.reglement_client_session_id,
      -- 172 : réservation à encaisser en priorité.
      'empreinte_intent_id', case when pr.empreinte_statut = 'ok' then pr.empreinte_intent_id end)), '[]'::jsonb)
    into v_rows
    from pris pr join public.transport_orders o on o.id = pr.order_id
    join public.accounts a on a.id = pr.account_id;
  return v_rows;
end;
$function$;

-- 8. Client et transporteur : état de la garantie -----------------------------
create or replace function public.secoto_mes_empreintes()
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_user uuid := secoto_private.assert_authenticated();
begin
  return coalesce((
    select jsonb_object_agg(o.id::text, jsonb_build_object(
      'statut', p.empreinte_statut, 'due_at', p.empreinte_due_at,
      'montant_cents', p.amount_cents, 'mode_reglement', o.mode_reglement,
      'a_garantir', p.empreinte_statut = 'attente_client' and o.status in ('partner_confirmed', 'picked_up') and p.status <> 'paid'))
      from public.transport_orders o join public.payments p on p.id = o.payment_id
     where o.account_id = v_user and p.empreinte_statut is not null
       and o.status in ('partner_confirmed', 'picked_up', 'delivered')), '{}'::jsonb);
end;
$f$;
revoke all on function public.secoto_mes_empreintes() from public, anon;
grant execute on function public.secoto_mes_empreintes() to authenticated;

create or replace function public.secoto_missions_garanties()
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_user uuid := secoto_private.assert_authenticated();
begin
  return coalesce((
    select jsonb_object_agg(o.mission_id::text,
      case when p.status = 'paid' or p.empreinte_statut in ('ok', 'encaissee', 'dispensee') then 'garanti'
           when p.empreinte_statut in ('a_faire', 'attente_client') then 'en_attente'
           else 'non_concerne' end)
      from public.transport_orders o join public.payments p on p.id = o.payment_id
     where o.assigned_partner_id = v_user and o.mission_id is not null
       and p.empreinte_statut is not null
       and o.status in ('partner_confirmed', 'picked_up')), '{}'::jsonb);
end;
$f$;
revoke all on function public.secoto_missions_garanties() from public, anon;
grant execute on function public.secoto_missions_garanties() to authenticated;

-- Dispense accordée par SECOTO (client connu, paiement réglé autrement…).
create or replace function public.secoto_admin_empreinte_dispenser(p_order_id uuid, p_motif text)
returns jsonb language plpgsql security definer set search_path = ''
as $f$
declare v_payment_id uuid;
begin
  perform secoto_private.assert_admin();
  if coalesce(trim(p_motif), '') = '' then raise exception 'Indiquez le motif de la dispense.'; end if;
  update public.payments p set empreinte_statut = 'dispensee', updated_at = now()
    from public.transport_orders o
   where o.id = p_order_id and p.id = o.payment_id and p.empreinte_statut in ('a_faire', 'attente_client')
  returning p.id into v_payment_id;
  if v_payment_id is null then raise exception 'Aucune garantie en attente sur cette commande.'; end if;
  perform secoto_private.audit('empreinte_dispensee', 'transport_order', p_order_id::text,
    jsonb_build_object('payment_id', v_payment_id, 'motif', left(p_motif, 300)));
  return jsonb_build_object('result', 'dispensee');
end;
$f$;
revoke all on function public.secoto_admin_empreinte_dispenser(uuid, text) from public, anon;
grant execute on function public.secoto_admin_empreinte_dispenser(uuid, text) to authenticated;

-- 9. Interrupteur (actif par défaut) -------------------------------------------
update public.app_settings
   set value = value || jsonb_build_object('empreinte_active', 1)
 where key = 'reglement_arrivee' and not (value ? 'empreinte_active');
