-- ============================================================================
-- SECOTO 190 — Mission d'apporteur : si le transporteur n'a pas activé ses
-- paiements, sa part est versée à l'apporteur.
--
-- Règle (décision de Nawfal, 16/12/2026) : sur une mission que l'apporteur
-- attribue à un transporteur de son carnet, ou sur sa propre mission, SECOTO
-- ne garde que sa commission et sa part de marge. Si le transporteur n'a pas
-- de compte de paiement actif au moment du versement, sa part part sur le
-- compte de l'apporteur, qui le règle lui-même.
--
-- Le versement garde le transporteur comme bénéficiaire prévu (partner_id) ;
-- verse_a_id enregistre le compte réellement payé. Une fois fixé, il ne
-- change plus (même clé d'idempotence Stripe, même destination).
--
-- Reprend aussi la dispense temporaire de documents apporteur appliquée
-- directement en base le 16/12 (colonne + règle), pour qu'elle soit dans le dépôt.
--
-- Rejouable. Retour arrière : réappliquer la définition de
-- secoto_payouts_claim_due de la 076 et retirer les deux lignes marquées 190
-- de secoto_payout_transfer_result.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Dispense temporaire de documents (déjà en production).
-- ---------------------------------------------------------------------------
alter table public.broker_profiles add column if not exists documents_dispense_jusqu_au timestamptz;

create or replace function secoto_private.apporteur_documents_ok(p_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select (select count(distinct d.type) from public.documents d
           where d.account_id = p_id and d.doc_type is null and d.status = 'validated'
             and d.type in ('kbis_siren', 'assurance_rc_pro')
             and (d.valid_until is null or d.valid_until >= current_date)) = 2
      -- Dispense temporaire accordée par SECOTO (documents attendus).
      or exists (select 1 from public.broker_profiles b
                  where b.account_id = p_id and b.documents_dispense_jusqu_au > now());
$f$;
revoke all on function secoto_private.apporteur_documents_ok(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Compte réellement payé.
-- ---------------------------------------------------------------------------
alter table public.partner_payouts add column if not exists verse_a_id uuid references public.accounts(id);

-- Compte qui reçoit ce versement maintenant (null : personne pour l'instant).
create or replace function secoto_private.payout_beneficiaire(p_payout_id uuid)
returns uuid language sql stable security definer set search_path = ''
as $f$
  select case
    when pp.verse_a_id is not null then pp.verse_a_id
    when a.stripe_connect_account_id is not null and coalesce(a.stripe_transfers_enabled, false) then pp.partner_id
    -- 190 : transporteur d'une mission d'apporteur sans paiements actifs.
    when o.broker_id is not null
     and o.broker_id <> pp.partner_id
     and o.assigned_partner_id = pp.partner_id
     and (o.broker_carrier_id = pp.partner_id or coalesce(o.broker_propre, false))
     and coalesce(pp.kind, 'mission') <> 'apporteur'
     and coalesce(pp.payment_circuit, '') <> 'direct'
     and b.deleted_at is null
     and b.stripe_connect_account_id is not null and coalesce(b.stripe_transfers_enabled, false)
     and not exists (select 1 from public.broker_profiles bp where bp.account_id = o.broker_id and bp.suspended_at is not null)
    then o.broker_id
  end
  from public.partner_payouts pp
  join public.accounts a on a.id = pp.partner_id
  left join public.transport_orders o on o.id = pp.order_id
  left join public.accounts b on b.id = o.broker_id
  where pp.id = p_payout_id;
$f$;
revoke all on function secoto_private.payout_beneficiaire(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Réservation des versements dus : destination = bénéficiaire effectif.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_payouts_claim_due(p_limit integer default 20)
returns jsonb language plpgsql security definer set search_path = ''
as $function$
declare v_rows jsonb;
begin
  if not secoto_private.flag('connect_payouts') then return '[]'::jsonb; end if;

  -- Traitement interrompu depuis plus de 24 h : la clé d'idempotence Stripe a
  -- pu expirer, on ne rejoue plus rien automatiquement.
  update public.partner_payouts
     set status = 'failed', processing_at = null,
         last_error = left(coalesce(last_error || ' | ', '') || 'Traitement interrompu depuis plus de 24 h : vérifier dans Stripe avant tout nouveau versement.', 500)
   where status = 'processing' and processing_at < now() - interval '24 hours';

  with due as (
    select pp.id, x.ben
      from public.partner_payouts pp
      cross join lateral (select secoto_private.payout_beneficiaire(pp.id) as ben) x
      join public.accounts d on d.id = x.ben
      left join public.transport_orders o on o.id = pp.order_id
      left join public.payments p on p.id = o.payment_id
     where (
             (pp.status = 'to_pay' and pp.due_at <= now() and coalesce(pp.next_retry_at, now()) <= now())
          -- Réservé il y a plus de 15 min sans résultat : reprise sans risque,
          -- la clé d'idempotence renvoie le même transfert.
          or (pp.status = 'processing' and pp.processing_at < now() - interval '15 minutes')
           )
       and pp.amount_cents > 0
       -- 074 : paiement direct -> l'argent est déjà chez le transporteur.
       and coalesce(pp.payment_circuit, '') <> 'direct'
       and d.stripe_connect_account_id is not null
       and d.stripe_transfers_enabled
       -- Commande en ligne : paiement client encaissé et non contesté.
       and (pp.order_id is null or (p.status = 'paid' and coalesce(p.dispute_status, '') <> 'open'))
       -- Mission : seulement une fois livrée. Annulation tardive : dès échéance.
       and (pp.kind = 'late_cancel' or pp.order_id is null or o.status = 'delivered')
     order by pp.due_at
     limit greatest(1, least(coalesce(p_limit, 20), 100))
     for update of pp skip locked
  ), reserve as (
    update public.partner_payouts pp
       set status = 'processing', processing_at = now(), attempt_count = pp.attempt_count + 1,
           -- 190 : versé à l'apporteur, définitivement pour ce versement.
           verse_a_id = case when due.ben <> pp.partner_id then due.ben else pp.verse_a_id end
      from due where pp.id = due.id
    returning pp.*
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'payout_id', r.id, 'amount_cents', r.amount_cents, 'kind', r.kind,
      'destination', a.stripe_connect_account_id,
      'order_id', r.order_id, 'mission_id', r.mission_id, 'attempt', r.attempt_count,
      -- Charge d'origine : paiement de la commande, sinon dernier paiement
      -- encaissé de la mission (missions manuelles payées par carte).
      'intent_id', coalesce(p.provider_intent_id, (
        select pm.provider_intent_id from public.payments pm
         where pm.mission_id = r.mission_id and pm.status = 'paid' and pm.provider_intent_id is not null
         order by pm.paid_at desc nulls last limit 1)))), '[]'::jsonb)
    into v_rows
    from reserve r
    join public.accounts a on a.id = coalesce(r.verse_a_id, r.partner_id)
    left join public.transport_orders o on o.id = r.order_id
    left join public.payments p on p.id = o.payment_id;

  return v_rows;
end;
$function$;
revoke all on function public.secoto_payouts_claim_due(integer) from public, anon, authenticated;
grant execute on function public.secoto_payouts_claim_due(integer) to service_role;

-- ---------------------------------------------------------------------------
-- 4. Résultat du transfert : notifications et virement bancaire vers le bon compte.
-- ---------------------------------------------------------------------------
select secoto_private.mig189_patch('public.secoto_payout_transfer_result(uuid,boolean,text,text,text)'::regprocedure,
  $a$    perform secoto_private.notify_event(v.partner_id, 'payment', 'Paiement déclenché',$a$,
  $n$    if v.verse_a_id is not null and v.verse_a_id <> v.partner_id then  -- 190
      perform secoto_private.notify_event(v.partner_id, 'payment', 'Rémunération versée à votre apporteur',
        format('%s : vos paiements SECOTO ne sont pas encore activés, votre rémunération de %s € a été versée à l''apporteur qui vous a confié la mission. C''est lui qui vous la règle. Activez vos paiements pour être payé directement la prochaine fois.',
          coalesce(v_ref, 'Mission'), replace(to_char(v.amount_cents / 100.0, 'FM999990D00'), '.', ',')),
        v.mission_id, 'paiement', 'payout-relais-apporteur:' || p_payout_id::text, p_payout_id);
    end if;
    perform secoto_private.notify_event(coalesce(v.verse_a_id, v.partner_id), 'payment', 'Paiement déclenché',$n$);

select secoto_private.mig189_patch('public.secoto_payout_transfer_result(uuid,boolean,text,text,text)'::regprocedure,
  $a$       where a.id = v.partner_id and coalesce(a.stripe_payouts_manual, false)$a$,
  $n$       where a.id = coalesce(v.verse_a_id, v.partner_id) and coalesce(a.stripe_payouts_manual, false)  -- 190$n$);

-- ---------------------------------------------------------------------------
-- 5. Correctif 189 : la marge de l'apporteur est un 2e versement pour la même
--    commande. Elle était créée sans numéro de mission, colonne obligatoire
--    (et unique : un seul versement transporteur par mission). La livraison
--    d'une mission d'apporteur aurait été refusée. La marge reste sans
--    numéro de mission ; elle est reliée à la commande (order_id).
-- ---------------------------------------------------------------------------
alter table public.partner_payouts alter column mission_id drop not null;
