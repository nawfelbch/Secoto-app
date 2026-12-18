-- 194 : Admin › Transporteurs — activités multiples gérées par l'admin,
--       et rappel quotidien des prospects au commercial (notification push).
-- Décision de Nawfal, 18/12/2026. Rejouable sans erreur.
--
-- 1. Activités d'un transporteur (réglées UNIQUEMENT par l'admin) :
--    · type principal : convoyeur, plateau VL ou porte-voitures PL (inchangé) ;
--    · accounts.aussi_convoyage : un transporteur plateau fait aussi du convoyage ;
--    · accounts.aussi_plateau ('vl' | 'pl') : un convoyeur a aussi un camion plateau ;
--    · apporteur d'affaires : broker_profiles.valide_at (double activité de la 189).
--    Toutes les règles de diffusion (missions, offres, transporteurs à appeler, tarifs)
--    tiennent compte de ces activités en plus du type principal.
-- 2. Rappel prospects : au plus UNE notification par jour et par commercial, après 9 h
--    (heure de Paris), seulement s'il a des prospects à relancer aujourd'hui.

alter table public.accounts add column if not exists aussi_convoyage boolean not null default false;
alter table public.accounts add column if not exists aussi_plateau text;
do $c$
begin
  if not exists (select 1 from pg_constraint where conname = 'accounts_aussi_plateau_check') then
    alter table public.accounts add constraint accounts_aussi_plateau_check check (aussi_plateau is null or aussi_plateau in ('vl', 'pl'));
  end if;
end $c$;

-- Un transporteur ne peut pas s'ajouter lui-même une activité : seul l'admin le fait.
create or replace function secoto_private.trg_protect_activites()
returns trigger language plpgsql set search_path to '' as $$
begin
  if current_user in ('authenticated', 'anon')
     and (new.aussi_convoyage is distinct from old.aussi_convoyage or new.aussi_plateau is distinct from old.aussi_plateau)
     and not secoto_private.is_admin(auth.uid()) then
    raise exception 'Les activités d''un transporteur se règlent seulement par SECOTO.';
  end if;
  return new;
end;
$$;
drop trigger if exists trg_secoto_protect_activites on public.accounts;
create trigger trg_secoto_protect_activites before update on public.accounts
  for each row execute function secoto_private.trg_protect_activites();

-- Remplace un passage dans une fonction existante (toutes les occurrences).
-- Ne fait rien si la nouvelle version est déjà en place (migration rejouable).
create or replace function secoto_private.mig194_patch(p_fn regprocedure, p_old text, p_new text)
returns void language plpgsql set search_path to '' as $f$
declare v_d text := pg_get_functiondef(p_fn);
begin
  if position(p_new in v_d) > 0 then return; end if;
  if position(p_old in v_d) = 0 then
    raise exception '194 : passage introuvable dans %', p_fn;
  end if;
  execute replace(v_d, p_old, p_new);
end;
$f$;
revoke all on function secoto_private.mig194_patch(regprocedure, text, text) from public, anon, authenticated;

do $p$
declare
  c_old text := 'a.transporter_type::text = ''convoyeur''';
  c_new text := '(a.transporter_type::text = ''convoyeur'' or a.aussi_convoyage)';
  p_old text := 'a.transporter_type::text in (''vl'', ''pl'')';
  p_new text := '(a.transporter_type::text in (''vl'', ''pl'') or a.aussi_plateau is not null)';
  f text;
begin
  -- Convoyage
  foreach f in array array[
    'secoto_private.transporter_matches_mission(uuid,uuid)',
    'secoto_private.od_partner_eligible(uuid,uuid)',
    'secoto_private.od_non_valides(uuid)',
    'public.secoto_admin_transporteurs_a_appeler(uuid)',
    'public.secoto_admin_transporteurs_a_appeler_mission(uuid)'] loop
    perform secoto_private.mig194_patch(f::regprocedure, c_old, c_new);
  end loop;
  -- Plateau
  foreach f in array array[
    'secoto_private.transporter_matches_mission(uuid,uuid)',
    'secoto_private.od_partner_eligible(uuid,uuid)',
    'secoto_private.od_non_valides(uuid)',
    'secoto_private.carrier_eligible_for_trip(uuid,jsonb,jsonb,timestamp with time zone)',
    'secoto_private.carrier_sets_rates(uuid)',
    'public.secoto_admin_transporteurs_a_appeler(uuid)',
    'public.secoto_admin_transporteurs_a_appeler_mission(uuid)'] loop
    perform secoto_private.mig194_patch(f::regprocedure, p_old, p_new);
  end loop;
  -- Porte-voitures PL (délais longs)
  perform secoto_private.mig194_patch('secoto_private.offre_partenaire_ok(uuid,text)'::regprocedure,
    'a.transporter_type::text = ''pl'')', '(a.transporter_type::text = ''pl'' or a.aussi_plateau = ''pl''))');
  -- Un convoyeur qui a aussi un camion garde les missions plateau standard.
  perform secoto_private.mig194_patch('secoto_private.normalize_legacy_transporter_profile()'::regprocedure,
    'elsif new.transporter_type::text = ''convoyeur'' then',
    'elsif new.transporter_type::text = ''convoyeur'' and new.aussi_plateau is null then');
  -- Préférences de transport plateau du transporteur lui-même
  perform secoto_private.mig194_patch('public.secoto_update_my_transport_preferences(boolean,boolean)'::regprocedure,
    'if v_account.transporter_type::text not in (''vl'', ''pl'') then',
    'if v_account.transporter_type::text not in (''vl'', ''pl'') and v_account.aussi_plateau is null then');
end $p$;

-- Activités vues par l'admin (apporteur = profil apporteur validé).
create or replace function public.secoto_admin_transporteurs_activites()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  return coalesce((select jsonb_object_agg(a.id::text, jsonb_build_object(
      'aussi_convoyage', a.aussi_convoyage, 'aussi_plateau', a.aussi_plateau,
      'apporteur', exists (select 1 from public.broker_profiles b where b.account_id = a.id and b.valide_at is not null)))
    from public.accounts a where a.role::text = 'transporter' and a.deleted_at is null), '{}'::jsonb);
end;
$$;

create or replace function public.secoto_admin_transporteur_activites(
  p_id uuid, p_type text, p_aussi_convoyage boolean, p_aussi_plateau text, p_apporteur boolean)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := auth.uid(); v_conv boolean := coalesce(p_aussi_convoyage, false);
        v_plat text := nullif(p_aussi_plateau, '');
begin
  if not secoto_private.is_admin(v_uid) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if p_type not in ('convoyeur', 'vl', 'pl') then raise exception 'Type de transporteur invalide.'; end if;
  if v_plat is not null and v_plat not in ('vl', 'pl') then raise exception 'Camion plateau invalide.'; end if;
  if not exists (select 1 from public.accounts a where a.id = p_id and a.role::text = 'transporter' and a.deleted_at is null) then
    raise exception 'Transporteur introuvable.';
  end if;
  -- Une activité « en plus » n'a de sens que si elle diffère du type principal.
  if p_type = 'convoyeur' then v_conv := false; else v_plat := null; end if;

  update public.accounts
     set transporter_type = p_type, aussi_convoyage = v_conv, aussi_plateau = v_plat,
         -- Un convoyeur avec un camion reçoit les missions plateau standard ; sinon on garde son choix.
         receives_standard_plateau = case when p_type = 'convoyeur' then v_plat is not null else receives_standard_plateau end,
         updated_at = now()
   where id = p_id;

  if coalesce(p_apporteur, false) then
    insert into public.broker_profiles(account_id, valide_at, valide_par) values (p_id, now(), v_uid)
    on conflict (account_id) do update
      set valide_at = coalesce(public.broker_profiles.valide_at, now()),
          valide_par = coalesce(public.broker_profiles.valide_par, v_uid), updated_at = now();
  else
    update public.broker_profiles set valide_at = null, updated_at = now() where account_id = p_id and valide_at is not null;
  end if;

  perform secoto_private.audit('transporteur_activites', 'account', p_id::text, jsonb_build_object(
    'type', p_type, 'aussi_convoyage', v_conv, 'aussi_plateau', v_plat, 'apporteur', coalesce(p_apporteur, false)));
  return jsonb_build_object('type', p_type, 'aussi_convoyage', v_conv, 'aussi_plateau', v_plat, 'apporteur', coalesce(p_apporteur, false));
end;
$$;

-- ---------------------------------------------------------------------------
-- 2. Rappel quotidien des prospects (commercial).
-- ---------------------------------------------------------------------------
create or replace function public.secoto_commercial_rappels_tick()
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_n integer; v_envoyes integer := 0; c record; v_jour text := to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD');
begin
  -- Une fois par jour, en journée (pas avant 9 h, pas après 19 h, heure de Paris).
  if extract(hour from now() at time zone 'Europe/Paris') not between 9 and 18 then
    return jsonb_build_object('envoyes', 0, 'raison', 'hors_horaires');
  end if;
  select count(*) into v_n from public.commercial_prospects p
   where p.prochaine_relance is not null and p.prochaine_relance <= (now() at time zone 'Europe/Paris')::date
     and p.statut in ('a_contacter', 'en_discussion');
  if v_n = 0 then return jsonb_build_object('envoyes', 0, 'prospects', 0); end if;
  for c in select a.id from public.accounts a where a.role::text = 'commercial' and a.deleted_at is null loop
    if secoto_private.notify_event(c.id, 'new_request', 'Prospects à rappeler aujourd''hui',
         case when v_n = 1 then '1 prospect est à rappeler aujourd''hui. Ouvrez l''onglet « Pros ».'
              else format('%s prospects sont à rappeler aujourd''hui. Ouvrez l''onglet « Pros ».', v_n) end,
         null, 'prospects', 'prospects-rappel:' || c.id::text || ':' || v_jour, null) is not null then
      v_envoyes := v_envoyes + 1;
    end if;
  end loop;
  return jsonb_build_object('envoyes', v_envoyes, 'prospects', v_n);
end;
$$;

-- ---------------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------------
revoke all on function secoto_private.trg_protect_activites() from public, anon, authenticated;
revoke all on function public.secoto_commercial_rappels_tick() from public, anon, authenticated;
grant execute on function public.secoto_commercial_rappels_tick() to service_role;
do $g$
declare f text;
begin
  foreach f in array array[
    'public.secoto_admin_transporteurs_activites()',
    'public.secoto_admin_transporteur_activites(uuid, text, boolean, text, boolean)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $g$;
