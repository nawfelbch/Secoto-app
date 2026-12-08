-- ============================================================================
-- SECOTO 171 — Les commandes ne s'affichent plus dans « Réservations à régler »
-- ----------------------------------------------------------------------------
-- Bug du 08/12/2026 (CMD-2026-09A329A5). Les missions créées pour une commande
-- (transport_orders) gardaient missions.payment_status = 'awaiting_payment'.
-- L'onglet « Courses » du client les affichait alors dans l'ancien écran
-- « Réservations à régler » (frais de réservation 20 %, devis à signer) :
-- 330 € de « frais » au lieu du prix total, et un paiement bloqué par
-- « Le devis doit être signé avant le paiement ».
-- Le règlement d'une commande se fait dans « Mes commandes » (« Payer
-- maintenant ») : la mission liée n'attend donc aucun paiement de frais.
-- Règle : une mission liée à une commande passe de 'awaiting_payment' à
-- 'not_required' (rattrapage + deux déclencheurs). Aucun montant ni paiement
-- n'est modifié. Migration rejouable.
-- ============================================================================

-- 1. Rattrapage --------------------------------------------------------------
update public.missions m
   set payment_status = 'not_required'
 where m.payment_status = 'awaiting_payment'
   and (m.od_order_id is not null
        or exists (select 1 from public.transport_orders o where o.mission_id = m.id));

-- 2. Mission créée ou modifiée avec un lien commande ---------------------------
create or replace function secoto_private.trg_mission_commande_sans_frais()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  if new.payment_status = 'awaiting_payment'
     and (new.od_order_id is not null
          or exists (select 1 from public.transport_orders o where o.mission_id = new.id)) then
    new.payment_status := 'not_required';
  end if;
  return new;
end;
$f$;
revoke all on function secoto_private.trg_mission_commande_sans_frais() from public, anon, authenticated;

drop trigger if exists trg_secoto_mission_commande_sans_frais on public.missions;
create trigger trg_secoto_mission_commande_sans_frais
  before insert or update of payment_status, od_order_id on public.missions
  for each row execute function secoto_private.trg_mission_commande_sans_frais();

-- 3. Commande rattachée à une mission après coup ------------------------------
create or replace function secoto_private.trg_commande_mission_sans_frais()
returns trigger language plpgsql security definer set search_path = ''
as $f$
begin
  if new.mission_id is not null then
    update public.missions set payment_status = 'not_required'
     where id = new.mission_id and payment_status = 'awaiting_payment';
  end if;
  return new;
end;
$f$;
revoke all on function secoto_private.trg_commande_mission_sans_frais() from public, anon, authenticated;

drop trigger if exists trg_secoto_commande_mission_sans_frais on public.transport_orders;
create trigger trg_secoto_commande_mission_sans_frais
  after insert or update of mission_id on public.transport_orders
  for each row execute function secoto_private.trg_commande_mission_sans_frais();

-- Contrôle bloquant ------------------------------------------------------------
do $controle$
declare
  v_reste integer;
begin
  select count(*) into v_reste from public.missions m
   where m.payment_status = 'awaiting_payment'
     and (m.od_order_id is not null
          or exists (select 1 from public.transport_orders o where o.mission_id = m.id));
  if v_reste <> 0 then
    raise exception '171 : % mission(s) de commande encore « à régler »', v_reste;
  end if;
end
$controle$;
