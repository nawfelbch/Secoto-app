-- ============================================================================
-- SECOTO 177 — Courses réglées en espèces (ou virement direct) au transporteur :
-- plus de faux « versement à effectuer », et des mots plus doux (« Part SECOTO »).
-- ----------------------------------------------------------------------------
-- Constat du 09/12/2026 (CMD-2026-288D9604) : à la livraison d'une course en
-- espèces, un versement « à payer » au transporteur est créé d'office (il ne
-- s'annule que quand le transporteur confirme « espèces reçues »). En attendant,
-- l'admin recevait « Versement transporteur à effectuer » et le solde « SECOTO
-- doit aux transporteurs » le comptait : risque de payer deux fois.
-- 1. Ces versements ne déclenchent plus d'alerte et ne comptent plus dans ce que
--    SECOTO doit, tant que rien n'a été encaissé par SECOTO (carte non prélevée).
-- 2. « À vérifier » : plus de « autorisation peut expirer » pour ces courses, mais
--    « le transporteur doit confirmer la réception ; part SECOTO attendue : X ».
-- 3. Textes transporteurs : « dette / marge en retard / dû à SECOTO » deviennent
--    « Part SECOTO », sur un ton calme. Les règles ne changent pas.
-- Aucun prix ni montant modifié. Aucun débit. Migration rejouable.
-- ============================================================================

-- Le client a réglé le transporteur directement et SECOTO n'a rien encaissé.
create or replace function secoto_private.payout_regle_par_client(p_order_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select coalesce((
    select (o.mode_reglement = 'especes' or coalesce(p.virement_direct, false)) and p.status is distinct from 'paid'
      from public.transport_orders o join public.payments p on p.id = o.payment_id
     where o.id = p_order_id), false);
$f$;
revoke all on function secoto_private.payout_regle_par_client(uuid) from public, anon, authenticated;

-- 1. Alerte admin et solde « SECOTO doit » -----------------------------------
select secoto_private.mig074_patch('public.secoto_od_maintenance_tick()'::regprocedure,
  $a$where pp.status = 'to_pay' and pp.due_at is not null and pp.due_at <= now() loop$a$,
  $n$where pp.status = 'to_pay' and pp.due_at is not null and pp.due_at <= now()
              and not secoto_private.payout_regle_par_client(pp.order_id) loop  -- 177$n$);

select secoto_private.mig074_patch('public.secoto_admin_soldes()'::regprocedure,
  $a$'secoto_doit_cents', coalesce((select sum(amount_cents) from public.partner_payouts where status in ('to_pay', 'processing', 'failed')), 0),$a$,
  $n$'secoto_doit_cents', coalesce((select sum(amount_cents) from public.partner_payouts where status in ('to_pay', 'processing', 'failed') and not secoto_private.payout_regle_par_client(order_id)), 0),$n$);

select secoto_private.mig074_patch('public.secoto_admin_soldes()'::regprocedure,
  $a$where pp.status in ('to_pay', 'processing', 'failed')), '[]'::jsonb),$a$,
  $n$where pp.status in ('to_pay', 'processing', 'failed') and not secoto_private.payout_regle_par_client(pp.order_id)), '[]'::jsonb),$n$);

-- 2. « À vérifier » -------------------------------------------------------------
select secoto_private.mig074_patch('public.secoto_admin_soldes()'::regprocedure,
  $a$where not o.is_test and p.status = 'requires_capture' and p.authorized_at < now() - interval '5 days'$a$,
  $n$where not o.is_test and p.status = 'requires_capture' and p.authorized_at < now() - interval '5 days'
         and not (o.mode_reglement = 'especes' or coalesce(p.virement_direct, false))  -- 177
         and o.status not in ('cancelled')
      union all
      select jsonb_build_object('gravite', '1', 'type', 'reglement_direct_a_confirmer', 'order_id', o.id, 'public_ref', o.public_ref,
        'texte', format('Course livrée, réglée %s au transporteur : %s doit confirmer la réception dans son application. Part SECOTO attendue : %s. Ne faites aucun versement au transporteur.',
          case when o.mode_reglement = 'especes' then 'en espèces' else 'par virement' end,
          coalesce(nullif(a.company_name, ''), a.full_name, 'le transporteur'),
          secoto_private.reglement_eur(greatest(o.client_price_cents - o.partner_pay_cents, 0))))
        from public.transport_orders o join public.payments p on p.id = o.payment_id
        left join public.accounts a on a.id = o.assigned_partner_id
       where not o.is_test and o.status = 'delivered'
         and (o.mode_reglement = 'especes' or coalesce(p.virement_direct, false))
         and p.status not in ('paid', 'cancelled') and p.especes_statut is distinct from 'non_recu'$n$);

-- 3. Textes transporteurs : « Part SECOTO » -------------------------------------
select secoto_private.mig074_patch('public.secoto_reglement_especes(uuid,boolean)'::regprocedure,
  $a$format('%s dû à SECOTO', secoto_private.reglement_eur(v_marge)),$a$,
  $n$format('Part SECOTO : %s', secoto_private.reglement_eur(v_marge)),$n$);
select secoto_private.mig074_patch('public.secoto_reglement_especes(uuid,boolean)'::regprocedure,
  $a$format('Commande %s : merci, espèces reçues. Réglez la marge SECOTO de %s sous %s jours (bouton « Payer », carte ou virement). Passé ce délai, elle est retenue sur votre prochain versement et les nouvelles missions sont suspendues.',$a$,
  $n$format('Commande %s : merci, espèces bien reçues. La part SECOTO de %s est à régler sous %s jours depuis l''application (bouton « Payer », par carte ou virement). Sans règlement, elle sera simplement déduite de votre prochain versement.',$n$);

select secoto_private.mig074_patch('public.secoto_reglement_virement_direct(uuid,boolean)'::regprocedure,
  $a$format('%s dû à SECOTO', secoto_private.reglement_eur(v_marge)),$a$,
  $n$format('Part SECOTO : %s', secoto_private.reglement_eur(v_marge)),$n$);
select secoto_private.mig074_patch('public.secoto_reglement_virement_direct(uuid,boolean)'::regprocedure,
  $a$format('Commande %s : merci, virement reçu. Réglez la marge SECOTO de %s sous %s jours (bouton « Payer », carte ou virement). Passé ce délai, elle est retenue sur votre prochain versement et les nouvelles missions sont suspendues.',$a$,
  $n$format('Commande %s : merci, virement bien reçu. La part SECOTO de %s est à régler sous %s jours depuis l''application (bouton « Payer », par carte ou virement). Sans règlement, elle sera simplement déduite de votre prochain versement.',$n$);

select secoto_private.mig074_patch('public.secoto_commissions_retenir()'::regprocedure,
  $a$'Marge SECOTO retenue : %s (commande %s)'$a$,
  $n$'Part SECOTO déduite : %s (commande %s)'$n$);
select secoto_private.mig074_patch('public.secoto_commissions_retenir()'::regprocedure,
  $a$'Marge retenue',$a$,
  $n$'Part SECOTO déduite',$n$);
select secoto_private.mig074_patch('public.secoto_commissions_retenir()'::regprocedure,
  $a$format('La marge SECOTO due (%s) a été retenue sur votre versement. Vous recevez de nouveau toutes les missions.',$a$,
  $n$format('La part SECOTO (%s) a été déduite de votre versement. Tout est en ordre : vous recevez de nouveau toutes les missions.',$n$);
select secoto_private.mig074_patch('public.secoto_commissions_retenir()'::regprocedure,
  $a$'payment_failed', 'Marge SECOTO en retard',$a$,
  $n$'payment', 'Petit rappel : part SECOTO à régler',$n$);
select secoto_private.mig074_patch('public.secoto_commissions_retenir()'::regprocedure,
  $a$format('Il reste %s de marge SECOTO à régler. Les nouvelles missions sont suspendues jusqu''au paiement (bouton « Payer », carte ou virement).',$a$,
  $n$format('Il reste %s de part SECOTO à régler. Dès le règlement (bouton « Payer », par carte ou virement), vous recevez de nouveau les nouvelles missions.',$n$);

select secoto_private.mig074_patch('public.secoto_admin_dette_ajouter(uuid,integer,integer,text)'::regprocedure,
  $a$format('Action requise : %s dus à SECOTO', secoto_private.reglement_eur(p_montant_cents)),$a$,
  $n$format('Part SECOTO à régler : %s', secoto_private.reglement_eur(p_montant_cents)),$n$);
select secoto_private.mig074_patch('public.secoto_admin_dette_ajouter(uuid,integer,integer,text)'::regprocedure,
  $a$: passé le délai, la somme sera retenue sur votre prochain versement.',$a$,
  $n$: sans règlement dans le délai, elle sera simplement déduite de votre prochain versement.',$n$);
