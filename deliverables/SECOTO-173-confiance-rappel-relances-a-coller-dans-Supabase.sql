-- ============================================================================
-- SECOTO 173 — Confiance et conversion (décision de Nawfal du 08/12/2026)
-- ----------------------------------------------------------------------------
-- Depuis l'empreinte bancaire (172), tout doit rassurer le client :
--  1. « Être rappelé » : depuis l'écran de prix, le client (avec ou sans
--     compte) demande un rappel ; SECOTO reçoit une alerte avec son numéro et
--     le moment souhaité. Une alerte au plus toutes les 10 minutes par devis.
--  2. Notifications de l'empreinte : « convoyeur » pour un convoyage,
--     « transporteur » pour un plateau.
--  3. Relances SMS à J+1 et J+3 des devis non réservés (téléphone connu) :
--     prix, lien de reprise, rappel « rien n'est débité avant la livraison ».
--     Le devis expiré est réactivé au même prix (72 h), comme les relances
--     e-mail (106). Au plus 2 SMS de relance, jamais la nuit, mention STOP.
--     Interrupteur : app_settings.relances_devis.sms_actif.
-- Aucun prix ni paiement modifié. Migration rejouable.
-- ============================================================================

-- 1. Être rappelé -------------------------------------------------------------
alter table public.transport_quotes add column if not exists rappel_demande_at timestamptz;
alter table public.transport_quotes add column if not exists rappel_moment text;

create or replace function public.secoto_demande_rappel(
  p_quote_id uuid, p_token text, p_telephone text, p_moment text default 'maintenant')
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  q public.transport_quotes%rowtype;
  v_tel text := secoto_private.tel_propre(p_telephone);
  v_moment text := case when p_moment in ('maintenant', 'soir', 'demain') then p_moment else 'maintenant' end;
  v_libelle text;
  v_prix text;
begin
  select * into q from public.transport_quotes where id = p_quote_id for update;
  -- Le devis doit appartenir à l'appelant : jeton du devis sans compte, ou son compte.
  if not found
     or not ((p_token is not null and q.anon_token is not null and q.anon_token = p_token)
             or (auth.uid() is not null and q.account_id = auth.uid())) then
    raise exception 'Devis introuvable.';
  end if;
  v_tel := coalesce(v_tel, secoto_private.tel_propre(q.contact_phone),
                    (select secoto_private.tel_propre(a.phone) from public.accounts a where a.id = q.account_id));
  if v_tel is null then raise exception 'Indiquez votre numéro de téléphone pour être rappelé.'; end if;

  if q.rappel_demande_at is not null and q.rappel_demande_at > now() - interval '10 minutes' then
    return jsonb_build_object('ok', true, 'deja', true);
  end if;

  update public.transport_quotes
     set rappel_demande_at = now(), rappel_moment = v_moment,
         contact_phone = coalesce(contact_phone, v_tel), contact_at = coalesce(contact_at, now())
   where id = q.id;

  v_libelle := case v_moment when 'soir' then 'ce soir' when 'demain' then 'demain matin' else 'dès que possible' end;
  v_prix := case when q.client_price_cents is not null
                 then to_char(q.client_price_cents / 100.0, 'FM999990D00') || ' €' else 'devis à établir' end;
  perform secoto_private.notify_admins_event('new_request', '📞 Rappel demandé (' || v_libelle || ')',
    format('%s → %s · %s · %s · %s', q.pickup ->> 'city', q.delivery ->> 'city',
           coalesce(q.vehicle ->> 'model', 'véhicule'), v_prix, v_tel),
    'requests', 'quote-rappel:' || q.id::text || ':' || floor(extract(epoch from now()) / 600)::bigint, q.id);
  return jsonb_build_object('ok', true, 'moment', v_moment);
end;
$f$;
revoke all on function public.secoto_demande_rappel(uuid, text, text, text) from public;
grant execute on function public.secoto_demande_rappel(uuid, text, text, text) to anon, authenticated;

-- 2. Empreinte : « convoyeur » ou « transporteur » ----------------------------
create or replace function secoto_private.trg_empreinte_programmer()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare
  v_payment public.payments%rowtype;
  v_due timestamptz;
  v_montant text;
  v_qui text := case when new.mode = 'convoyage' then 'convoyeur' else 'transporteur' end;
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
    perform secoto_private.notify_event(new.account_id, 'payment', initcap(v_qui) || ' confirmé : validez Klarna',
      format('Commande %s : votre %s est confirmé. Validez maintenant votre paiement Klarna de %s depuis votre commande. Rien n''est débité avant la livraison de votre véhicule.',
        new.public_ref, v_qui, v_montant),
      new.mission_id, 'courses', 'od-empreinte-klarna:' || new.id::text, new.id);
  else
    -- Une réservation carte dure 7 jours : 5 jours avant l'enlèvement au plus tôt.
    v_due := greatest(now(), coalesce(new.pickup_at, now()) - interval '5 days');
    update public.payments set empreinte_statut = 'a_faire', empreinte_due_at = v_due, updated_at = now()
     where id = v_payment.id;
    perform secoto_private.notify_event(new.account_id, 'payment', initcap(v_qui) || ' confirmé',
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

select secoto_private.mig074_patch('public.secoto_empreinte_resultat(uuid,text,text,timestamptz,text)'::regprocedure,
  ' : le transporteur attend cette garantie pour charger votre véhicule.',
  ' : votre véhicule est pris en charge dès que le paiement est garanti.');

-- 3. Relances SMS J+1 et J+3 -------------------------------------------------
update public.app_settings
   set value = value || jsonb_build_object('sms_actif', true, 'sms_heures', jsonb_build_array(9, 20))
 where key = 'relances_devis' and not (value ? 'sms_actif');

create or replace function public.secoto_devis_relances_sms(p_limit integer default 30)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_cfg jsonb;
  v_heure integer := extract(hour from now() at time zone 'Europe/Paris')::int;
  r record;
  v_token text;
  v_jusqu_au timestamptz;
  v_texte text;
  v_lien text;
  v_n integer := 0;
begin
  select value into v_cfg from public.app_settings where key = 'relances_devis';
  if not coalesce((v_cfg ->> 'sms_actif')::boolean, false) then return jsonb_build_object('sms', 0, 'actif', false); end if;
  -- Jamais la nuit ni trop tôt : entre 9 h et 20 h (heure de Paris) par défaut.
  if v_heure < coalesce((v_cfg #>> '{sms_heures,0}')::int, 9) or v_heure >= coalesce((v_cfg #>> '{sms_heures,1}')::int, 20) then return jsonb_build_object('sms', 0, 'nuit', true); end if;

  for r in
    select q.id, q.anon_token, q.client_price_cents, q.valid_until, q.status, q.manual_reason, q.account_id,
           q.pickup ->> 'city' as ville_a, q.delivery ->> 'city' as ville_b,
           coalesce(nullif(q.contact_phone, ''), a.phone) as tel,
           case when q.created_at <= now() - interval '70 hours' then 3 else 1 end as jour
      from public.transport_quotes q
      left join public.accounts a on a.id = q.account_id
     where q.status in ('priced', 'manual_priced', 'expired')
       and q.supprime_le is null and coalesce(q.client_price_cents, 0) > 0
       and (q.created_at between now() - interval '48 hours' and now() - interval '22 hours'
            or q.created_at between now() - interval '96 hours' and now() - interval '70 hours')
       and (q.pickup_at is null or q.pickup_at > now() + interval '24 hours')
       and not exists (select 1 from public.transport_orders o where o.quote_id = q.id)
       and secoto_private.tel_international(coalesce(nullif(q.contact_phone, ''), a.phone)) is not null
       and not exists (select 1 from public.sms_outbox m
                        where m.event_key = 'devis-sms-j' || (case when q.created_at <= now() - interval '70 hours' then 3 else 1 end)::text || ':' || q.id::text)
     order by q.created_at
     limit greatest(coalesce(p_limit, 30), 1)
  loop
    v_token := r.anon_token;
    if v_token is null then
      update public.transport_quotes
         set anon_token = replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')
       where id = r.id returning anon_token into v_token;
    end if;
    -- Devis expiré : réactivé au même prix pour 72 h (comme les relances e-mail).
    v_jusqu_au := greatest(coalesce(r.valid_until, now()), now() + interval '72 hours');
    update public.transport_quotes
       set status = case when status = 'expired' then case when manual_reason is null then 'priced' else 'manual_priced' end else status end,
           valid_until = v_jusqu_au, updated_at = now()
     where id = r.id;
    v_lien := 'https://app.secoto-transport.fr/?reprendre=' || v_token;
    v_texte := case r.jour
      when 1 then format('SECOTO : votre transport %s → %s à %s € est toujours disponible. Vous ne payez rien avant la livraison : 0 € aujourd''hui, débité seulement une fois votre véhicule livré. Réservez : %s Une question ? 07 83 27 82 31. STOP : [STOP CODE]',
                         r.ville_a, r.ville_b, to_char(r.client_price_cents / 100.0, 'FM999990'), v_lien)
      else format('SECOTO : dernier rappel pour votre transport %s → %s : %s €, prix garanti jusqu''au %s. Professionnels validés par SECOTO, état des lieux photo, paiement à la livraison. %s STOP : [STOP CODE]',
                  r.ville_a, r.ville_b, to_char(r.client_price_cents / 100.0, 'FM999990'),
                  to_char(v_jusqu_au at time zone 'Europe/Paris', 'DD/MM'), v_lien) end;
    insert into public.sms_outbox(account_id, to_phone, body, event_key, sms_type)
    values (r.account_id, secoto_private.tel_international(r.tel), left(v_texte, 600),
            'devis-sms-j' || r.jour::text || ':' || r.id::text, 'marketing')
    on conflict (event_key) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  return jsonb_build_object('sms', v_n);
end;
$f$;
revoke all on function public.secoto_devis_relances_sms(integer) from public, anon, authenticated;
grant execute on function public.secoto_devis_relances_sms(integer) to service_role;
