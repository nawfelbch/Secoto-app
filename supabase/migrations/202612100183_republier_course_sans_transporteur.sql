-- ============================================================================
-- SECOTO 183 — « Publiée — en recherche de transporteur » libère la course
-- ----------------------------------------------------------------------------
-- Avant : dans l'admin, passer une mission à « Publiée » changeait seulement
-- son statut. Le transporteur restait attribué (mission et commande), et la
-- commande liée restait « transporteur confirmé » : personne d'autre ne
-- pouvait la prendre.
-- Désormais, passer une mission à « Publiée » :
--   1. retire le transporteur de la mission (attribuée à personne) ;
--   2. si la mission vient d'une commande « à la demande » pas encore
--      chargée : l'offre acceptée est retirée, l'ancien transporteur est
--      prévenu (aucune pénalité), la commande repasse « en recherche » et
--      est renvoyée à tous les transporteurs éligibles (nouvelle tournée).
--      L'ancienne mission est annulée ; une nouvelle sera créée quand un
--      transporteur acceptera (même circuit que le remplacement existant).
-- Refusé si le véhicule est déjà chargé. Aucun prix ni paiement modifié :
-- la carte du client reste réservée telle quelle.
-- Rejouable sans effet (create or replace + mig074_patch idempotent).
-- ============================================================================

create or replace function secoto_private.od_republier(p_order_id uuid, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path to ''
as $$
declare v_order public.transport_orders%rowtype; v_envoyees integer;
begin
  select * into v_order from public.transport_orders o where o.id = p_order_id for update;
  if not found then raise exception 'Commande introuvable.'; end if;
  if v_order.status <> 'partner_confirmed' then
    raise exception 'Remise en recherche possible uniquement avant le chargement du véhicule.';
  end if;

  update public.transport_offers set status = 'withdrawn', responded_at = coalesce(responded_at, now())
   where order_id = p_order_id and status = 'accepted';

  if v_order.mission_id is not null then
    update public.missions
       set status = 'cancelled', cancelled_at = now(),
           cancellation_reason = left('Remise en recherche : ' || coalesce(p_reason, ''), 500)
     where id = v_order.mission_id;
  end if;

  if v_order.assigned_partner_id is not null then
    perform secoto_private.notify_event(v_order.assigned_partner_id, 'cancellation', 'Mission réattribuée',
      'SECOTO a remis cette mission en recherche de transporteur. Aucune pénalité ne s''applique.',
      v_order.mission_id, 'assigned',
      'od-republiee:' || p_order_id::text || ':' || coalesce(v_order.mission_id::text, '-'), p_order_id);
  end if;

  -- dispatch_round est conservé : od_broadcast passe à la tournée suivante,
  -- donc tous les transporteurs (y compris ceux de la tournée 1) sont relancés.
  update public.transport_orders
     set status = 'searching_partner', assigned_partner_id = null, mission_id = null,
         lock_partner_id = null, lock_offer_id = null, confirmed_at = null, updated_at = now()
   where id = p_order_id;
  perform secoto_private.sub_attach_mission(p_order_id, null);
  perform secoto_private.audit('order_republished', 'transport_order', p_order_id::text,
    jsonb_build_object('reason', p_reason, 'previous_partner', v_order.assigned_partner_id,
                       'previous_mission', v_order.mission_id));
  v_envoyees := secoto_private.od_broadcast(p_order_id);
  -- L'ancien transporteur s'est désisté ou a été remplacé : pas de nouvelle offre pour lui.
  if v_order.assigned_partner_id is not null then
    update public.transport_offers set status = 'withdrawn', responded_at = now()
     where order_id = p_order_id and partner_id = v_order.assigned_partner_id and status = 'sent';
  end if;
  return jsonb_build_object('result', 'searching_partner', 'offres_envoyees', v_envoyees);
end;
$$;

revoke all on function secoto_private.od_republier(uuid, text) from public, anon, authenticated;

-- Admin : « Publiée » = attribuée à personne ------------------------------------
select secoto_private.mig074_patch('public.secoto_admin_set_mission_stage(uuid,text,text,uuid)'::regprocedure,
  '  v_needs_pickup boolean;',
  '  v_needs_pickup boolean;
  v_order_id uuid;  -- 183');

select secoto_private.mig074_patch('public.secoto_admin_set_mission_stage(uuid,text,text,uuid)'::regprocedure,
  '  if v_status not in (''published'', ''assigned'', ''completed'', ''cancelled'') then',
  '  -- 183 : « Publiée — en recherche de transporteur » libère la course.
  if v_status = ''published'' then
    if exists (select 1 from public.transport_orders o
                where o.mission_id = p_mission_id and o.status in (''picked_up'', ''delivered'')) then
      raise exception ''Véhicule déjà chargé : impossible de remettre cette course en recherche.'';
    end if;
    select o.id into v_order_id from public.transport_orders o
     where o.mission_id = p_mission_id and o.status = ''partner_confirmed'' for update;
    if v_order_id is not null then
      perform secoto_private.od_republier(v_order_id, ''Remise en recherche par SECOTO (admin)'');
      select * into v_mission from public.missions m where m.id = p_mission_id;
      return secoto_private.finish_operation(''admin_set_stage'', p_idempotency_key,
        to_jsonb(v_mission) || jsonb_build_object(''commande_remise_en_recherche'', v_order_id));
    end if;
    update public.missions set assigned_transporter_id = null, assigned_transporter_name = null
     where id = p_mission_id and assigned_transporter_id is not null;
    select * into v_mission from public.missions m where m.id = p_mission_id;
    v_progress := ''assigned_pending'';
  end if;

  if v_status not in (''published'', ''assigned'', ''completed'', ''cancelled'') then');
