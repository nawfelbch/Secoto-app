-- 169 — Lien de réservation (167) : deux corrections.
--   · Le prix transmis dans le lien et affiché à l'admin est celui de l'offre
--     Standard, remise de Noël comprise (avant : prix Standard avant remise).
--   · Le trajet est encodé entièrement dans l'adresse (accents : « Laërt »),
--     pour que le lien reste cliquable dans un SMS.
-- Rejouable.

create or replace function secoto_private.url_encode(p text)
returns text language sql immutable set search_path = '' as $$
  select coalesce(string_agg(case when c ~ '^[A-Za-z0-9._~-]$' then c
           else upper(regexp_replace(encode(convert_to(c, 'UTF8'), 'hex'), '(..)', '%\1', 'g')) end, '' order by i), '')
    from regexp_split_to_table(coalesce(p, ''), '') with ordinality t(c, i);
$$;
revoke all on function secoto_private.url_encode(text) from public, anon, authenticated;

create or replace function public.secoto_admin_lien_reservation(
  p_payload jsonb, p_route jsonb,
  p_prix_cents integer default null, p_partenaire_cents integer default null,
  p_source text default null, p_telephone text default null, p_email text default null,
  p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_json jsonb;
  v_id uuid;
  v_q public.transport_quotes%rowtype;
  v_token text := replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_tel text := nullif(regexp_replace(coalesce(p_telephone, ''), '[^0-9+]', '', 'g'), '');
  v_mail text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_trajet text;
  v_lien text;
  v_prix integer;
begin
  perform secoto_private.assert_admin();
  if v_mail is not null and v_mail !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse e-mail invalide.';
  end if;
  if p_prix_cents is not null then
    if p_prix_cents <= 0 or coalesce(p_partenaire_cents, -1) < 0 then raise exception 'Montants invalides.'; end if;
    if p_prix_cents - p_partenaire_cents <= 0 then raise exception 'La part transporteur dépasse le prix client.'; end if;
  end if;

  v_json := public.secoto_quote_create(null, p_payload, p_route);
  v_id := (v_json ->> 'id')::uuid;

  update public.transport_quotes
     set anon_token = v_token,
         anon_ip_hash = 'admin-lien:' || auth.uid()::text,
         utm_source = coalesce(nullif(left(btrim(coalesce(p_source, '')), 60), ''), utm_source),
         utm_medium = coalesce(utm_medium, 'admin'),
         contact_phone = coalesce(v_tel, contact_phone),
         contact_email = coalesce(v_mail, contact_email),
         contact_at = case when v_tel is not null or v_mail is not null then now() else contact_at end,
         admin_note = nullif(left(btrim(coalesce(p_note, '')), 1000), ''),
         updated_at = now()
   where id = v_id
  returning * into v_q;

  if p_prix_cents is not null then
    -- Prix fixé par SECOTO : un seul prix, sans choix d'offre (comme un devis établi à la main).
    update public.transport_quotes set
      status = 'manual_priced',
      client_price_cents = p_prix_cents,
      partner_pay_cents = p_partenaire_cents,
      margin_cents = p_prix_cents - p_partenaire_cents,
      collect_cents = p_prix_cents,
      transport_direct_cents = 0,
      breakdown = coalesce(breakdown, '{}'::jsonb) || jsonb_build_object('lines', jsonb_build_array(
        jsonb_build_object('label', 'Devis établi par SECOTO', 'eur', p_prix_cents / 100.0))),
      priced_by = auth.uid(),
      updated_at = now()
    where id = v_id returning * into v_q;
  elsif v_q.status not in ('priced', 'manual_priced') then
    raise exception 'Pas de prix automatique pour ce trajet : indiquez le prix client et la part transporteur.';
  end if;

  -- Le lien reste valable 7 jours, sans dépasser la date de prise en charge.
  update public.transport_quotes
     set valid_until = greatest(coalesce(valid_until, now()),
                                least(now() + interval '7 days', greatest(pickup_at, now() + interval '1 hour')))
   where id = v_id returning * into v_q;

  -- 169 : prix affiché = offre Standard (remise comprise), pas le prix avant remise.
  v_prix := coalesce((select (e ->> 'client_cents')::int from jsonb_array_elements(
                        case when v_q.status = 'priced' then coalesce(v_q.offres, '[]'::jsonb) else '[]'::jsonb end) e
                       where e ->> 'cle' = 'standard'), v_q.client_price_cents);
  v_trajet := coalesce(v_q.pickup ->> 'city', '') || ' → ' || coalesce(v_q.delivery ->> 'city', '');
  -- 169 : trajet encodé entièrement (accents compris : « Laërt »).
  v_lien := 'https://app.secoto-transport.fr/?reprendre=' || v_token
    || '&prix=' || v_prix
    || '&trajet=' || secoto_private.url_encode(v_trajet);

  perform secoto_private.audit('lien_reservation_admin', 'transport_quote', v_id::text, jsonb_build_object(
    'prix_cents', v_prix, 'partenaire_cents', v_q.partner_pay_cents,
    'prix_fixe', p_prix_cents is not null, 'source', p_source));

  return jsonb_build_object(
    'quote_id', v_id, 'url', v_lien, 'statut', v_q.status,
    'prix_cents', v_prix, 'partenaire_cents', v_q.partner_pay_cents,
    'offres', case when v_q.status = 'priced' then v_q.offres else null end,
    'valable_jusqu_au', v_q.valid_until);
end;
$$;
revoke all on function public.secoto_admin_lien_reservation(jsonb, jsonb, integer, integer, text, text, text, text) from public, anon;
grant execute on function public.secoto_admin_lien_reservation(jsonb, jsonb, integer, integer, text, text, text, text) to authenticated;
