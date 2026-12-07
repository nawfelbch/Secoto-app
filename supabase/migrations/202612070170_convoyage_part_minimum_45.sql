-- ============================================================================
-- SECOTO 170 — Convoyage : part transporteur minimum de 45 €
-- ----------------------------------------------------------------------------
-- Décision de Nawfal du 07/12/2026. Une moto convoyée sur 30 km (prix client
-- 70,20 €) ne laissait que 16,61 € au convoyeur : aucune chance qu'il accepte.
-- Règle : la part du convoyeur ne descend jamais sous 45 € (avant : 12 €).
-- Le prix client NE CHANGE PAS : sur les petites courses, la marge SECOTO est
-- ce qui reste une fois ces 45 € payés.
--   Voiture : 10 km 60 € → convoyeur 45 € · 20 km 63 € → 45 € ·
--             100 km 155 € → 55 € (inchangé au-delà de ≈ 82 km).
-- Le plateau n'est pas concerné (sa part ne descend pas sous ≈ 96 €).
-- Nouveaux devis seulement. Migration rejouable.
-- ============================================================================

do $grille$
declare
  v_params  jsonb;
  v_version integer;
begin
  select params into v_params from public.pricing_grids where mode = 'convoyage' and status = 'active';
  if v_params is null then
    raise exception 'Aucune grille convoyage active : migration impossible';
  end if;
  if (v_params ->> 'partner_minimum_eur')::numeric = 45 then
    raise notice '170 déjà appliquée : rien à faire';
    return;
  end if;

  v_params := v_params || jsonb_build_object('partner_minimum_eur', 45);
  perform secoto_private.validate_grid_params('convoyage', v_params);

  select coalesce(max(version), 0) + 1 into v_version from public.pricing_grids where mode = 'convoyage';
  update public.pricing_grids set status = 'archived' where mode = 'convoyage' and status = 'active';
  insert into public.pricing_grids(mode, version, status, params, source_note, activated_at)
  values ('convoyage', v_version, 'active', v_params,
          '170 (07/12/2026) : part convoyeur minimum 45 € (avant 12 €), prix client inchangé.',
          now());
  raise notice 'Grille convoyage version % activée', v_version;
end
$grille$;

-- Contrôles bloquants ----------------------------------------------------------
do $controles$
declare
  v_conv jsonb;
  v_prix jsonb;
  v_auto jsonb := '{"class":"voiture","category":"standard","rolling":true}';
  v_moto jsonb := '{"class":"moto","category":"standard","rolling":true}';
begin
  select params into v_conv from public.pricing_grids where mode = 'convoyage' and status = 'active';

  v_prix := secoto_private.price_with_grid('convoyage', v_conv, 10, v_auto, null);
  if (v_prix ->> 'client_cents')::int <> 6000 or (v_prix ->> 'partner_cents')::int <> 4500 then
    raise exception 'Voiture 10 km : % / % (attendu 6000 / 4500)', v_prix ->> 'client_cents', v_prix ->> 'partner_cents';
  end if;
  v_prix := secoto_private.price_with_grid('convoyage', v_conv, 30.2, v_moto, null);
  if (v_prix ->> 'client_cents')::int <> 7020 or (v_prix ->> 'partner_cents')::int <> 4500 then
    raise exception 'Moto 30,2 km : % / % (attendu 7020 / 4500)', v_prix ->> 'client_cents', v_prix ->> 'partner_cents';
  end if;
  v_prix := secoto_private.price_with_grid('convoyage', v_conv, 100, v_auto, null);
  if (v_prix ->> 'client_cents')::int <> 15500 or (v_prix ->> 'partner_cents')::int <> 5500 then
    raise exception 'Voiture 100 km : % / % (attendu 15500 / 5500)', v_prix ->> 'client_cents', v_prix ->> 'partner_cents';
  end if;
  v_prix := secoto_private.price_with_grid('convoyage', v_conv, 1000, v_auto, null);
  if (v_prix ->> 'client_cents')::int <> 119000 or (v_prix ->> 'partner_cents')::int <> 55000 then
    raise exception 'Voiture 1 000 km : % / % (attendu 119000 / 55000)', v_prix ->> 'client_cents', v_prix ->> 'partner_cents';
  end if;
end
$controles$;
