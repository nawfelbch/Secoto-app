-- ============================================================================
-- SECOTO 165 — Le transporteur peut proposer son prix sur une course
-- ----------------------------------------------------------------------------
-- Demande de Nawfal du 06/12/2026. Jusqu'ici, une proposition de course
-- (transport_offers) se résumait à « Accepter » ou « Refuser » au prix fixé
-- par SECOTO. Un transporteur que le prix n'intéresse pas devait appeler.
-- Désormais, depuis la proposition, il peut indiquer SON prix (et un mot) :
--   · la proposition reste ouverte : il peut toujours l'accepter au prix
--     affiché, et les autres transporteurs aussi ;
--   · SECOTO (admin) est prévenu tout de suite et décide dans « À la demande »
--     → « Prix proposés » : accepter ou refuser ;
--   · accepté : la rémunération de SA proposition passe à son prix et il est
--     prévenu (notification) ; il confirme la mission d'un geste, par le
--     circuit habituel (capture, attribution, paiement inchangés) ;
--   · refusé : il est prévenu, la proposition reste ouverte au prix affiché.
-- Le prix CLIENT n'est jamais modifié : un prix proposé au-dessus du prix
-- client est refusé à l'acceptation.
-- Correctif lié : à l'acceptation d'une proposition, la rémunération de la
-- commande prend celle de LA proposition acceptée (od_try_accept). Sans
-- cela, une proposition acceptée à un prix négocié serait versée au prix de
-- la commande.
-- Migration ADDITIVE et rejouable.
-- ============================================================================

-- 1. COLONNES ----------------------------------------------------------------
alter table public.transport_offers add column if not exists prix_propose_cents integer;
alter table public.transport_offers add column if not exists prix_propose_message text;
alter table public.transport_offers add column if not exists prix_propose_at timestamptz;
alter table public.transport_offers add column if not exists prix_propose_statut text;
alter table public.transport_offers add column if not exists prix_propose_decide_at timestamptz;
alter table public.transport_offers drop constraint if exists transport_offers_prix_propose_statut_check;
alter table public.transport_offers add constraint transport_offers_prix_propose_statut_check
  check (prix_propose_statut is null or prix_propose_statut in ('en_attente', 'acceptee', 'refusee'));
alter table public.transport_offers drop constraint if exists transport_offers_prix_propose_cents_check;
alter table public.transport_offers add constraint transport_offers_prix_propose_cents_check
  check (prix_propose_cents is null or prix_propose_cents between 100 and 10000000);
create index if not exists transport_offers_prix_en_attente_idx
  on public.transport_offers (prix_propose_at) where prix_propose_statut = 'en_attente';

-- 2. LE TRANSPORTEUR PROPOSE SON PRIX ----------------------------------------
create or replace function public.secoto_offer_proposer_prix(p_offer_id uuid, p_prix_cents integer, p_message text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := secoto_private.assert_authenticated();
  v_offer public.transport_offers%rowtype;
  v_order public.transport_orders%rowtype;
  v_quote public.transport_quotes%rowtype;
  v_nom text;
  v_message text := nullif(left(btrim(coalesce(p_message, '')), 300), '');
begin
  select * into v_offer from public.transport_offers x where x.id = p_offer_id and x.partner_id = v_user for update;
  if not found then raise exception 'Proposition introuvable.' using errcode = 'P0002'; end if;
  select * into v_order from public.transport_orders o where o.id = v_offer.order_id;
  if v_order.status <> 'searching_partner' or v_offer.status <> 'sent'
     or v_offer.expires_at <= now() or v_offer.round <> v_order.dispatch_round then
    raise exception 'Cette mission n''est plus disponible.';
  end if;
  if p_prix_cents is null or p_prix_cents < 100 or p_prix_cents > 10000000 then
    raise exception 'Indiquez un prix valide, en euros.';
  end if;
  if p_prix_cents = v_offer.partner_pay_cents then
    raise exception 'C''est déjà le prix proposé : appuyez simplement sur « Accepter ».';
  end if;
  if not secoto_private.od_partner_eligible(v_user, v_order.id) then
    raise exception 'Votre profil ne permet pas de proposer un prix sur cette mission (documents à jour, type de véhicule).';
  end if;

  update public.transport_offers
     set prix_propose_cents = p_prix_cents, prix_propose_message = v_message,
         prix_propose_at = now(), prix_propose_statut = 'en_attente', prix_propose_decide_at = null
   where id = p_offer_id;

  select * into v_quote from public.transport_quotes q where q.id = v_order.quote_id;
  select coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), 'Un transporteur') into v_nom
    from public.accounts a where a.id = v_user;
  perform secoto_private.notify_admins_event('new_request', 'Prix proposé par un transporteur',
    format('%s · %s → %s : %s propose %s € (offre à %s €).%s',
      v_order.public_ref, v_quote.pickup ->> 'city', v_quote.delivery ->> 'city', v_nom,
      replace(to_char(p_prix_cents / 100.0, 'FM999990D00'), '.', ','),
      replace(to_char(v_offer.partner_pay_cents / 100.0, 'FM999990D00'), '.', ','),
      coalesce(' « ' || v_message || ' »', '')),
    'requests', 'offer-prix-propose:' || p_offer_id::text || ':' || floor(extract(epoch from now()))::bigint::text, v_order.id);
  perform secoto_private.audit('offer_prix_propose', 'transport_offer', p_offer_id::text,
    jsonb_build_object('order_id', v_order.id, 'prix_propose_cents', p_prix_cents, 'offre_cents', v_offer.partner_pay_cents));
  return jsonb_build_object('result', 'proposed', 'prix_propose_cents', p_prix_cents);
end;
$$;
revoke all on function public.secoto_offer_proposer_prix(uuid, integer, text) from public, anon;
grant execute on function public.secoto_offer_proposer_prix(uuid, integer, text) to authenticated;

-- 3. SECOTO DÉCIDE -----------------------------------------------------------
create or replace function public.secoto_admin_offre_prix_decider(p_offer_id uuid, p_accepter boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_offer public.transport_offers%rowtype;
  v_order public.transport_orders%rowtype;
  v_quote public.transport_quotes%rowtype;
  v_prix text;
begin
  perform secoto_private.assert_admin();
  select * into v_offer from public.transport_offers x where x.id = p_offer_id for update;
  if not found then raise exception 'Proposition introuvable.'; end if;
  if coalesce(v_offer.prix_propose_statut, '') <> 'en_attente' then
    raise exception 'Ce prix a déjà été traité.';
  end if;
  select * into v_order from public.transport_orders o where o.id = v_offer.order_id for update;
  select * into v_quote from public.transport_quotes q where q.id = v_order.quote_id;
  v_prix := replace(to_char(v_offer.prix_propose_cents / 100.0, 'FM999990D00'), '.', ',');

  if not coalesce(p_accepter, false) then
    update public.transport_offers set prix_propose_statut = 'refusee', prix_propose_decide_at = now() where id = p_offer_id;
    perform secoto_private.notify_event(v_offer.partner_id, 'mission_offer', 'Prix non retenu',
      format('%s → %s : votre prix de %s € n''est pas retenu. La mission reste disponible à %s € si elle vous intéresse.',
        v_quote.pickup ->> 'city', v_quote.delivery ->> 'city', v_prix,
        replace(to_char(v_offer.partner_pay_cents / 100.0, 'FM999990D00'), '.', ',')),
      null, 'offre', 'offer-prix-refuse:' || p_offer_id::text, p_offer_id);
    perform secoto_private.audit('offer_prix_refuse', 'transport_offer', p_offer_id::text,
      jsonb_build_object('order_id', v_order.id, 'prix_propose_cents', v_offer.prix_propose_cents));
    return jsonb_build_object('result', 'refusee');
  end if;

  if v_order.status <> 'searching_partner' or v_offer.status <> 'sent'
     or v_offer.expires_at <= now() or v_offer.round <> v_order.dispatch_round then
    raise exception 'Mission plus disponible pour ce transporteur (attribuée, annulée ou proposition expirée).';
  end if;
  if v_offer.prix_propose_cents > v_order.client_price_cents then
    raise exception 'Prix proposé (% €) supérieur au prix payé par le client : impossible.', v_prix;
  end if;

  update public.transport_offers
     set partner_pay_cents = v_offer.prix_propose_cents, prix_propose_statut = 'acceptee', prix_propose_decide_at = now()
   where id = p_offer_id;
  perform secoto_private.notify_event(v_offer.partner_id, 'mission_offer', 'Votre prix est accepté',
    format('%s → %s : SECOTO accepte votre prix de %s €. Confirmez la mission maintenant : elle reste ouverte aux autres transporteurs tant que vous ne l''avez pas acceptée.',
      v_quote.pickup ->> 'city', v_quote.delivery ->> 'city', v_prix),
    null, 'offre', 'offer-prix-accepte:' || p_offer_id::text, p_offer_id);
  perform secoto_private.audit('offer_prix_accepte', 'transport_offer', p_offer_id::text,
    jsonb_build_object('order_id', v_order.id, 'from', v_offer.partner_pay_cents, 'to', v_offer.prix_propose_cents,
                       'marge_cents', v_order.client_price_cents - v_offer.prix_propose_cents));
  return jsonb_build_object('result', 'acceptee', 'partner_pay_cents', v_offer.prix_propose_cents,
                            'marge_cents', v_order.client_price_cents - v_offer.prix_propose_cents);
end;
$$;
revoke all on function public.secoto_admin_offre_prix_decider(uuid, boolean) from public, anon;
grant execute on function public.secoto_admin_offre_prix_decider(uuid, boolean) to authenticated;

-- 4. LISTE ADMIN DES PRIX PROPOSÉS -------------------------------------------
-- En attente d'abord, puis les décisions des dernières 48 h.
create or replace function public.secoto_admin_offres_prix_proposes()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform secoto_private.assert_admin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'offer_id', x.id, 'order_id', o.id, 'public_ref', o.public_ref, 'mode', o.mode,
      'trajet', concat_ws(' → ', q.pickup ->> 'city', q.delivery ->> 'city'),
      'vehicule', q.vehicle ->> 'model', 'pickup_at', o.pickup_at,
      'client_price_cents', o.client_price_cents, 'offre_cents', x.partner_pay_cents,
      'prix_propose_cents', x.prix_propose_cents, 'message', x.prix_propose_message,
      'marge_si_accepte_cents', o.client_price_cents - x.prix_propose_cents,
      'statut', x.prix_propose_statut, 'propose_at', x.prix_propose_at, 'decide_at', x.prix_propose_decide_at,
      'ouverte', (o.status = 'searching_partner' and x.status = 'sent' and x.expires_at > now() and x.round = o.dispatch_round),
      'transporteur', coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), a.email), 'telephone', a.phone)
      order by (x.prix_propose_statut = 'en_attente') desc, x.prix_propose_at desc)
    from public.transport_offers x
    join public.transport_orders o on o.id = x.order_id
    join public.transport_quotes q on q.id = o.quote_id
    join public.accounts a on a.id = x.partner_id
    where x.prix_propose_statut = 'en_attente'
       or x.prix_propose_decide_at > now() - interval '48 hours'), '[]'::jsonb);
end;
$$;
revoke all on function public.secoto_admin_offres_prix_proposes() from public, anon;
grant execute on function public.secoto_admin_offres_prix_proposes() to authenticated;

-- 5. LE TRANSPORTEUR VOIT OÙ EN EST SON PRIX ---------------------------------
select secoto_private.mig074_patch('secoto_private.offer_partner_json(public.transport_offers)'::regprocedure,
  $a$'partner_pay_cents', x.partner_pay_cents,$a$,
  $n$'partner_pay_cents', x.partner_pay_cents,
    'prix_propose_cents', x.prix_propose_cents, 'prix_propose_statut', x.prix_propose_statut,  -- 165$n$);

-- 6. LA RÉMUNÉRATION SUIT LA PROPOSITION ACCEPTÉE ----------------------------
select secoto_private.mig074_patch('secoto_private.od_try_accept(uuid,uuid,uuid)'::regprocedure,
  $a$set status = 'partner_locked', lock_partner_id = p_partner, lock_offer_id = p_offer_id,$a$,
  $n$set status = 'partner_locked', lock_partner_id = p_partner, lock_offer_id = p_offer_id,
         partner_pay_cents = coalesce(v_offer.partner_pay_cents, partner_pay_cents),  -- 165 : prix de LA proposition acceptée$n$);
