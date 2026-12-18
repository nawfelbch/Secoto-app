-- 199 : onglet « Publiées » (admin) — infos client et attribution manuelle
-- d'une commande en ligne en recherche de transporteur.
--
-- Règle conservée (mise en relation v2) : une course n'est confirmée à un
-- transporteur qu'une fois le paiement garanti par le client. L'attribution
-- manuelle place le transporteur choisi EN TÊTE des transporteurs disponibles :
--   - paiement déjà garanti → la course lui est confirmée tout de suite ;
--   - sinon → elle lui est réservée et lui sera confirmée automatiquement
--     dès que le client garantit son paiement (od_garantie_recue).
-- Admin uniquement (assert_admin). Rejouable.

create or replace function secoto_private.od_paiement_garanti(p_order_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.transport_orders o join public.payments p on p.id = o.payment_id
     where o.id = p_order_id
       and (p.status = 'paid'
         or (coalesce(p.debit_a_livraison, false) and p.status = 'requires_capture'
             and (p.saved_payment_method_id is not null or coalesce(p.virement_pro, false)))));
$$;
revoke all on function secoto_private.od_paiement_garanti(uuid) from public, anon, authenticated;

create or replace function public.secoto_admin_od_recherche_details(p_order_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v jsonb;
begin
  perform secoto_private.assert_admin();
  select jsonb_build_object(
    'order_id', o.id,
    'client', jsonb_build_object(
      'nom', coalesce(nullif(btrim(a.company_name), ''), nullif(btrim(a.full_name), '')),
      'telephone', coalesce(nullif(btrim(a.phone), ''), q.contact_phone),
      'email', coalesce(nullif(btrim(a.email), ''), q.contact_email),
      'type', a.client_type::text),
    'depart', coalesce(q.pickup ->> 'label', q.pickup ->> 'city'),
    'arrivee', coalesce(q.delivery ->> 'label', q.delivery ->> 'city'),
    'vehicule', q.vehicle,
    'mode_reglement', o.mode_reglement,
    'paiement_garanti', secoto_private.od_paiement_garanti(o.id),
    'reserve', (select jsonb_build_object('id', d.partner_id, 'nom', coalesce(nullif(btrim(t.company_name), ''), t.full_name))
                  from public.od_disponibilites d join public.accounts t on t.id = d.partner_id
                 where d.order_id = o.id order by d.created_at limit 1),
    'candidats', coalesce((
      select jsonb_agg(c order by (c ->> 'disponible')::boolean desc, c ->> 'nom')
        from (select jsonb_build_object(
                'id', t.id,
                'nom', coalesce(nullif(btrim(t.company_name), ''), t.full_name),
                'ville', t.city, 'type', t.transporter_type::text, 'telephone', t.phone,
                'disponible', exists (select 1 from public.od_disponibilites d where d.order_id = o.id and d.partner_id = t.id)) c
                from public.accounts t
               where secoto_private.od_partner_eligible(t.id, o.id)) s), '[]'::jsonb))
  into v
  from public.transport_orders o
  join public.transport_quotes q on q.id = o.quote_id
  left join public.accounts a on a.id = o.account_id
  where o.id = p_order_id;
  return v;
end;
$$;
revoke all on function public.secoto_admin_od_recherche_details(uuid) from public, anon;
grant execute on function public.secoto_admin_od_recherche_details(uuid) to authenticated;

create or replace function public.secoto_admin_od_attribuer(p_order_id uuid, p_partner_id uuid)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_order public.transport_orders%rowtype;
  v_offer_id uuid;
  v_res text;
begin
  perform secoto_private.assert_admin();
  select * into v_order from public.transport_orders o where o.id = p_order_id for update;
  if not found then raise exception 'Commande introuvable.'; end if;
  if v_order.status <> 'searching_partner' then raise exception 'Commande non disponible (%).', v_order.status; end if;
  if not secoto_private.od_partner_eligible(p_partner_id, p_order_id) then
    raise exception 'Ce transporteur ne peut pas prendre cette course (type, documents, validation ou refus).';
  end if;
  insert into public.transport_offers(order_id, partner_id, round, partner_pay_cents, expires_at)
  values (p_order_id, p_partner_id, v_order.dispatch_round, v_order.partner_pay_cents, now() + interval '7 days')
  on conflict (order_id, partner_id, round) do update set status = 'sent', expires_at = greatest(public.transport_offers.expires_at, excluded.expires_at)
  returning id into v_offer_id;
  insert into public.od_disponibilites(order_id, partner_id, offer_id, partner_pay_cents)
  values (p_order_id, p_partner_id, v_offer_id, v_order.partner_pay_cents)
  on conflict (order_id, partner_id) do nothing;
  -- En tête des disponibles : c'est lui qui sera confirmé.
  update public.od_disponibilites d
     set created_at = (select min(x.created_at) from public.od_disponibilites x where x.order_id = p_order_id) - interval '1 second'
   where d.order_id = p_order_id and d.partner_id = p_partner_id
     and d.created_at > (select min(x.created_at) from public.od_disponibilites x where x.order_id = p_order_id and x.partner_id <> p_partner_id);
  perform secoto_private.audit('attribution_admin', 'transport_order', p_order_id::text, jsonb_build_object('partner_id', p_partner_id));
  if secoto_private.od_paiement_garanti(p_order_id) then
    v_res := secoto_private.od_garantie_recue(p_order_id);
    return jsonb_build_object('result', case when v_res = 'confirme_disponible' then 'confirmee' else v_res end);
  end if;
  return jsonb_build_object('result', 'reservee_en_attente_garantie');
end;
$$;
revoke all on function public.secoto_admin_od_attribuer(uuid, uuid) from public, anon;
grant execute on function public.secoto_admin_od_attribuer(uuid, uuid) to authenticated;
