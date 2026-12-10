-- ============================================================================
-- SECOTO 182 — Virement direct au transporteur : IBAN visible dès le chargement
-- ----------------------------------------------------------------------------
-- Avant : le client ne voyait l'IBAN du transporteur qu'à la livraison
-- (e-mail + notification + commande). Il ne pouvait pas préparer son virement.
-- Désormais, dès que le véhicule est chargé (statut « picked_up ») :
--   1. la commande du client affiche le titulaire (nom et prénom du compte
--      bancaire du transporteur), l'IBAN, le BIC et la référence ;
--   2. le client reçoit une notification et un e-mail avec ces coordonnées,
--      en précisant que le virement se fait UNE FOIS LE VÉHICULE LIVRÉ.
-- Rien ne change à la livraison (même e-mail, même confirmation par le
-- transporteur, même carte en garantie). Aucun prix ni paiement modifié.
-- Rejouable sans effet (mig074_patch ignore un ajout déjà présent).
-- ============================================================================

-- 1. Commande du client : coordonnées visibles dès le chargement ---------------
select secoto_private.mig074_patch('secoto_private.order_client_json(public.transport_orders)'::regprocedure,
  'o.mode_reglement = ''virement'' and o.status = ''delivered''',
  'o.mode_reglement = ''virement'' and (o.status = ''delivered'' or (o.status = ''picked_up'' and secoto_private.virement_vers_transporteur(o)))');

select secoto_private.mig074_patch('secoto_private.order_client_json(public.transport_orders)'::regprocedure,
  'then case when coalesce(p.virement_direct, false)  -- 164',
  'then case when coalesce(p.virement_direct, false) or o.status = ''picked_up''  -- 182 : dès le chargement ; 164');

-- 2. Au chargement : notification + e-mail au client avec l'IBAN ---------------
create or replace function secoto_private.trg_virement_iban_chargement()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare
  v_payment public.payments%rowtype;
  v_banque jsonb;
  v_email text;
  v_montant text;
begin
  if new.status <> 'picked_up' or old.status = 'picked_up' then return new; end if;
  if not secoto_private.virement_vers_transporteur(new) then return new; end if;
  select * into v_payment from public.payments p where p.id = new.payment_id;
  if not found or not coalesce(v_payment.debit_a_livraison, false)
     or v_payment.status not in ('requires_capture', 'capture_failed') then
    return new;
  end if;
  v_banque := secoto_private.iban_transporteur(new.assigned_partner_id);
  if v_banque is null then return new; end if;
  v_montant := secoto_private.reglement_eur(new.client_price_cents);
  select a.email into v_email from public.accounts a where a.id = new.account_id;

  perform secoto_private.notify_event(new.account_id, 'payment', 'Véhicule chargé : préparez votre virement',
    format('Commande %s : votre véhicule est chargé. Préparez votre virement de %s au transporteur (%s, IBAN %s, référence %s), à effectuer une fois votre véhicule livré. Les coordonnées sont aussi dans votre commande.',
      new.public_ref, v_montant, v_banque ->> 'titulaire', v_banque ->> 'iban', new.public_ref),
    null, 'courses', 'od-virement-iban-chargement:' || new.id::text, new.id);

  if v_email is not null then
    insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
    values (new.account_id, v_email,
      format('SECOTO — votre véhicule est chargé : coordonnées pour votre virement (commande %s)', new.public_ref),
      format(E'Bonjour,\n\nVotre véhicule vient d''être chargé par le transporteur (commande %s).\n\nVous pouvez dès maintenant préparer votre virement de %s, à faire directement au transporteur UNE FOIS VOTRE VÉHICULE LIVRÉ :\n\n  Titulaire : %s\n  IBAN : %s%s\n  Montant : %s\n  Référence à indiquer : %s\n\nAstuce : ajoutez ce bénéficiaire dans votre banque dès aujourd''hui, le virement instantané sera ensuite immédiat le jour de la livraison.\n\nCes coordonnées restent affichées dans votre commande, dans l''application. Rien n''est prélevé sur votre carte tant que le transporteur confirme votre virement.\n\nUne question ? Répondez à cet e-mail.\n\nL''Équipe SECOTO',
        new.public_ref, v_montant, v_banque ->> 'titulaire', v_banque ->> 'iban',
        coalesce(E'\n  BIC : ' || (v_banque ->> 'bic'), ''), v_montant, new.public_ref),
      'od-virement-iban-chargement:' || new.id::text)
    on conflict (event_key) do nothing;
  end if;
  return new;
end;
$f$;
revoke all on function secoto_private.trg_virement_iban_chargement() from public, anon, authenticated;

drop trigger if exists trg_secoto_virement_iban_chargement on public.transport_orders;
create trigger trg_secoto_virement_iban_chargement
  after update of status on public.transport_orders
  for each row execute function secoto_private.trg_virement_iban_chargement();
