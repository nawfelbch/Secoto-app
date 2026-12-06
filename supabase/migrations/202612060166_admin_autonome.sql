-- 166 — Admin autonome : tout ce que Nawfal demandait à la main, depuis l'app.
--   1. Soldes & dettes : qui doit quoi (SECOTO → transporteurs, transporteurs →
--      SECOTO) et les anomalies de versement (course non marquée livrée,
--      versement sans encaissement client, autorisation bientôt expirée…).
--   2. Dette ajoutée par l'admin sur une course (ex. marge espèces non reçue),
--      visible en grand chez le transporteur, retenue sinon sur son prochain
--      versement ; annulation possible avec motif.
--   3. Devis rapide : prix Standard / Express d'un trajet sans rien créer.
--   4. Piloter : changement de mode (plateau / convoyage) et d'offre.
--   5. Relance par e-mail des transporteurs qui ont la course en cours.
-- Aucun débit, remboursement ou virement automatique n'est ajouté ici.

-- ---------------------------------------------------------------------------
-- 1. Soldes & anomalies
-- ---------------------------------------------------------------------------
create or replace function public.secoto_admin_soldes()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_nom text;
begin
  perform secoto_private.assert_admin();
  return jsonb_build_object(
    -- SECOTO doit aux transporteurs
    'a_verser', coalesce((select jsonb_agg(jsonb_build_object(
        'id', pp.id, 'public_ref', o.public_ref, 'order_id', o.id, 'montant_cents', pp.amount_cents,
        'statut', pp.status, 'echeance', pp.due_at, 'erreur', pp.last_error,
        'transporteur', coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), a.email), 'telephone', a.phone,
        'paiement_client', p.status) order by pp.due_at)
      from public.partner_payouts pp
      left join public.transport_orders o on o.id = pp.order_id
      left join public.payments p on p.id = o.payment_id
      join public.accounts a on a.id = pp.partner_id
      where pp.status in ('to_pay', 'processing', 'failed')), '[]'::jsonb),
    -- Les transporteurs doivent à SECOTO
    'dettes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'public_ref', o.public_ref, 'order_id', o.id,
        'montant_cents', c.amount_cents, 'reste_cents', c.amount_cents - c.retenue_cents,
        'echeance', c.due_at, 'en_retard', c.due_at <= now(), 'note', c.note,
        'transporteur', coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), a.email), 'telephone', a.phone) order by c.due_at)
      from public.commissions_dues c
      join public.transport_orders o on o.id = c.order_id
      join public.accounts a on a.id = c.partner_id
      where c.statut = 'due'), '[]'::jsonb),
    -- Anomalies à regarder
    'anomalies', coalesce((select jsonb_agg(x order by x ->> 'gravite', x ->> 'public_ref') from (
      -- Course acceptée dont la prise en charge est passée depuis 2 jours.
      select jsonb_build_object('gravite', '1', 'type', 'non_livree', 'order_id', o.id, 'public_ref', o.public_ref,
        'texte', format('Prise en charge prévue le %s, course toujours « %s » : vérifier avec %s si elle est livrée.',
          to_char(o.pickup_at at time zone 'Europe/Paris', 'DD/MM'), o.status,
          coalesce(nullif(a.company_name, ''), a.full_name, 'le transporteur'))) x
        from public.transport_orders o left join public.accounts a on a.id = o.assigned_partner_id
       where not o.is_test and o.status in ('partner_locked', 'partner_confirmed', 'picked_up')
         and o.pickup_at < now() - interval '48 hours'
      union all
      -- Paiement client autorisé depuis plus de 5 jours, pas encore encaissé.
      select jsonb_build_object('gravite', '1', 'type', 'autorisation', 'order_id', o.id, 'public_ref', o.public_ref,
        'texte', format('Paiement client (%s) autorisé le %s et pas encore encaissé : l''autorisation peut expirer.',
          coalesce(o.mode_reglement, 'carte'), to_char(p.authorized_at at time zone 'Europe/Paris', 'DD/MM')))
        from public.transport_orders o join public.payments p on p.id = o.payment_id
       where not o.is_test and p.status = 'requires_capture' and p.authorized_at < now() - interval '5 days'
         and o.status not in ('cancelled')
      union all
      -- Versement prêt alors que le client n'a pas été encaissé.
      select jsonb_build_object('gravite', '2', 'type', 'versement_sans_encaissement', 'order_id', o.id, 'public_ref', o.public_ref,
        'texte', format('Versement de %s à payer alors que le paiement client est « %s ».',
          secoto_private.reglement_eur(pp.amount_cents), p.status))
        from public.partner_payouts pp join public.transport_orders o on o.id = pp.order_id
        join public.payments p on p.id = o.payment_id
       where pp.status = 'to_pay' and p.status in ('capture_failed', 'failed', 'cancelled')
         and not coalesce(p.virement_direct, false) and p.especes_statut is null
      union all
      -- Course livrée sans versement prévu ni règlement direct.
      select jsonb_build_object('gravite', '2', 'type', 'livree_sans_versement', 'order_id', o.id, 'public_ref', o.public_ref,
        'texte', 'Course livrée sans aucun versement prévu pour le transporteur.')
        from public.transport_orders o left join public.payments p on p.id = o.payment_id
       where not o.is_test and o.status = 'delivered' and o.assigned_partner_id is not null
         and not exists (select 1 from public.partner_payouts pp where pp.order_id = o.id)
         and not (coalesce(p.virement_direct, false) or p.especes_statut is not null)
    ) s), '[]'::jsonb),
    'totaux', jsonb_build_object(
      'secoto_doit_cents', coalesce((select sum(amount_cents) from public.partner_payouts where status in ('to_pay', 'processing', 'failed')), 0),
      'transporteurs_doivent_cents', coalesce((select sum(amount_cents - retenue_cents) from public.commissions_dues where statut = 'due'), 0),
      'verse_30j_cents', coalesce((select sum(amount_cents) from public.partner_payouts where status = 'paid' and paid_at > now() - interval '30 days'), 0)),
    -- Pour « ajouter une dette » : courses récentes avec un transporteur.
    'courses', coalesce((select jsonb_agg(jsonb_build_object('order_id', o.id, 'public_ref', o.public_ref,
        'trajet', concat_ws(' → ', q.pickup ->> 'city', q.delivery ->> 'city'),
        'transporteur', coalesce(nullif(a.company_name, ''), a.full_name),
        'marge_cents', greatest(o.client_price_cents - o.partner_pay_cents, 0)) order by o.created_at desc)
      from public.transport_orders o
      join public.transport_quotes q on q.id = o.quote_id
      join public.accounts a on a.id = o.assigned_partner_id
      where not o.is_test and o.status in ('partner_confirmed', 'picked_up', 'delivered')
        and not exists (select 1 from public.commissions_dues c where c.order_id = o.id and c.statut = 'due')), '[]'::jsonb));
end;
$$;
revoke all on function public.secoto_admin_soldes() from public, anon;
grant execute on function public.secoto_admin_soldes() to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Dette ajoutée / annulée par l'admin
-- ---------------------------------------------------------------------------
create or replace function public.secoto_admin_dette_ajouter(p_order_id uuid, p_montant_cents integer, p_delai_heures integer, p_motif text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order public.transport_orders%rowtype;
  v_c public.commissions_dues%rowtype;
  v_motif text := left(btrim(coalesce(p_motif, '')), 300);
  v_delai integer := greatest(coalesce(p_delai_heures, 48), 1);
  v_id uuid;
begin
  perform secoto_private.assert_admin();
  if length(v_motif) < 5 then raise exception 'Indiquez le motif : il est affiché au transporteur.'; end if;
  if p_montant_cents is null or p_montant_cents < 100 or p_montant_cents > 1000000 then
    raise exception 'Montant invalide.';
  end if;
  select * into v_order from public.transport_orders o where o.id = p_order_id for update;
  if not found or v_order.assigned_partner_id is null then raise exception 'Course introuvable ou sans transporteur.'; end if;
  select * into v_c from public.commissions_dues c where c.order_id = p_order_id for update;
  if found and v_c.statut = 'due' then raise exception 'Une somme est déjà due sur cette course.'; end if;
  if found then
    -- Une seule ligne par course : on la rouvre.
    update public.commissions_dues
       set amount_cents = p_montant_cents, retenue_cents = 0, statut = 'due', paid_at = null, paid_via = null,
           due_at = now() + make_interval(hours => v_delai), note = v_motif, updated_at = now(),
           partner_id = v_order.assigned_partner_id
     where id = v_c.id returning id into v_id;
  else
    insert into public.commissions_dues(order_id, partner_id, amount_cents, due_at, note)
    values (p_order_id, v_order.assigned_partner_id, p_montant_cents, now() + make_interval(hours => v_delai), v_motif)
    returning id into v_id;
  end if;
  perform secoto_private.notify_event(v_order.assigned_partner_id, 'payment',
    format('Action requise : %s dus à SECOTO', secoto_private.reglement_eur(p_montant_cents)),
    format('Commande %s : %s Si vous l''avez déjà réglé, envoyez-nous la preuve. Sinon, réglez depuis l''écran Règlements (carte ou virement) : passé le délai, la somme sera retenue sur votre prochain versement.',
      v_order.public_ref, v_motif),
    null, 'offre', 'od-dette:' || v_id::text || ':' || floor(extract(epoch from now()))::bigint::text, p_order_id);
  perform secoto_private.audit('dette_ajoutee_admin', 'commission_due', v_id::text,
    jsonb_build_object('order_id', p_order_id, 'montant_cents', p_montant_cents, 'motif', v_motif, 'delai_heures', v_delai));
  return jsonb_build_object('result', 'ajoutee', 'id', v_id);
end;
$$;
revoke all on function public.secoto_admin_dette_ajouter(uuid, integer, integer, text) from public, anon;
grant execute on function public.secoto_admin_dette_ajouter(uuid, integer, integer, text) to authenticated;

create or replace function public.secoto_admin_dette_annuler(p_commission_id uuid, p_motif text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_c public.commissions_dues%rowtype;
begin
  perform secoto_private.assert_admin();
  if length(btrim(coalesce(p_motif, ''))) < 3 then raise exception 'Indiquez le motif.'; end if;
  select * into v_c from public.commissions_dues c where c.id = p_commission_id for update;
  if not found then raise exception 'Somme introuvable.'; end if;
  if v_c.statut <> 'due' then return jsonb_build_object('result', 'deja_traitee'); end if;
  update public.commissions_dues set statut = 'annulee', updated_at = now(),
         note = concat_ws(' · ', note, 'annulée : ' || left(btrim(p_motif), 200))
   where id = v_c.id;
  perform secoto_private.notify_event(v_c.partner_id, 'payment', 'Somme annulée',
    'SECOTO a annulé la somme qui vous était demandée. Rien à régler.', null, 'offre',
    'od-dette-annulee:' || v_c.id::text, v_c.order_id);
  perform secoto_private.audit('dette_annulee_admin', 'commission_due', v_c.id::text, jsonb_build_object('motif', p_motif));
  return jsonb_build_object('result', 'annulee');
end;
$$;
revoke all on function public.secoto_admin_dette_annuler(uuid, text) from public, anon;
grant execute on function public.secoto_admin_dette_annuler(uuid, text) to authenticated;

-- Le transporteur voit le motif écrit par SECOTO sur la somme due.
select secoto_private.mig074_patch('public.secoto_mes_reglements()'::regprocedure,
  $a$'due_at', c.due_at, 'en_retard', c.due_at <= now(), 'reference', 'COM-' || o.public_ref)$a$,
  $n$'due_at', c.due_at, 'en_retard', c.due_at <= now(), 'reference', 'COM-' || o.public_ref, 'note', c.note)$n$);

-- ---------------------------------------------------------------------------
-- 3. Devis rapide : on calcule le vrai devis puis on annule tout (sous-transaction).
-- ---------------------------------------------------------------------------
create or replace function public.secoto_admin_devis_rapide(p_payload jsonb, p_route jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_res jsonb; v_json jsonb;
begin
  perform secoto_private.assert_admin();
  begin
    v_json := public.secoto_quote_create(null, p_payload, p_route);
    select jsonb_build_object('mode', q.mode, 'statut', q.status, 'prix_cents', q.client_price_cents,
             'transporteur_cents', q.partner_pay_cents, 'marge_cents', q.margin_cents, 'offres', q.offres,
             'distance_km', p_route -> 'distance_km', 'raison_manuelle', v_json -> 'manual_reason')
      into v_res from public.transport_quotes q where q.id = (v_json ->> 'id')::uuid;
    raise exception using errcode = 'SA166', message = 'apercu';
  exception when sqlstate 'SA166' then
    null; -- tout est annulé, v_res est conservé
  end;
  return v_res;
end;
$$;
revoke all on function public.secoto_admin_devis_rapide(jsonb, jsonb) from public, anon;
grant execute on function public.secoto_admin_devis_rapide(jsonb, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Piloter : changer le mode (plateau / convoyage) et l'offre.
--    Après un changement de mode : « Rediffuser » pour prévenir les bons transporteurs.
-- ---------------------------------------------------------------------------
select secoto_private.mig074_patch('public.secoto_admin_od_update_conditions(uuid,jsonb,text)'::regprocedure,
  $a$if v_client <> v_order.client_price_cents then v_changes$a$,
  $n$if p_payload ->> 'mode' in ('plateau', 'convoyage') and p_payload ->> 'mode' <> v_order.mode then  -- 166
    v_changes := v_changes || jsonb_build_object('mode', jsonb_build_array(v_order.mode, p_payload ->> 'mode'));
    update public.transport_quotes set mode = p_payload ->> 'mode', updated_at = now() where id = v_quote.id;
    update public.payments set purpose = 'od_' || (p_payload ->> 'mode')
     where id = v_order.payment_id and purpose in ('od_plateau', 'od_convoyage');
    update public.transport_orders set mode = p_payload ->> 'mode' where id = p_order_id;
  end if;
  if p_payload ->> 'offre' in ('express', 'standard', 'eco') and p_payload ->> 'offre' is distinct from v_order.offre then  -- 166
    v_changes := v_changes || jsonb_build_object('offre', jsonb_build_array(v_order.offre, p_payload ->> 'offre'));
    update public.transport_orders set offre = p_payload ->> 'offre' where id = p_order_id;
  end if;
  if v_client <> v_order.client_price_cents then v_changes$n$);

-- Le montant du paiement suit le prix client tant que rien n'est encaissé.
select secoto_private.mig074_patch('public.secoto_admin_od_update_conditions(uuid,jsonb,text)'::regprocedure,
  $a$select (p.status = 'paid') into v_paid from public.payments p where p.id = v_order.payment_id;$a$,
  $n$select (p.status = 'paid') into v_paid from public.payments p where p.id = v_order.payment_id;
  update public.payments set amount_cents = v_client  -- 166
   where id = v_order.payment_id and status in ('pending', 'requires_capture') and provider_intent_id is null and amount_cents <> v_client;$n$);

-- ---------------------------------------------------------------------------
-- 5. Relancer par e-mail les transporteurs qui ont la course en cours.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_admin_od_relancer_email(p_order_id uuid, p_message text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order public.transport_orders%rowtype;
  v_quote public.transport_quotes%rowtype;
  v_n integer := 0;
  v_mot text := nullif(left(btrim(coalesce(p_message, '')), 500), '');
  v_tour text := floor(extract(epoch from now()) / 3600)::bigint::text;  -- au plus une relance par heure
  r record;
begin
  perform secoto_private.assert_admin();
  select * into v_order from public.transport_orders o where o.id = p_order_id;
  if not found then raise exception 'Commande introuvable.'; end if;
  if v_order.status <> 'searching_partner' then raise exception 'La course n''est pas en recherche de transporteur.'; end if;
  select * into v_quote from public.transport_quotes q where q.id = v_order.quote_id;
  for r in
    select x.id offer_id, x.partner_pay_cents, a.id account_id, a.email,
           coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), '') nom
      from public.transport_offers x join public.accounts a on a.id = x.partner_id
     where x.order_id = p_order_id and x.status = 'sent' and x.round = v_order.dispatch_round
       and x.expires_at > now() and coalesce(a.email, '') like '%@%'
  loop
    insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
    values (r.account_id, r.email,
      format('Mission disponible : %s → %s, %s', v_quote.pickup ->> 'city', v_quote.delivery ->> 'city', secoto_private.reglement_eur(r.partner_pay_cents)),
      format(E'Bonjour%s,\n\nUne mission %s vous attend sur SECOTO : %s → %s (%s), prise en charge le %s.\nRémunération : %s.\n%s\nVoir la mission et l''accepter : https://app.secoto-transport.fr/?ecran=offre&offre=%s\n\nVous pouvez aussi proposer votre prix depuis la mission.\n\nL''Équipe SECOTO',
        case when r.nom <> '' then ' ' || r.nom else '' end,
        case when v_order.mode = 'plateau' then 'plateau' else 'convoyage' end,
        v_quote.pickup ->> 'city', v_quote.delivery ->> 'city', coalesce(v_quote.vehicle ->> 'model', 'véhicule'),
        to_char(v_order.pickup_at at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI'),
        secoto_private.reglement_eur(r.partner_pay_cents),
        coalesce(E'\n' || v_mot || E'\n', ''), r.offer_id),
      'od-relance-email:' || r.offer_id::text || ':' || v_tour)
    on conflict (event_key) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  perform secoto_private.audit('od_relance_email', 'transport_order', p_order_id::text, jsonb_build_object('emails', v_n));
  return jsonb_build_object('emails', v_n);
end;
$$;
revoke all on function public.secoto_admin_od_relancer_email(uuid, text) from public, anon;
grant execute on function public.secoto_admin_od_relancer_email(uuid, text) to authenticated;

-- L'écran Commandes connaît l'offre retenue (Express / Standard), pour Piloter.
select secoto_private.mig074_patch('public.secoto_admin_od_orders(text)'::regprocedure,
  $a$'partner_pay_cents', o.partner_pay_cents,$a$,
  $n$'partner_pay_cents', o.partner_pay_cents, 'offre', o.offre, 'mode', o.mode,$n$);
