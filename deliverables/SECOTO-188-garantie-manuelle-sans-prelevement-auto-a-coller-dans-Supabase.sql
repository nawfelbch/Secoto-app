-- 188 — Garantie de paiement manuelle (16/12/2026, appliquée en production le jour même).
-- Décision de Nawfal : plus aucune tentative automatique sur la carte d'un client
-- (réservation, renouvellement, débit à la livraison sans réservation), pour ne pas
-- accumuler les refus bancaires. Le client garantit lui-même son paiement
-- (« Garantir mon paiement ») ; il est prévenu par l'application ET par e-mail.
-- Restent automatiques : l'encaissement d'un montant que le client a lui-même
-- réservé, et la libération d'une réservation.
-- Rejouable.

-- 1. Tentative de débit unique autorisée par l'admin (« lance le prélèvement »).
create table if not exists secoto_private.debit_manuel_autorise(
  payment_id uuid primary key references public.payments(id) on delete cascade,
  autorise_at timestamptz not null default now(),
  expire_at timestamptz not null default now() + interval '1 hour');
revoke all on secoto_private.debit_manuel_autorise from public, anon, authenticated;

-- 2. Réservations : plus d'essai hors session. Le client est invité à garantir.
CREATE OR REPLACE FUNCTION public.secoto_empreintes_a_traiter(p_limit integer DEFAULT 20)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare v_rows jsonb; r record;
begin
  for r in
    select p.id, o.id as order_id, o.public_ref, o.account_id, o.assigned_partner_id, o.mission_id, p.amount_cents
      from public.payments p join public.transport_orders o on o.id = p.order_id
     where p.empreinte_statut = 'a_faire' and p.empreinte_due_at <= now()
       and o.status in ('partner_confirmed', 'picked_up') and p.status <> 'paid'
     for update of p skip locked
  loop
    update public.payments set empreinte_statut = 'attente_client', empreinte_erreur = 'garantie_manuelle', updated_at = now() where id = r.id;
    perform secoto_private.notify_event(r.account_id, 'payment', 'Paiement à garantir',
      format('Commande %s : un transporteur est confirmé. Ouvrez votre commande et touchez « Garantir mon paiement » : %s seront seulement réservés sur votre carte, et débités uniquement après la livraison.', r.public_ref, secoto_private.reglement_eur(r.amount_cents)),
      r.mission_id, 'courses', 'od-garantie-manuelle:' || r.order_id::text, r.order_id);
    perform secoto_private.notify_event(r.assigned_partner_id, 'payment', 'Paiement en attente',
      format('Commande %s : le paiement du client n''est pas encore garanti. Ne chargez pas le véhicule avant la notification « Paiement garanti ».', r.public_ref),
      r.mission_id, 'assigned', 'od-garantie-manuelle-partenaire:' || r.order_id::text, r.order_id);
  end loop;

  -- Seules les levées (libérer un montant réservé) restent automatiques.
  with dus as (
    select p.id, 'lever'::text as action
      from public.payments p
     where p.empreinte_statut = 'a_lever'
       and (p.empreinte_tente_at is null or p.empreinte_tente_at < now() - interval '15 minutes')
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
$function$;

-- 3. Livraison : encaissement d'une réservation seulement (ou tentative autorisée).
CREATE OR REPLACE FUNCTION public.secoto_reglements_a_debiter(p_limit integer DEFAULT 20)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare v_rows jsonb;
begin
  with dus as (
    select p.id from public.payments p
      join public.transport_orders o on o.id = p.order_id
     where p.debit_a_livraison and p.status in ('requires_capture', 'capture_failed')
       and o.status = 'delivered'
       and p.reglement_echeance is not null and p.reglement_echeance <= now()
       and (p.reglement_tentatives < secoto_private.reglement_num('tentatives_carte_max', 3)
            or exists (select 1 from secoto_private.debit_manuel_autorise dm0 where dm0.payment_id = p.id and dm0.expire_at > now()))
       and (p.reglement_debit_tente_at is null or p.reglement_debit_tente_at < now() - interval '15 minutes')
       and (o.mode_reglement is distinct from 'especes' or p.especes_statut = 'non_recu')
       and (not p.virement_direct or p.especes_statut = 'non_recu')
       and (p.empreinte_statut = 'ok'
            or exists (select 1 from secoto_private.debit_manuel_autorise dm where dm.payment_id = p.id and dm.expire_at > now()))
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
      'client_intent_id', pr.reglement_client_intent_id,
      'client_session_id', pr.reglement_client_session_id,
      'empreinte_intent_id', case when pr.empreinte_statut = 'ok' then pr.empreinte_intent_id end,
      -- Débit hors session permis uniquement après autorisation de l'admin.
      'debit_autorise', exists (select 1 from secoto_private.debit_manuel_autorise dm where dm.payment_id = pr.id and dm.expire_at > now()))), '[]'::jsonb)
    into v_rows
    from pris pr join public.transport_orders o on o.id = pr.order_id
    join public.accounts a on a.id = pr.account_id;
  return v_rows;
end;
$function$;

-- 4. Garantie tombée (expirée ou levée) sans paiement : chargement et livraison bloqués.
CREATE OR REPLACE FUNCTION secoto_private.empreinte_bloquante(p_mission_id uuid)
 RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $function$
  select exists (
    select 1 from public.transport_orders o
      join public.payments p on p.id = o.payment_id
     where o.mission_id = p_mission_id
       and o.status in ('partner_confirmed', 'picked_up')
       and p.status <> 'paid'
       and (p.empreinte_statut in ('a_faire', 'attente_client')
            or (p.empreinte_statut in ('expiree', 'levee')
                and not coalesce(p.virement_direct, false)
                and o.mode_reglement is distinct from 'especes'))
  );
$function$;

-- 5. Alerte quand une garantie tombe : transporteur, client, admins.
create or replace function secoto_private.trg_empreinte_tombee() returns trigger
language plpgsql security definer set search_path to '' as $f$
declare o public.transport_orders%rowtype;
begin
  if new.empreinte_statut in ('expiree','levee') and old.empreinte_statut = 'ok' and new.status <> 'paid' then
    select * into o from public.transport_orders where id = new.order_id;
    if found and o.status in ('partner_confirmed','picked_up') and not coalesce(new.virement_direct,false) then
      perform secoto_private.notify_event(o.assigned_partner_id, 'payment', 'Paiement plus garanti',
        format('Commande %s : le montant réservé sur la carte du client a expiré. Ne chargez pas et ne livrez pas le véhicule avant la notification « Paiement garanti ». SECOTO s''en occupe.', o.public_ref),
        o.mission_id, 'assigned', 'od-empreinte-tombee-partenaire:' || o.id::text || ':' || now()::date::text, o.id);
      perform secoto_private.notify_event(o.account_id, 'payment_failed', 'Paiement à garantir de nouveau',
        format('Commande %s : le montant réservé sur votre carte a expiré. Ouvrez votre commande et touchez « Garantir mon paiement » pour que votre transport puisse avoir lieu.', o.public_ref),
        o.mission_id, 'courses', 'od-empreinte-tombee:' || o.id::text || ':' || now()::date::text, o.id);
      perform secoto_private.notify_admins_event('payment_failed', 'Garantie de paiement tombée',
        format('%s · %s · le transporteur est prévenu de ne pas charger', o.public_ref, secoto_private.reglement_eur(new.amount_cents)),
        'requests', 'od-empreinte-tombee-admin:' || o.id::text || ':' || now()::date::text, o.id);
    end if;
  end if;
  return new;
end $f$;

drop trigger if exists trg_empreinte_tombee on public.payments;
create trigger trg_empreinte_tombee after update of empreinte_statut on public.payments
for each row execute function secoto_private.trg_empreinte_tombee();

-- 6. E-mail « URGENT — Garantissez votre paiement » en plus de la notification.
create or replace function secoto_private.trg_notif_garantie_mail() returns trigger
language plpgsql security definer set search_path to '' as $f$
declare v_email text; v_role text; v_ref text; v_txt text;
begin
  if new.title not in ('Paiement à garantir', 'Paiement à garantir de nouveau', 'Transporteur disponible : garantissez votre paiement') then
    return new;
  end if;
  select a.email, a.role into v_email, v_role from public.accounts a where a.id = new.account_id;
  if v_email is null or v_role <> 'client' then return new; end if;
  select o.public_ref into v_ref from public.transport_orders o where o.id = new.ref_id;
  v_txt := coalesce(new.body, new.message, '');
  insert into public.email_outbox(account_id, to_email, subject, body_text, mission_id, event_key)
  values (new.account_id, v_email,
    'URGENT — Garantissez votre paiement' || coalesce(' (commande ' || v_ref || ')', ''),
    'Bonjour,' || E'\n\n' || v_txt || E'\n\n' ||
    'Pour garantir votre paiement : ouvrez l''application SECOTO (https://app.secoto-transport.fr) › Mes commandes › « Garantir mon paiement ».' || E'\n\n' ||
    'Le montant est seulement réservé sur votre carte : il n''est débité qu''après la livraison de votre véhicule. Tant que votre paiement n''est pas garanti, le transporteur ne peut pas prendre en charge votre véhicule.' || E'\n\n' ||
    'Une question ? Répondez à cet e-mail ou appelez-nous au 07 83 27 82 31.' || E'\n\n' ||
    'L''Équipe SECOTO',
    new.mission_id, 'mail-' || coalesce(new.event_key, new.id::text))
  on conflict (event_key) do nothing;
  return new;
end $f$;

drop trigger if exists trg_notif_garantie_mail on public.notifications;
create trigger trg_notif_garantie_mail after insert on public.notifications
for each row execute function secoto_private.trg_notif_garantie_mail();

-- 7. Course annulée sans paiement du client : aucun versement dû au transporteur.
--    (Un paiement encaissé, par ex. des frais d'annulation, garde son versement.)
create or replace function secoto_private.trg_payout_course_annulee() returns trigger
language plpgsql security definer set search_path to '' as $f$
begin
  if tg_table_name = 'transport_orders' then
    if new.status = 'cancelled' and old.status is distinct from 'cancelled' then
      update public.partner_payouts x set status = 'cancelled'
       where x.order_id = new.id and x.status in ('to_pay', 'failed')
         and not exists (select 1 from public.payments p where p.id = new.payment_id and p.status = 'paid');
    end if;
  elsif tg_table_name = 'partner_payouts' then
    if new.status in ('to_pay', 'failed') and exists (
         select 1 from public.transport_orders o
          left join public.payments p on p.id = o.payment_id
          where o.id = new.order_id and o.status = 'cancelled' and coalesce(p.status, '') <> 'paid') then
      new.status := 'cancelled';
    end if;
  end if;
  return new;
end $f$;

drop trigger if exists trg_payout_course_annulee on public.transport_orders;
create trigger trg_payout_course_annulee after update of status on public.transport_orders
for each row execute function secoto_private.trg_payout_course_annulee();
drop trigger if exists trg_payout_course_annulee_ins on public.partner_payouts;
create trigger trg_payout_course_annulee_ins before insert or update of status on public.partner_payouts
for each row execute function secoto_private.trg_payout_course_annulee();
