-- ============================================================================
-- SECOTO 176 — Un seul SMS au client, mais complet (décision de Nawfal du
-- 08/12/2026 : « trop de SMS se retourne contre nous »).
-- ----------------------------------------------------------------------------
-- Le SMS envoyé 1 h après le prix (152) dit désormais l'essentiel :
--   trajet, prix tout compris, date limite du prix garanti, 0 € aujourd'hui /
--   paiement à la livraison, et le nombre RÉEL de transporteurs validés à qui
--   la demande part dès la réservation (FOMO honnête : on ne dit jamais qu'un
--   transporteur est déjà disponible ; chiffre calculé au moment de l'envoi,
--   phrase omise sous 3 transporteurs ou si le SMS dépasserait 2 SMS).
-- Texte en alphabet SMS standard (plus de « → ») : 2 SMS facturés au lieu de 3.
-- Les relances SMS J+1 / J+3 (173) sont coupées : e-mails seulement.
-- Aucun prix modifié. Migration rejouable.
-- ============================================================================

-- 1. Les relances SMS J+1 / J+3 ne partent jamais (interrupteur à false, même
--    si le SQL 173 est collé après celui-ci).
update public.app_settings
   set value = value || jsonb_build_object('sms_actif', false)
 where key = 'relances_devis';

-- 2. Texte du SMS : modèle avec %3$s = prix, %4$s = date limite, %5$s = jeton.
create or replace function secoto_private.sms_devis_modele(p_quote uuid)
returns text language plpgsql stable security definer set search_path = ''
as $f$
declare
  v_q public.transport_quotes%rowtype;
  v_a text;
  v_b text;
  v_n integer := 0;
  v_qui text;
  v_debut text;
  v_fin text;
  v_dispo text := '';
  v_sms text;
begin
  select * into v_q from public.transport_quotes q where q.id = p_quote;
  -- Villes en alphabet SMS standard (un seul caractère hors alphabet fait passer
  -- tout le SMS en Unicode : 70 caractères par SMS au lieu de 160).
  v_a := left(translate(replace(replace(coalesce(v_q.pickup ->> 'city', ''), 'œ', 'oe'), 'Œ', 'Oe'), 'âêîôûëïÿçÂÊÎÔÛËÏŸ→%', 'aeioueiycAEIOUEIY- '), 28);
  v_b := left(translate(replace(replace(coalesce(v_q.delivery ->> 'city', ''), 'œ', 'oe'), 'Œ', 'Oe'), 'âêîôûëïÿçÂÊÎÔÛËÏŸ→%', 'aeioueiycAEIOUEIY- '), 28);
  v_qui := case when v_q.mode = 'convoyage' then 'convoyeurs' else 'transporteurs' end;
  begin
    select count(*) into v_n from public.accounts c
     where c.role::text = 'transporter' and c.is_verified and c.deleted_at is null
       and not coalesce(c.is_internal, false)
       and secoto_private.carrier_eligible_for_trip(c.id, v_q.pickup, v_q.delivery, v_q.pickup_at);
  exception when others then
    v_n := 0;  -- un comptage raté n'empêche jamais le SMS
  end;
  if v_n >= 3 then
    v_dispo := format(' Envoi immédiat à %s %s validés.', v_n, v_qui);
  end if;
  v_debut := format('SECOTO : %s - %s : %%3$s € tout compris, garanti jusqu''au %%4$s.%s', v_a, v_b, v_dispo);
  v_fin := ' 0 € aujourd''hui, payé à la livraison. Réservez : https://app.secoto-transport.fr/?reprendre=%5$s';
  v_sms := v_debut || v_fin;
  -- Au-delà de 2 SMS (306 caractères, prix 5, date 11, jeton 64, € compte 2) :
  -- on retire la phrase sur les transporteurs plutôt que de payer un 3e SMS.
  if length(replace(replace(replace(replace(v_sms, '%3$s', '00000'), '%4$s', '00/00 00h00'), '%5$s', repeat('x', 64)), '€', '€€')) > 306 then
    v_sms := replace(v_sms, v_dispo, '');
  end if;
  return v_sms;
end;
$f$;
revoke all on function secoto_private.sms_devis_modele(uuid) from public, anon, authenticated;

select secoto_private.mig074_patch('public.secoto_automatisation_tick()'::regprocedure,
  $a$format('SECOTO : votre prix pour %s → %s est prêt : %s €, garanti jusqu''au %s. Réservez en 1 minute : https://app.secoto-transport.fr/?reprendre=%s',$a$,
  $n$format(secoto_private.sms_devis_modele(t.id),  -- 176$n$);
