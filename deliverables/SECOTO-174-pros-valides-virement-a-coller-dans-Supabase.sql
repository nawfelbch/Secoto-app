-- ============================================================================
-- SECOTO 174 — Pros validés : réservation sans carte, virement après livraison
-- (décision de Nawfal du 08/12/2026, étape 2 du plan « confiance »).
-- ----------------------------------------------------------------------------
-- SECOTO valide à la main un compte pro (SIREN vérifié) dans Admin → Clients
-- pros. Ce pro peut ensuite réserver SANS carte : mode « virement », aucune
-- empreinte (172), la course part tout de suite aux transporteurs et elle est
-- « garantie » pour eux (SECOTO en prend le risque). À la livraison, le pro
-- reçoit l'IBAN de SECOTO ; SECOTO confirme « Virement reçu » comme avant.
-- Jamais de Klarna pour un pro (143). Facture SECOTO inchangée (293 B).
-- Aucun prix modifié. Migration rejouable.
-- ============================================================================

alter table public.accounts add column if not exists pro_valide_at timestamptz;
alter table public.accounts add column if not exists pro_valide_par uuid;
alter table public.payments add column if not exists virement_pro boolean not null default false;

-- Délai de virement laissé au pro après la livraison (jours).
update public.app_settings
   set value = value || jsonb_build_object('delai_virement_pro_j', 7)
 where key = 'reglement_arrivee' and not (value ? 'delai_virement_pro_j');

create or replace function secoto_private.pro_valide(p_account uuid)
returns boolean language sql stable security definer set search_path = ''
as $f$
  select exists (select 1 from public.accounts a where a.id = p_account and a.pro_valide_at is not null and a.client_type = 'pro');
$f$;
revoke all on function secoto_private.pro_valide(uuid) from public, anon, authenticated;

-- 1. Validation par SECOTO -----------------------------------------------------
create or replace function public.secoto_admin_pro_valider(p_account_id uuid, p_valide boolean)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_admin uuid := secoto_private.assert_admin();
  v_compte public.accounts%rowtype;
  v_siren text;
begin
  select * into v_compte from public.accounts a where a.id = p_account_id for update;
  if not found or v_compte.role <> 'client' or v_compte.client_type is distinct from 'pro' then
    raise exception 'Compte professionnel introuvable.';
  end if;
  if not coalesce(p_valide, false) then
    update public.accounts set pro_valide_at = null, pro_valide_par = null, updated_at = now() where id = p_account_id;
    perform secoto_private.audit('pro_valide_retire', 'account', p_account_id::text, '{}'::jsonb);
    return jsonb_build_object('result', 'retire');
  end if;
  v_siren := regexp_replace(coalesce(v_compte.billing_siren,
               (select b.siren from public.business_members m join public.business_accounts b on b.id = m.business_id
                 where m.account_id = p_account_id and coalesce(b.kind, '') <> 'transporteur' limit 1), ''), '\D', '', 'g');
  if length(v_siren) not in (9, 14) then
    raise exception 'SIREN ou SIRET manquant : renseignez-le avant de valider ce compte.';
  end if;
  if v_compte.pro_valide_at is not null then return jsonb_build_object('result', 'deja'); end if;
  update public.accounts set pro_valide_at = now(), pro_valide_par = v_admin, updated_at = now() where id = p_account_id;
  perform secoto_private.audit('pro_valide', 'account', p_account_id::text, jsonb_build_object('siren', v_siren));
  perform secoto_private.notify_event(p_account_id, 'order_update', 'Compte professionnel validé',
    'Votre compte professionnel est validé par SECOTO : vous pouvez réserver sans carte et régler par virement après la livraison.',
    null, 'courses', 'pro-valide:' || p_account_id::text, null);
  return jsonb_build_object('result', 'valide');
end;
$f$;
revoke all on function public.secoto_admin_pro_valider(uuid, boolean) from public, anon;
grant execute on function public.secoto_admin_pro_valider(uuid, boolean) to authenticated;

-- 2. Réserver sans carte (pro validé) ---------------------------------------------
create or replace function public.secoto_od_reserver_virement_pro(p_order_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_user uuid := secoto_private.assert_authenticated();
  v_order public.transport_orders%rowtype;
  v_payment public.payments%rowtype;
begin
  select * into v_order from public.transport_orders o where o.id = p_order_id for update;
  if not found or not (v_order.account_id = v_user or (v_order.business_id is not null and secoto_private.is_business_member(v_order.business_id, v_user))) then
    raise exception 'Commande introuvable.' using errcode = 'P0002';
  end if;
  if not secoto_private.pro_valide(v_order.account_id) then
    raise exception 'Le virement sans carte est réservé aux comptes professionnels validés par SECOTO.';
  end if;
  if secoto_private.reglement_iban() is null then raise exception 'Le virement n''est pas disponible pour le moment.'; end if;
  select * into v_payment from public.payments p where p.id = v_order.payment_id for update;
  if v_order.funding <> 'card' or v_payment.id is null or not coalesce(v_payment.debit_a_livraison, false)
     or not coalesce(v_payment.debit_a_confirmation, false) then
    raise exception 'Cette commande se règle déjà autrement.';
  end if;
  if v_payment.virement_pro and v_order.status <> 'awaiting_payment' then
    return jsonb_build_object('order', secoto_private.order_client_json(v_order), 'deja', true);
  end if;
  if v_order.status <> 'awaiting_payment' or v_payment.status not in ('pending', 'failed') then
    raise exception 'Cette commande est déjà envoyée aux transporteurs.';
  end if;

  -- « requires_capture » sans carte : à encaisser par virement, jamais prélevé
  -- (secoto_reglements_a_debiter exige une carte ou une empreinte).
  update public.payments
     set status = 'requires_capture', authorized_at = coalesce(authorized_at, now()),
         virement_pro = true, empreinte_statut = 'dispensee', last_error = null, updated_at = now()
   where id = v_payment.id;
  update public.transport_orders set mode_reglement = 'virement', updated_at = now()
   where id = v_order.id;
  perform secoto_private.od_open_dispatch(v_order.id);
  perform secoto_private.audit('reservation_virement_pro', 'transport_order', v_order.id::text, '{}'::jsonb);
  perform secoto_private.notify_event(v_order.account_id, 'order_update', 'Demande envoyée aux transporteurs',
    format('Commande %s : votre demande est envoyée aux transporteurs validés par SECOTO. Vous réglez %s par virement après la livraison.',
      v_order.public_ref, secoto_private.reglement_eur(v_payment.amount_cents)),
    null, 'courses', 'od-virement-pro:' || v_order.id::text, v_order.id);
  select * into v_order from public.transport_orders o where o.id = p_order_id;
  return jsonb_build_object('order', secoto_private.order_client_json(v_order));
end;
$f$;
revoke all on function public.secoto_od_reserver_virement_pro(uuid) from public, anon;
grant execute on function public.secoto_od_reserver_virement_pro(uuid) to authenticated;

-- 3. Acceptation du transporteur : pas de carte exigée pour un virement pro ---------
select secoto_private.mig074_patch('public.secoto_reglement_confirmer(uuid)'::regprocedure,
  'or v_payment.saved_payment_method_id is null then',
  'or (v_payment.saved_payment_method_id is null and not v_payment.virement_pro) then');

-- 4. À la livraison : IBAN de SECOTO, délai pro, jamais de prélèvement ------------
select secoto_private.mig074_patch('secoto_private.trg_reglement_livraison()'::regprocedure,
  'elsif secoto_private.virement_vers_transporteur(new) then',
  $p$elsif v_payment.virement_pro and v_banque is not null then
    v_delai := secoto_private.reglement_num('delai_virement_pro_j', 7)::int;
    update public.payments set reglement_echeance = null, updated_at = now() where id = v_payment.id;
    v_corps := format(E'Bonjour,\n\nVotre véhicule a été livré (commande %s). Merci de régler %s par virement sous %s jours :\n\n  Titulaire : %s\n  IBAN : %s%s\n  Référence à indiquer : %s\n\nVotre facture est disponible dans l''application.\n\nUne question ? Répondez à cet e-mail.\n\nL''Équipe SECOTO',
      new.public_ref, v_montant, v_delai, v_banque ->> 'titulaire', v_banque ->> 'iban',
      coalesce(E'\n  BIC : ' || (v_banque ->> 'bic'), ''), new.public_ref);
    perform secoto_private.notify_event(new.account_id, 'payment', 'Véhicule livré : réglez par virement',
      format('Commande %s livrée. Virez %s à SECOTO sous %s jours (IBAN %s, référence %s).', new.public_ref, v_montant, v_delai, v_banque ->> 'iban', new.public_ref),
      null, 'courses', 'od-reglement-livraison:' || new.id::text, new.id);
    if v_email is not null then
      insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
      values (new.account_id, v_email, format('SECOTO — virement de %s pour la commande %s', v_montant, new.public_ref), v_corps,
              'od-reglement-virement:' || new.id::text)
      on conflict (event_key) do nothing;
    end if;
    perform secoto_private.notify_admins_event('payment', 'Virement pro attendu',
      format('Commande %s livrée : virement de %s attendu sous %s jours (client pro validé, sans carte).', new.public_ref, v_montant, v_delai),
      'requests', 'od-virement-pro-attendu:' || new.id::text, new.id);
  elsif secoto_private.virement_vers_transporteur(new) then$p$);

-- 5. Admin → Clients pros : statut de validation -----------------------------------
select secoto_private.mig074_patch('public.secoto_admin_clients_pros()'::regprocedure,
  '''carte_enregistree'', p.stripe_customer_id is not null,',
  '''carte_enregistree'', p.stripe_customer_id is not null, ''pro_valide_at'', p.pro_valide_at,');

-- 6. Le client connaît son statut (écran de réservation) -----------------------------
create or replace function public.secoto_mon_statut_pro()
returns jsonb language sql stable security definer set search_path = ''
as $f$
  select jsonb_build_object('valide', secoto_private.pro_valide(auth.uid()),
                            'virement', secoto_private.reglement_iban() is not null);
$f$;
revoke all on function public.secoto_mon_statut_pro() from public, anon;
grant execute on function public.secoto_mon_statut_pro() to authenticated;
