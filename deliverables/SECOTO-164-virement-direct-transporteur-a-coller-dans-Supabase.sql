-- ============================================================================
-- SECOTO 164 — Virement : le client paie directement le transporteur
-- ----------------------------------------------------------------------------
-- Décision de Nawfal du 01/12/2026. Quand le client a choisi « virement »
-- (règlement à l'arrivée, 100), l'argent ne passe plus par SECOTO ni par
-- Stripe :
--   · à la livraison, le client reçoit les coordonnées bancaires DU
--     TRANSPORTEUR (titulaire, IBAN, BIC renseignés dans son espace, table
--     partner_bank_accounts, IBAN déchiffré à la volée, jamais copié en clair)
--     et vire le prix total au transporteur, avec la référence de commande ;
--   · le transporteur confirme dans l'app « virement reçu » ou « pas reçu »
--     (même mécanique que les espèces) :
--       - reçu     : aucun versement SECOTO pour cette mission ; la marge
--                    SECOTO (prix client − rémunération) devient une marge
--                    due (commissions_dues), payable par carte ou virement
--                    sous 7 jours ; sinon retenue sur le prochain versement
--                    et nouvelles missions suspendues (règles de la 100) ;
--       - pas reçu : la carte enregistrée du client est prélevée 24 h après,
--                    SECOTO encaisse et verse le transporteur comme avant ;
--   · si le transporteur n'a pas encore d'IBAN au moment de la livraison,
--     rien ne change : virement à SECOTO (IBAN SECOTO), comme avant.
-- Interrupteur « virement_transporteur » (ÉTEINT par défaut, à allumer par
-- Nawfal). Migration ADDITIVE et rejouable : une colonne nullable, des
-- fonctions nouvelles, des ajouts ciblés (mig074_patch, qui s'arrête si un
-- repère manque). Carte, Klarna, espèces : inchangés.
-- ============================================================================

-- 1. INTERRUPTEUR ------------------------------------------------------------------
alter table public.secoto_feature_flags drop constraint if exists secoto_feature_flags_key_check;
alter table public.secoto_feature_flags add constraint secoto_feature_flags_key_check
  check (key in ('auto_pricing', 'od_payments', 'subscriptions', 'dispatch_notifications', 'live_tracking',
                 'direct_accept', 'connect_payouts', 'plateau_paiement_direct',
                 'conditions_v2', 'commission_client',
                 'mise_en_relation_v2', 'bareme_transporteurs',
                 'adresses_internationales',
                 'trois_offres',
                 'reglement_arrivee',
                 'bareme_v3',
                 'virement_transporteur'));
insert into public.secoto_feature_flags(key, enabled) values ('virement_transporteur', false)
on conflict (key) do nothing;

-- Le paiement est-il réglé par virement direct au transporteur ? (figé à la livraison)
alter table public.payments add column if not exists virement_direct boolean not null default false;

-- 2. COORDONNÉES BANCAIRES DU TRANSPORTEUR -----------------------------------------
-- Compte qui encaisse pour ce transporteur (société pour un salarié), puis son
-- IBAN déchiffré, présenté par groupes de 4. Null si aucun IBAN.
create or replace function secoto_private.iban_transporteur(p_partner uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_payee uuid;
  v_b public.partner_bank_accounts%rowtype;
  v_iban text;
begin
  if p_partner is null then return null; end if;
  v_payee := coalesce(secoto_private.reglement_payee(p_partner), p_partner);
  select * into v_b from public.partner_bank_accounts b where b.account_id = v_payee;
  if not found then
    select * into v_b from public.partner_bank_accounts b where b.account_id = p_partner;
  end if;
  if not found or v_b.iban_encrypted is null then return null; end if;
  v_iban := upper(regexp_replace(extensions.pgp_sym_decrypt(v_b.iban_encrypted, secoto_private.bank_key()), '\s', '', 'g'));
  if v_iban is null or length(v_iban) < 15 then return null; end if;
  return jsonb_build_object(
    'titulaire', coalesce(nullif(trim(v_b.holder_name), ''),
                          (select coalesce(a.company_name, a.full_name) from public.accounts a where a.id = v_payee)),
    'iban', trim(regexp_replace(v_iban, '(.{4})', '\1 ', 'g')),
    'bic', nullif(trim(coalesce(v_b.bic, '')), ''));
end;
$$;
revoke all on function secoto_private.iban_transporteur(uuid) from public, anon, authenticated;

-- Le virement d'une commande ira-t-il au transporteur ? (interrupteur + IBAN)
create or replace function secoto_private.virement_vers_transporteur(p_order public.transport_orders)
returns boolean language sql stable security definer set search_path = '' as $$
  select secoto_private.flag('virement_transporteur')
     and p_order.mode_reglement = 'virement'
     and secoto_private.iban_transporteur(p_order.assigned_partner_id) is not null;
$$;
revoke all on function secoto_private.virement_vers_transporteur(public.transport_orders) from public, anon, authenticated;

-- 3. LIVRAISON : COORDONNÉES DU TRANSPORTEUR AU CLIENT -----------------------------
select secoto_private.mig074_patch('secoto_private.trg_reglement_livraison()'::regprocedure,
  $a$  elsif new.mode_reglement = 'virement' and v_banque is not null then$a$,
  $n$  elsif secoto_private.virement_vers_transporteur(new) then  -- 164 : virement direct au transporteur
    update public.payments set virement_direct = true, reglement_echeance = null, updated_at = now() where id = v_payment.id;
    v_banque := secoto_private.iban_transporteur(new.assigned_partner_id);
    v_corps := format(E'Bonjour,\n\nVotre véhicule a été livré (commande %s). Merci de régler %s par virement, directement au transporteur :\n\n  Titulaire : %s\n  IBAN : %s%s\n  Référence à indiquer : %s\n\nLe transporteur confirme la réception dans l''application. Rien n''est prélevé sur votre carte tant qu''il confirme votre virement ; s''il indique ne pas l''avoir reçu, la carte enregistrée lors de votre réservation est prélevée du même montant.\n\nUne question ? Répondez à cet e-mail.\n\nL''Équipe SECOTO',
      new.public_ref, v_montant, v_banque ->> 'titulaire', v_banque ->> 'iban',
      coalesce(E'\n  BIC : ' || (v_banque ->> 'bic'), ''), new.public_ref);
    perform secoto_private.notify_event(new.account_id, 'payment', 'Véhicule livré : réglez par virement',
      format('Commande %s livrée. Virez %s directement au transporteur (%s, IBAN %s, référence %s). Les coordonnées sont aussi dans votre commande.',
        new.public_ref, v_montant, v_banque ->> 'titulaire', v_banque ->> 'iban', new.public_ref),
      null, 'courses', 'od-reglement-livraison:' || new.id::text, new.id);
    if v_email is not null then
      insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
      values (new.account_id, v_email, format('SECOTO — virement de %s pour la commande %s', v_montant, new.public_ref), v_corps,
              'od-reglement-virement:' || new.id::text)
      on conflict (event_key) do nothing;
    end if;
    perform secoto_private.notify_event(new.assigned_partner_id, 'payment', 'Virement du client à confirmer',
      format('Commande %s : le client vous vire %s directement sur votre compte (référence %s). Dès réception, confirmez-le dans l''application (Missions proposées → Règlements). Marge SECOTO à reverser : %s.',
        new.public_ref, v_montant, new.public_ref, secoto_private.reglement_eur(new.client_price_cents - new.partner_pay_cents)),
      new.mission_id, 'offre', 'od-reglement-virement-direct:' || new.id::text, new.id);
  elsif new.mode_reglement = 'virement' and v_banque is not null then$n$);

-- 4. PAS DE PRÉLÈVEMENT TANT QUE LE TRANSPORTEUR N'A PAS DIT « NON REÇU » -------------
select secoto_private.mig074_patch('public.secoto_reglements_a_debiter(integer)'::regprocedure,
  $a$and (o.mode_reglement is distinct from 'especes' or p.especes_statut = 'non_recu')$a$,
  $n$and (o.mode_reglement is distinct from 'especes' or p.especes_statut = 'non_recu')
       and (not p.virement_direct or p.especes_statut = 'non_recu')  -- 164$n$);

-- 5. DÉCLARATION DU TRANSPORTEUR : VIREMENT REÇU / PAS REÇU --------------------------
-- (le statut réutilise la colonne especes_statut : recu | non_recu)
create or replace function public.secoto_reglement_virement_direct(p_order_id uuid, p_recu boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := secoto_private.assert_authenticated();
  v_order public.transport_orders%rowtype;
  v_payment public.payments%rowtype;
  v_marge integer;
  v_jours integer := secoto_private.reglement_num('delai_commission_jours', 7)::int;
  v_delai integer := secoto_private.reglement_num('delai_especes_non_recu_h', 24)::int;
begin
  select * into v_order from public.transport_orders o where o.id = p_order_id for update;
  if not found or not (v_order.assigned_partner_id = v_user
       or v_order.assigned_partner_id = secoto_private.reglement_payee(v_user)
       or exists (select 1 from public.missions m where m.id = v_order.mission_id and m.assigned_transporter_id = v_user)) then
    raise exception 'Commande introuvable.' using errcode = 'P0002';
  end if;
  select * into v_payment from public.payments p where p.id = v_order.payment_id for update;
  if not coalesce(v_payment.virement_direct, false) then
    raise exception 'Cette commande ne se règle pas par virement direct.';
  end if;
  if v_order.status <> 'delivered' then raise exception 'Confirmez d''abord la livraison du véhicule.'; end if;
  if v_payment.especes_statut is not null or v_payment.status = 'paid' then
    return jsonb_build_object('result', 'deja_declare', 'statut', v_payment.especes_statut);
  end if;

  if p_recu then
    update public.payments set especes_statut = 'recu', especes_declare_at = now(), status = 'cancelled',
           released_at = coalesce(released_at, now()), last_error = 'Réglé par virement direct au transporteur', updated_at = now()
     where id = v_payment.id;
    -- Le transporteur a tout encaissé : aucun versement de SECOTO pour cette mission.
    update public.partner_payouts set status = 'cancelled', last_error = 'Réglé par virement direct du client'
     where order_id = v_order.id and kind = 'mission' and status in ('to_pay', 'failed');
    v_marge := greatest(v_order.client_price_cents - v_order.partner_pay_cents, 0);
    if v_marge > 0 then
      insert into public.commissions_dues(order_id, partner_id, amount_cents, due_at)
      values (v_order.id, v_order.assigned_partner_id, v_marge, now() + make_interval(days => v_jours))
      on conflict (order_id) do nothing;
      perform secoto_private.notify_event(v_order.assigned_partner_id, 'payment', format('%s dû à SECOTO', secoto_private.reglement_eur(v_marge)),
        format('Commande %s : merci, virement reçu. Réglez la marge SECOTO de %s sous %s jours (bouton « Payer », carte ou virement). Passé ce délai, elle est retenue sur votre prochain versement et les nouvelles missions sont suspendues.',
          v_order.public_ref, secoto_private.reglement_eur(v_marge), v_jours),
        v_order.mission_id, 'offre', 'od-commission-due:' || v_order.id::text, v_order.id);
    end if;
    perform secoto_private.notify_event(v_order.account_id, 'payment', 'Paiement reçu',
      format('Commande %s : le transporteur confirme la réception de votre virement. Rien n''a été prélevé sur votre carte. Merci !', v_order.public_ref),
      null, 'courses', 'od-virement-direct-recu:' || v_order.id::text, v_order.id);
    perform secoto_private.audit('virement_direct_recu', 'transport_order', v_order.id::text, jsonb_build_object('marge_cents', v_marge));
    return jsonb_build_object('result', 'recu', 'commission_cents', v_marge);
  end if;

  update public.payments set especes_statut = 'non_recu', especes_declare_at = now(),
         reglement_echeance = now() + make_interval(hours => v_delai), updated_at = now()
   where id = v_payment.id;
  perform secoto_private.notify_event(v_order.account_id, 'payment_failed', 'Virement non reçu',
    format('Commande %s : le transporteur indique ne pas avoir reçu votre virement. Votre carte enregistrée sera prélevée de %s dans %s h. Vous avez déjà viré ? Contactez SECOTO tout de suite.',
      v_order.public_ref, secoto_private.reglement_eur(v_order.client_price_cents), v_delai),
    null, 'courses', 'od-virement-direct-non-recu:' || v_order.id::text, v_order.id);
  perform secoto_private.notify_admins_event('payment_failed', 'Virement direct non reçu',
    format('%s · %s : le transporteur déclare ne pas avoir reçu le virement du client. Carte du client prélevée dans %s h.',
      v_order.public_ref, secoto_private.reglement_eur(v_order.client_price_cents), v_delai),
    'requests', 'od-virement-direct-non-recu-admin:' || v_order.id::text, v_order.id);
  perform secoto_private.audit('virement_direct_non_recu', 'transport_order', v_order.id::text, '{}'::jsonb);
  return jsonb_build_object('result', 'non_recu');
end;
$$;
revoke all on function public.secoto_reglement_virement_direct(uuid, boolean) from public, anon;
grant execute on function public.secoto_reglement_virement_direct(uuid, boolean) to authenticated;

-- 6. CÔTÉ TRANSPORTEUR : VIREMENTS À CONFIRMER --------------------------------------
select secoto_private.mig074_patch('public.secoto_mes_reglements()'::regprocedure,
  $a$    'commissions', coalesce((select jsonb_agg(jsonb_build_object($a$,
  $n$    -- 164 : virements directs du client à confirmer.
    'virements_a_confirmer', coalesce((select jsonb_agg(jsonb_build_object(
        'order_id', o.id, 'public_ref', o.public_ref, 'montant_cents', o.client_price_cents,
        'marge_cents', greatest(o.client_price_cents - o.partner_pay_cents, 0),
        'livre_le', o.updated_at) order by o.updated_at desc)
      from public.transport_orders o join public.payments p on p.id = o.payment_id
      where o.status = 'delivered' and p.virement_direct and p.especes_statut is null
        and p.status in ('requires_capture', 'capture_failed')
        and (o.assigned_partner_id in (v_user, v_payee)
             or exists (select 1 from public.missions m where m.id = o.mission_id and m.assigned_transporter_id = v_user))), '[]'::jsonb),
    'commissions', coalesce((select jsonb_agg(jsonb_build_object($n$);

-- 7. CÔTÉ CLIENT : COORDONNÉES DU TRANSPORTEUR DANS LA COMMANDE -----------------------
select secoto_private.mig074_patch('secoto_private.order_client_json(public.transport_orders)'::regprocedure,
  $a$then secoto_private.reglement_iban() || jsonb_build_object('reference', o.public_ref) end,$a$,
  $n$then case when coalesce(p.virement_direct, false)  -- 164 : virement direct au transporteur
                 then secoto_private.iban_transporteur(o.assigned_partner_id) || jsonb_build_object('reference', o.public_ref, 'transporteur', true)
                 else secoto_private.reglement_iban() || jsonb_build_object('reference', o.public_ref) end end,
    'virement_direct', coalesce(p.virement_direct, false),$n$);

-- E-mail « véhicule arrivé » : le bon texte pour le virement direct.
select secoto_private.mig074_patch('secoto_private.email_client_etape(public.transport_orders,text)'::regprocedure,
  $a$then 'Les coordonnées du virement vous sont envoyées dans un e-mail séparé. Sans virement reçu sous 48 h, la carte enregistrée sera prélevée.'$a$,
  $n$then case when secoto_private.virement_vers_transporteur(p_order) then 'Le règlement se fait par virement, directement au transporteur : ses coordonnées vous sont envoyées dans un e-mail séparé. Rien n''est prélevé sur votre carte tant qu''il confirme votre virement.' else 'Les coordonnées du virement vous sont envoyées dans un e-mail séparé. Sans virement reçu sous 48 h, la carte enregistrée sera prélevée.' end  -- 164$n$);

notify pgrst, 'reload schema';

-- Pour allumer (Nawfal) :
--   update public.secoto_feature_flags set enabled = true where key = 'virement_transporteur';
