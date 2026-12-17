-- 191 : part SECOTO progressive sur les offres plateau (décision de Nawfal, 17/12/2026).
-- Les prix clients ne changent pas. La part du transporteur est plafonnée pour que SECOTO garde
-- au moins : 17 % sous 500 €, 22 % de 500 à 1 000 €, 30 % au-delà (sans plafond en euros).
-- S'applique aux nouveaux devis plateau calculés automatiquement (statut 'priced', offres
-- Standard / Express / Éco / Navette Pro). Ne touche ni les commandes existantes, ni les prix
-- fixés à la main par SECOTO (lien de réservation, statut 'manual_priced'), ni le convoyage.
-- Rejouable : le réglage n'est créé que s'il n'existe pas (les changements de Nawfal sont gardés).

insert into public.app_settings(key, value)
values ('part_secoto', jsonb_build_object(
  'actif', true,
  'paliers', jsonb_build_array(
    jsonb_build_object('jusqu_a_eur', 500, 'pct', 17),
    jsonb_build_object('jusqu_a_eur', 1000, 'pct', 22),
    jsonb_build_object('pct', 30))))
on conflict (key) do nothing;

-- Part minimale de SECOTO (en %) pour un prix client donné.
create or replace function secoto_private.part_secoto_pct(p_client_cents integer)
returns numeric
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  s jsonb := (select value from public.app_settings where key = 'part_secoto');
  t jsonb;
begin
  if s is null or not coalesce((s ->> 'actif')::boolean, true) or p_client_cents is null then
    return null;
  end if;
  for t in select value from jsonb_array_elements(coalesce(s -> 'paliers', '[]'::jsonb)) loop
    if t ->> 'jusqu_a_eur' is null or p_client_cents < (t ->> 'jusqu_a_eur')::numeric * 100 then
      return least(greatest(coalesce((t ->> 'pct')::numeric, 0), 0), 90);
    end if;
  end loop;
  return null;
end;
$$;

-- Plafonne la part transporteur de chaque offre (prix client final, remise comprise).
create or replace function secoto_private.plafonner_part_transporteur(p_offres jsonb)
returns jsonb
language plpgsql
stable security definer
set search_path to ''
as $$
declare
  o jsonb;
  v_client integer;
  v_pay integer;
  v_pct numeric;
  v_max integer;
  v_out jsonb := '[]'::jsonb;
begin
  if p_offres is null or jsonb_typeof(p_offres) <> 'array' then return p_offres; end if;
  for o in select e from jsonb_array_elements(p_offres) e loop
    v_client := (o ->> 'client_cents')::int;
    v_pay := (o ->> 'partenaire_cents')::int;
    v_pct := secoto_private.part_secoto_pct(v_client);
    if v_client is not null and v_pay is not null and v_pct is not null then
      v_max := (floor(v_client * (1 - v_pct / 100) / 100) * 100)::int;  -- euros entiers
      if v_pay > v_max then
        o := o || jsonb_build_object(
          'partenaire_cents', v_max,
          'commission_cents', v_client - v_max,
          'partenaire_bareme_cents', v_pay,
          'part_secoto_pct', v_pct);
      end if;
    end if;
    v_out := v_out || jsonb_build_array(o);
  end loop;
  return v_out;
end;
$$;

create or replace function secoto_private.trg_quote_offres()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  if new.offre_choisie is not null then return new; end if;
  if tg_op = 'INSERT' or new.status is distinct from old.status
     or new.client_price_cents is distinct from old.client_price_cents
     or new.partner_pay_cents is distinct from old.partner_pay_cents
     or new.account_id is distinct from old.account_id or new.business_id is distinct from old.business_id then  -- 145
    if new.status = 'priced' then
      new.offres := secoto_private.plafonner_part_transporteur(  -- 191
        secoto_private.appliquer_avantages(secoto_private.offres_selon_arrets(secoto_private.calculer_offres(new), new), new));  -- 153 + 154 + 155
      new.prix_standard := case when new.offres is not null then
        jsonb_build_object('client_cents', new.client_price_cents, 'partenaire_cents', new.partner_pay_cents) end;
    end if;
  end if;
  return new;
end;
$$;

revoke all on function secoto_private.part_secoto_pct(integer) from public, anon, authenticated;
revoke all on function secoto_private.plafonner_part_transporteur(jsonb) from public, anon, authenticated;
