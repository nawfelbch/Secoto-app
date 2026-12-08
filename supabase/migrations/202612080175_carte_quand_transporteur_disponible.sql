-- ============================================================================
-- SECOTO 175 — « Je suis disponible » : la carte n'est demandée au particulier
-- que lorsqu'un transporteur est disponible (test A/B, décision de Nawfal du
-- 08/12/2026, étape 3 du plan « confiance »).
-- ----------------------------------------------------------------------------
-- Groupe « carte_plus_tard » (la moitié des réservations de particuliers) :
--  1. le client envoie sa demande SANS carte (secoto_od_envoyer_sans_carte) ;
--  2. un transporteur qui « accepte » se déclare seulement disponible
--     (od_disponibilites) : rien n'est attribué, sa journée n'est pas bloquée ;
--  3. le client est prévenu : « un transporteur est disponible, garantissez
--     votre paiement » ; relance + alerte SECOTO après 2 h ;
--  4. carte enregistrée -> la mission est confirmée au premier transporteur
--     disponible encore éligible ; ensuite empreinte et débit à la livraison
--     comme d'habitude (172).
-- Groupe « carte_maintenant » : circuit actuel (carte à la réservation).
-- Jamais pour un pro ni un compte entreprise. Interrupteur :
-- app_settings.carte_differee.actif. Rapport :
--   select * from secoto_private.rapport_ab_carte(30);
-- Aucun prix modifié, aucun débit ajouté. Migration rejouable.
-- ============================================================================

alter table public.transport_orders add column if not exists carte_differee boolean not null default false;
alter table public.transport_orders add column if not exists ab_groupe text;
alter table public.transport_orders add column if not exists garantie_demandee_at timestamptz;

create table if not exists public.od_disponibilites (
  order_id uuid not null references public.transport_orders(id) on delete cascade,
  partner_id uuid not null references public.accounts(id) on delete cascade,
  offer_id uuid references public.transport_offers(id) on delete set null,
  partner_pay_cents integer,
  created_at timestamptz not null default now(),
  primary key (order_id, partner_id)
);
alter table public.od_disponibilites enable row level security;
revoke all on public.od_disponibilites from anon, authenticated;

insert into public.app_settings(key, value)
values ('carte_differee', jsonb_build_object('actif', true, 'part_pct', 50, 'relance_h', 2))
on conflict (key) do nothing;

-- 1. Tirage du groupe à la réservation (particuliers seulement) ----------------
create or replace function secoto_private.trg_ab_carte_differee()
returns trigger language plpgsql security definer set search_path = ''
as $f$
declare
  v_cfg jsonb := coalesce((select value from public.app_settings where key = 'carte_differee'), '{}'::jsonb);
begin
  if not coalesce((v_cfg ->> 'actif')::boolean, false) or new.funding is distinct from 'card'
     or new.business_id is not null or new.quote_id is null
     or exists (select 1 from public.accounts a where a.id = new.account_id and a.client_type = 'pro') then
    return new;
  end if;
  -- Tirage stable par devis : 50 % (réglage part_pct) dans le groupe « carte plus tard ».
  new.carte_differee := abs(hashtext(new.quote_id::text)) % 100 < coalesce((v_cfg ->> 'part_pct')::int, 50);
  new.ab_groupe := case when new.carte_differee then 'carte_plus_tard' else 'carte_maintenant' end;
  return new;
end;
$f$;
revoke all on function secoto_private.trg_ab_carte_differee() from public, anon, authenticated;
drop trigger if exists trg_secoto_ab_carte_differee on public.transport_orders;
create trigger trg_secoto_ab_carte_differee before insert on public.transport_orders
  for each row execute function secoto_private.trg_ab_carte_differee();

-- 2. Le client envoie sa demande sans carte -------------------------------------
create or replace function public.secoto_od_envoyer_sans_carte(p_order_id uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_user uuid := secoto_private.assert_authenticated();
  v_order public.transport_orders%rowtype;
  v_payment public.payments%rowtype;
begin
  select * into v_order from public.transport_orders o where o.id = p_order_id for update;
  if not found or v_order.account_id <> v_user then raise exception 'Commande introuvable.' using errcode = 'P0002'; end if;
  if not v_order.carte_differee then raise exception 'Enregistrez votre carte pour envoyer cette demande.'; end if;
  select * into v_payment from public.payments p where p.id = v_order.payment_id for update;
  if v_payment.id is null or not coalesce(v_payment.debit_a_livraison, false) then
    raise exception 'Enregistrez votre carte pour envoyer cette demande.';
  end if;
  if v_order.status = 'searching_partner' then
    return jsonb_build_object('order', secoto_private.order_client_json(v_order), 'deja', true);
  end if;
  if v_order.status <> 'awaiting_payment' then raise exception 'Cette demande est déjà traitée.'; end if;
  perform secoto_private.od_open_dispatch(v_order.id);
  perform secoto_private.audit('envoi_sans_carte', 'transport_order', v_order.id::text, '{}'::jsonb);
  perform secoto_private.notify_event(v_order.account_id, 'order_update', 'Demande envoyée aux transporteurs',
    format('Commande %s : votre demande est envoyée aux transporteurs validés par SECOTO. Dès que l''un d''eux est disponible, nous vous prévenons pour garantir votre paiement. Vous ne payez rien tant que votre véhicule n''est pas livré.', v_order.public_ref),
    null, 'courses', 'od-sans-carte:' || v_order.id::text, v_order.id);
  select * into v_order from public.transport_orders o where o.id = p_order_id;
  return jsonb_build_object('order', secoto_private.order_client_json(v_order));
end;
$f$;
revoke all on function public.secoto_od_envoyer_sans_carte(uuid) from public, anon;
grant execute on function public.secoto_od_envoyer_sans_carte(uuid) to authenticated;

-- 3. Le transporteur se déclare disponible (au lieu d'être attribué) ------------
create or replace function secoto_private.od_disponible(p_order_id uuid, p_offer_id uuid, p_partner uuid)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_order public.transport_orders%rowtype;
  v_quote public.transport_quotes%rowtype;
  v_email text;
  v_h integer := coalesce((select (value ->> 'relance_h')::int from public.app_settings where key = 'carte_differee'), 2);
begin
  select * into v_order from public.transport_orders o where o.id = p_order_id for update;
  insert into public.od_disponibilites(order_id, partner_id, offer_id, partner_pay_cents)
  select p_order_id, p_partner, p_offer_id, x.partner_pay_cents from public.transport_offers x where x.id = p_offer_id
  on conflict (order_id, partner_id) do nothing;
  update public.transport_offers set responded_at = coalesce(responded_at, now()) where id = p_offer_id;
  if v_order.garantie_demandee_at is null then
    update public.transport_orders set garantie_demandee_at = now(), updated_at = now() where id = p_order_id;
    select * into v_quote from public.transport_quotes q where q.id = v_order.quote_id;
    perform secoto_private.notify_event(v_order.account_id, 'payment',
      initcap(case when v_order.mode = 'convoyage' then 'convoyeur' else 'transporteur' end) || ' disponible : garantissez votre paiement',
      format('Commande %s : un %s validé par SECOTO est disponible. Garantissez votre paiement pour confirmer : le montant est réservé sur votre carte, débité seulement une fois votre véhicule livré.',
        v_order.public_ref, case when v_order.mode = 'convoyage' then 'convoyeur' else 'transporteur' end),
      null, 'courses', 'od-dispo:' || p_order_id::text, p_order_id);
    select nullif(btrim(a.email), '') into v_email from public.accounts a where a.id = v_order.account_id;
    if v_email is not null then
      insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
      values (v_order.account_id, v_email,
        format('Un %s est disponible pour votre transport %s → %s', case when v_order.mode = 'convoyage' then 'convoyeur' else 'transporteur' end,
               coalesce(v_quote.pickup ->> 'city', '?'), coalesce(v_quote.delivery ->> 'city', '?')),
        concat_ws(E'\n',
          'Bonjour,', '',
          format('Bonne nouvelle : un %s validé par SECOTO est disponible pour votre commande %s (%s → %s).',
            case when v_order.mode = 'convoyage' then 'convoyeur' else 'transporteur' end, v_order.public_ref,
            coalesce(v_quote.pickup ->> 'city', '?'), coalesce(v_quote.delivery ->> 'city', '?')), '',
          format('Pour confirmer votre transport, garantissez votre paiement dans les %s heures : connectez-vous sur https://app.secoto-transport.fr, rubrique « Mes commandes », bouton « Garantir mon paiement ».', v_h), '',
          'Le montant est seulement réservé sur votre carte : vous ne payez rien tant que votre véhicule n''est pas livré.', '',
          'Une question ? Répondez à cet e-mail ou appelez-nous au 07 83 27 82 31.', '',
          'L''Équipe SECOTO'),
        'od-dispo:' || p_order_id::text)
      on conflict (event_key) do nothing;
    end if;
  end if;
  return jsonb_build_object('result', 'disponible', 'order_id', p_order_id);
end;
$f$;
revoke all on function secoto_private.od_disponible(uuid, uuid, uuid) from public, anon, authenticated;

select secoto_private.mig074_patch('secoto_private.od_try_accept(uuid,uuid,uuid)'::regprocedure,
  'if v_order.funding = ''card'' then',
  $p$if v_order.carte_differee and v_order.funding = 'card'
     and exists (select 1 from public.payments p where p.id = v_order.payment_id
                  and p.status in ('pending', 'processing', 'failed') and coalesce(p.debit_a_livraison, false)) then
    return secoto_private.od_disponible(p_order_id, p_offer_id, p_partner);  -- 175
  end if;
  if v_order.funding = 'card' then$p$);

-- 4. Carte enregistrée : confirmation au premier transporteur disponible ---------
create or replace function secoto_private.od_garantie_recue(p_order_id uuid)
returns text language plpgsql volatile security definer set search_path = ''
as $f$
declare
  d record;
  v_order public.transport_orders%rowtype;
  v_res jsonb;
begin
  for d in select * from public.od_disponibilites x where x.order_id = p_order_id order by x.created_at loop
    continue when not secoto_private.od_partner_eligible(d.partner_id, p_order_id);
    update public.transport_orders
       set status = 'partner_locked', lock_partner_id = d.partner_id, lock_offer_id = d.offer_id,
           partner_pay_cents = coalesce(d.partner_pay_cents, partner_pay_cents),
           lock_expires_at = now() + interval '2 minutes', updated_at = now()
     where id = p_order_id and status = 'searching_partner';
    if not found then return 'etat_change'; end if;
    v_res := public.secoto_reglement_confirmer(p_order_id);
    if v_res ->> 'result' = 'confirmed' then
      select * into v_order from public.transport_orders o where o.id = p_order_id;
      perform secoto_private.notify_event(x.partner_id, 'order_update', 'Mission attribuée à un autre transporteur',
        format('Commande %s : le client a garanti son paiement et la mission a été confirmée au premier transporteur disponible. Merci pour votre réactivité.', v_order.public_ref),
        null, 'offre', 'od-dispo-perdu:' || p_order_id::text || ':' || x.partner_id::text, p_order_id)
        from public.od_disponibilites x where x.order_id = p_order_id and x.partner_id <> d.partner_id;
      perform secoto_private.audit('confirme_disponible', 'transport_order', p_order_id::text,
        jsonb_build_object('partner_id', d.partner_id));
      return 'confirme_disponible';
    end if;
    perform secoto_private.od_release_lock(p_order_id, 'garantie_confirmation_impossible');
  end loop;
  -- Personne de disponible (ou plus éligible) : la demande reste ouverte, carte en garantie.
  select * into v_order from public.transport_orders o where o.id = p_order_id;
  if not exists (select 1 from public.transport_offers x where x.order_id = p_order_id and x.status = 'sent') then
    perform secoto_private.od_broadcast(p_order_id);
  end if;
  perform secoto_private.notify_event(v_order.account_id, 'payment', 'Paiement garanti',
    format('Commande %s : votre carte est enregistrée, rien n''a été débité. Votre transport est confirmé dès qu''un transporteur valide la mission ; vous êtes prévenu aussitôt.', v_order.public_ref),
    null, 'courses', 'od-garantie-recue:' || p_order_id::text, p_order_id);
  return 'carte_enregistree';
end;
$f$;
revoke all on function secoto_private.od_garantie_recue(uuid) from public, anon, authenticated;

select secoto_private.mig074_patch('public.secoto_direct_card_saved(uuid,text,text,text)'::regprocedure,
  'elsif v_order.status = ''searching_partner''',
  $p$elsif v_order.status = 'searching_partner' and coalesce(v_order.carte_differee, false) then
      v_effect := secoto_private.od_garantie_recue(v_order.id);  -- 175
    elsif v_order.status = 'searching_partner'$p$);

-- 5. Relance du client 2 h après « transporteur disponible » + alerte SECOTO -----
create or replace function public.secoto_carte_differee_tick()
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  r record;
  v_h integer := coalesce((select (value ->> 'relance_h')::int from public.app_settings where key = 'carte_differee'), 2);
  v_n integer := 0;
begin
  for r in
    select o.id, o.account_id, o.public_ref, o.mode, a.phone
      from public.transport_orders o
      join public.payments p on p.id = o.payment_id
      join public.accounts a on a.id = o.account_id
     where o.carte_differee and o.status = 'searching_partner'
       and o.garantie_demandee_at <= now() - make_interval(hours => v_h)
       and p.status in ('pending', 'processing', 'failed')
       and not exists (select 1 from public.notifications n where n.event_key = 'od-dispo-relance:' || o.id::text)
     limit 50
  loop
    perform secoto_private.notify_event(r.account_id, 'payment', 'Votre transport attend votre confirmation',
      format('Commande %s : un %s est disponible depuis %s h. Garantissez votre paiement depuis Mes commandes pour confirmer votre transport : rien n''est débité avant la livraison.',
        r.public_ref, case when r.mode = 'convoyage' then 'convoyeur' else 'transporteur' end, v_h),
      null, 'courses', 'od-dispo-relance:' || r.id::text, r.id);
    perform secoto_private.notify_admins_event('order_update', '📞 Client à appeler : paiement non garanti',
      format('%s : transporteur disponible depuis %s h, le client n''a pas garanti son paiement. Tél. %s', r.public_ref, v_h, coalesce(r.phone, 'inconnu')),
      'requests', 'od-dispo-admin:' || r.id::text, r.id);
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('relances', v_n);
end;
$f$;
revoke all on function public.secoto_carte_differee_tick() from public, anon, authenticated;
grant execute on function public.secoto_carte_differee_tick() to service_role;

-- 6. Écrans : la commande et la proposition le disent ----------------------------
-- jsonb_build_object est limité à 100 arguments (déjà atteint) : on concatène
-- un second objet au résultat au lieu d'ajouter des arguments.
select secoto_private.mig074_patch('secoto_private.order_client_json(public.transport_orders)'::regprocedure,
  '  from public.transport_quotes q',
  '  || jsonb_build_object(''carte_differee'', o.carte_differee, ''garantie_demandee_at'', o.garantie_demandee_at)
  from public.transport_quotes q');

select secoto_private.mig074_patch('secoto_private.offer_partner_json(public.transport_offers)'::regprocedure,
  'when x.status = ''declined'' then ''declined''',
  $p$when o.status = 'searching_partner' and exists (select 1 from public.od_disponibilites d where d.order_id = o.id and d.partner_id = x.partner_id) then 'disponible'
      when x.status = 'declined' then 'declined'$p$);

select secoto_private.mig074_patch('secoto_private.offer_partner_json(public.transport_offers)'::regprocedure,
  '''mode_reglement'', o.mode_reglement,',
  $p$'mode_reglement', o.mode_reglement,
    'paiement_a_garantir', o.carte_differee and o.status = 'searching_partner'
      and coalesce((select p.status from public.payments p where p.id = o.payment_id) in ('pending', 'processing', 'failed'), false),$p$);

-- 7. Relance « réservation pas terminée » (141) : texte du groupe sans carte -----
select secoto_private.mig074_patch('secoto_private.od_relance_carte()'::regprocedure,
  '''Votre demande de transport est presque terminée : il ne reste qu''''à enregistrer votre carte bancaire.''',
  $p$case when r.carte_differee then 'Votre demande de transport est presque terminée : il ne reste qu''à l''envoyer aux transporteurs, sans carte bancaire.' else 'Votre demande de transport est presque terminée : il ne reste qu''à enregistrer votre carte bancaire.' end$p$);
select secoto_private.mig074_patch('secoto_private.od_relance_carte()'::regprocedure,
  'format(''Rien n''''est prélevé aujourd''''hui : votre carte sert seulement de garantie. Vous réglez à l''''arrivée du véhicule, %s.'', v_reglement)',
  $p$case when r.carte_differee then 'Aucune carte n''est demandée aujourd''hui : elle ne vous sera demandée que lorsqu''un transporteur sera disponible, et vous ne payez rien tant que votre véhicule n''est pas livré.' else format('Rien n''est prélevé aujourd''hui : votre carte sert seulement de garantie. Vous réglez à l''arrivée du véhicule, %s.', v_reglement) end$p$);

-- 8. Rapport du test A/B -------------------------------------------------------
create or replace function secoto_private.rapport_ab_carte(p_jours integer default 30)
returns table(groupe text, reservations bigint, envoyees bigint, paiement_garanti bigint, confirmees bigint, livrees bigint, taux_confirmation_pct numeric)
language sql stable security definer set search_path = ''
as $f$
  select o.ab_groupe,
         count(*),
         count(*) filter (where o.status <> 'awaiting_payment' and exists (select 1 from public.transport_offers x where x.order_id = o.id)),
         count(*) filter (where p.status in ('requires_capture', 'paid')),
         count(*) filter (where o.status in ('partner_confirmed', 'picked_up', 'delivered')),
         count(*) filter (where o.status = 'delivered'),
         round(100.0 * count(*) filter (where o.status in ('partner_confirmed', 'picked_up', 'delivered')) / nullif(count(*), 0), 1)
    from public.transport_orders o
    left join public.payments p on p.id = o.payment_id
   where o.ab_groupe is not null and not coalesce(o.is_test, false)
     and o.created_at > now() - make_interval(days => greatest(coalesce(p_jours, 30), 1))
   group by o.ab_groupe
   order by o.ab_groupe;
$f$;
revoke all on function secoto_private.rapport_ab_carte(integer) from public, anon, authenticated;
