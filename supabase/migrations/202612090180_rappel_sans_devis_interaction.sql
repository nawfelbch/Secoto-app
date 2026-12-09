-- ============================================================================
-- SECOTO 180 — Page d'arrivée : rappel sans devis et mesure « interaction »
-- (décisions de Nawfal, 09/12/2026). 55 % des visiteurs Google Ads partent
-- sans taper d'adresse.
-- ----------------------------------------------------------------------------
-- 1. Entonnoir (110, 113) : nouvelle étape « interaction » (défilement, clic ou
--    toucher avant de taper une adresse), une fois par visite, toujours anonyme.
--    Elle sépare les visiteurs qui ont regardé la page des rebonds immédiats.
-- 2. « Pas le temps ? On vous rappelle avec votre prix » dès le premier écran.
--    Même circuit que « Être rappelé » (173) : même formulaire, même alerte
--    admin (« 📞 Rappel demandé », écran « requests »). Seule différence : il
--    n'existe pas encore de devis, donc secoto_demande_rappel (qui exige un
--    devis) ne peut pas servir ; la demande est gardée dans rappels_sans_devis.
--    Aucun SMS au client. Garde-fous : 3 demandes par numéro et par jour,
--    60 par heure au total.
-- Aucun prix, aucun paiement modifié. Rejouable.
-- ============================================================================

-- 1. Étape « interaction » ------------------------------------------------------
do $p$
begin
  if position('''interaction''' in pg_get_functiondef('public.secoto_etape_formulaire(uuid,text,text,boolean,boolean)'::regprocedure)) = 0 then
    perform secoto_private.mig074_patch('public.secoto_etape_formulaire(uuid,text,text,boolean,boolean)'::regprocedure,
      $a$'arrivee', 'adresse_saisie',$a$,
      $n$'arrivee', 'interaction', 'adresse_saisie',$n$);
  end if;
end $p$;

-- 2. Rappel demandé avant tout devis -------------------------------------------
create table if not exists public.rappels_sans_devis (
  id         uuid primary key default gen_random_uuid(),
  telephone  text not null,
  moment     text not null default 'maintenant' check (moment in ('maintenant', 'soir', 'demain')),
  source     text not null default 'direct',
  account_id uuid,
  created_at timestamptz not null default now()
);
create index if not exists rappels_sans_devis_created_idx on public.rappels_sans_devis (created_at);
create index if not exists rappels_sans_devis_tel_idx on public.rappels_sans_devis (telephone, created_at);
alter table public.rappels_sans_devis enable row level security;
revoke all on public.rappels_sans_devis from public, anon, authenticated;

create or replace function public.secoto_demande_rappel_sans_devis(
  p_telephone text, p_moment text default 'maintenant', p_source text default 'direct')
returns jsonb language plpgsql volatile security definer set search_path = ''
as $f$
declare
  v_tel text := secoto_private.tel_propre(p_telephone);
  v_moment text := case when p_moment in ('maintenant', 'soir', 'demain') then p_moment else 'maintenant' end;
  v_source text := case when p_source in ('ads', 'naturel', 'ia', 'moteurs', 'social', 'site', 'autre', 'direct')
                        then p_source else 'autre' end;
  v_libelle text;
begin
  if v_tel is null then raise exception 'Indiquez votre numéro de téléphone pour être rappelé.'; end if;
  -- Même numéro dans les 10 dernières minutes : déjà noté, pas de 2e alerte.
  if exists (select 1 from public.rappels_sans_devis r where r.telephone = v_tel and r.created_at > now() - interval '10 minutes') then
    return jsonb_build_object('ok', true, 'deja', true);
  end if;
  if (select count(*) from public.rappels_sans_devis r where r.telephone = v_tel and r.created_at > now() - interval '1 day') >= 3
     or (select count(*) from public.rappels_sans_devis r where r.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'Trop de demandes : appelez-nous au 07 83 27 82 31.';
  end if;

  insert into public.rappels_sans_devis(telephone, moment, source, account_id)
  values (v_tel, v_moment, v_source, auth.uid());

  v_libelle := case v_moment when 'soir' then 'ce soir' when 'demain' then 'demain matin' else 'dès que possible' end;
  perform secoto_private.notify_admins_event('new_request', '📞 Rappel demandé (' || v_libelle || ')',
    format('Avant le devis : le visiteur veut son prix par téléphone · %s · %s',
           case v_source when 'ads' then 'Google Ads' when 'naturel' then 'Google naturel' else v_source end, v_tel),
    'requests', 'rappel-sans-devis:' || v_tel || ':' || floor(extract(epoch from now()) / 600)::bigint, null);
  return jsonb_build_object('ok', true, 'moment', v_moment);
end;
$f$;
revoke all on function public.secoto_demande_rappel_sans_devis(text, text, text) from public;
grant execute on function public.secoto_demande_rappel_sans_devis(text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';
