-- 193 : commission du Recouvrement + liens de paiement (carte ou virement) depuis son espace.
-- Décision de Nawfal, 18/12/2026.
--
-- Commission : 10 % de la MARGE SECOTO de la course (prix client − part transporteur), jamais
-- du prix total, réglable par l'admin (app_settings['equipe'].commission_recouvrement_pct).
-- Elle naît seulement pour une course EN RETARD récupérée par un compte « recouvrement » :
--   · il la marque payée (virement ou espèces reçus), ou
--   · le client paie après qu'il a créé un lien de paiement pour elle.
-- Une seule commission par course. L'admin la valide, puis la marque payée.
--
-- Lien de paiement (lié à la course) :
--   · mission créée par SECOTO : vrai lien carte (devis-pay, déjà existant) ; le paiement
--     marque la course payée tout seul ;
--   · commande de l'app : lien vers « Mes commandes › Payer maintenant ».
--   Le message à envoyer porte aussi l'IBAN et la référence pour le virement.
-- Rejouable sans erreur.

update public.app_settings
   set value = jsonb_build_object('commission_recouvrement_pct', 10) || value
 where key = 'equipe' and not (value ? 'commission_recouvrement_pct');

create table if not exists public.recouvrement_liens (
  id uuid primary key default gen_random_uuid(),
  cible text not null check (cible in ('commande', 'mission')),
  cible_id uuid not null,
  agent_id uuid references public.accounts(id) on delete set null,
  en_retard boolean not null default false,
  url text not null,
  created_at timestamptz not null default now()
);
create index if not exists recouvrement_liens_cible_idx on public.recouvrement_liens (cible, cible_id, created_at desc);

create table if not exists public.recouvrement_commissions (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.accounts(id) on delete cascade,
  cible text not null check (cible in ('commande', 'mission')),
  cible_id uuid not null,
  ref text,
  marge_cents integer not null,
  pct numeric not null,
  montant_cents integer not null check (montant_cents >= 0),
  origine text not null check (origine in ('marque_paye', 'lien')),
  statut text not null default 'en_attente' check (statut in ('en_attente', 'validee', 'payee', 'annulee')),
  created_at timestamptz not null default now(),
  validee_at timestamptz,
  payee_at timestamptz,
  unique (cible, cible_id)
);

alter table public.recouvrement_liens enable row level security;
alter table public.recouvrement_commissions enable row level security;
revoke all on public.recouvrement_liens, public.recouvrement_commissions from anon, authenticated;

-- Marge SECOTO d'une course (jamais négative).
create or replace function secoto_private.recouvrement_marge(p_cible text, p_id uuid)
returns integer language sql stable security definer set search_path to '' as $$
  select case p_cible
    when 'commande' then (select greatest(coalesce(o.client_price_cents, 0) - coalesce(o.partner_pay_cents, 0), 0)
                            from public.transport_orders o where o.id = p_id)
    when 'mission' then (select greatest(round((coalesce(m.client_price, 0)
                                  - coalesce(m.manual_carrier_pay, m.carrier_pay, 0)) * 100)::int, 0)
                           from public.missions m where m.id = p_id)
  end;
$$;

-- Crée la commission (une seule par course), seulement pour un compte « recouvrement ».
create or replace function secoto_private.recouvrement_commission(p_cible text, p_id uuid, p_agent uuid, p_origine text)
returns void language plpgsql security definer set search_path to '' as $$
declare v_pct numeric := secoto_private.equipe_reglage('commission_recouvrement_pct', 10);
        v_marge integer; v_ref text;
begin
  if p_agent is null or not exists (select 1 from public.accounts a where a.id = p_agent and a.role::text = 'recouvrement') then
    return;
  end if;
  v_marge := coalesce(secoto_private.recouvrement_marge(p_cible, p_id), 0);
  v_ref := case p_cible when 'commande' then (select o.public_ref from public.transport_orders o where o.id = p_id)
                        else (select m.public_ref from public.missions m where m.id = p_id) end;
  insert into public.recouvrement_commissions(agent_id, cible, cible_id, ref, marge_cents, pct, montant_cents, origine)
  values (p_agent, p_cible, p_id, v_ref, v_marge, v_pct, floor(v_marge * v_pct / 100)::int, p_origine)
  on conflict (cible, cible_id) do nothing;
end;
$$;

-- Le client a payé après un lien créé par le recouvrement sur une course en retard.
create or replace function secoto_private.recouvrement_commission_si_lien(p_cible text, p_id uuid)
returns void language plpgsql security definer set search_path to '' as $$
declare v_agent uuid;
begin
  select l.agent_id into v_agent from public.recouvrement_liens l
   where l.cible = p_cible and l.cible_id = p_id and l.en_retard
   order by l.created_at desc limit 1;
  if v_agent is not null then perform secoto_private.recouvrement_commission(p_cible, p_id, v_agent, 'lien'); end if;
end;
$$;

create or replace function secoto_private.trg_recouvrement_lien_mission_paye()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.paid_at is not null and old.paid_at is null and new.mission_id is not null then
    perform secoto_private.recouvrement_commission_si_lien('mission', new.mission_id);
  end if;
  return new;
end;
$$;
drop trigger if exists recouvrement_lien_mission_paye on public.devis_payment_links;
create trigger recouvrement_lien_mission_paye after update of paid_at on public.devis_payment_links
  for each row execute function secoto_private.trg_recouvrement_lien_mission_paye();

create or replace function secoto_private.trg_recouvrement_commande_payee()
returns trigger language plpgsql security definer set search_path to '' as $$
begin
  if new.status = 'paid' and old.status is distinct from 'paid' and new.order_id is not null then
    perform secoto_private.recouvrement_commission_si_lien('commande', new.order_id);
  end if;
  return new;
end;
$$;
drop trigger if exists recouvrement_commande_payee on public.payments;
create trigger recouvrement_commande_payee after update of status on public.payments
  for each row execute function secoto_private.trg_recouvrement_commande_payee();

-- Liste du recouvrement : une mission payée par lien carte compte comme payée.
create or replace function secoto_private.recouvrement_lignes()
returns table (
  cible text, cible_id uuid, ref text, client text, telephone text, email text,
  trajet text, course_le timestamptz, montant_cents integer, statut text, jours_retard integer,
  mode text, livre boolean)
language sql stable security definer set search_path to '' as $$
  with cmd as (
    select o.id, o.public_ref, o.status, o.pickup_at, o.updated_at, o.mission_id,
           coalesce(p.amount_cents, o.client_price_cents) montant, p.status pay_status,
           coalesce(p.virement_pro, false) virement_pro, p.reglement_echeance, o.mode_reglement,
           coalesce(a.company_name, a.full_name) client, a.phone, a.email,
           coalesce(q.pickup ->> 'city', '?') || ' → ' || coalesce(q.delivery ->> 'city', '?') trajet,
           (select max(e.created_at) from public.mission_tracking_events e
             where e.mission_id = o.mission_id and e.event_type in ('delivery_completed', 'delivered')
               and e.superseded_at is null) livre_le
      from public.transport_orders o
      join public.accounts a on a.id = o.account_id
      left join public.transport_quotes q on q.id = o.quote_id
      left join public.payments p on p.id = o.payment_id
     where o.status in ('partner_confirmed', 'delivered')
       and not coalesce(o.is_test, false) and not secoto_private.compte_de_test(a.email)
  )
  select 'commande', c.id, c.public_ref, c.client, c.phone, c.email, c.trajet, c.pickup_at, c.montant,
         -- « cancelled » / « refunded » sur une course livrée = réglée hors carte (espèces, virement direct) ou remboursée.
         case when c.pay_status in ('paid', 'cancelled', 'refunded') then 'paye'
              when c.status = 'delivered' and now() > case when c.virement_pro
                     then coalesce(c.reglement_echeance, coalesce(c.livre_le, c.updated_at) + interval '30 days')
                     else coalesce(c.livre_le, c.updated_at) + interval '1 day' end then 'retard'
              else 'attente' end,
         case when c.pay_status not in ('paid', 'cancelled', 'refunded') and c.status = 'delivered'
              then greatest(0, floor(extract(epoch from now() - coalesce(c.livre_le, c.updated_at)) / 86400))::int end,
         c.mode_reglement, c.status = 'delivered'
    from cmd c
  union all
  select 'mission', m.id, m.public_ref, coalesce(nullif(m.client_name, ''), 'Client'), m.client_phone, m.client_contact,
         coalesce(m.from_city, '?') || ' → ' || coalesce(m.to_city, '?'), m.mission_date,
         round(coalesce(m.client_price, 0) * 100)::int,
         case when mp.mission_id is not null or lp.paye then 'paye'
              when coalesce(m.progress_status::text, '') in ('delivery_completed', 'completed') or m.status::text = 'completed'
                   then case when now() > m.mission_date + interval '1 day' then 'retard' else 'attente' end
              else 'attente' end,
         case when mp.mission_id is null and not lp.paye
                   and (coalesce(m.progress_status::text, '') in ('delivery_completed', 'completed') or m.status::text = 'completed')
              then greatest(0, floor(extract(epoch from now() - m.mission_date) / 86400))::int end,
         m.payment_method::text,
         coalesce(m.progress_status::text, '') in ('delivery_completed', 'completed') or m.status::text = 'completed'
    from public.missions m
    left join public.recouvrement_missions_payees mp on mp.mission_id = m.id
    -- 193 : payée par carte avec un lien de paiement (devis-pay).
    cross join lateral (select exists (select 1 from public.devis_payment_links dl
                                        where dl.mission_id = m.id and dl.paid_at is not null) paye) lp
   where m.created_by_role::text = 'admin' and m.od_order_id is null
     and m.status::text in ('assigned', 'completed')
     and not coalesce(m.is_test, false)
     and m.created_at >= timestamptz '2026-12-01 00:00+01'   -- les missions plus anciennes sont soldées
     and coalesce(m.client_price, 0) > 0
     and (nullif(m.client_phone, '') is not null or nullif(m.client_name, '') is not null)
     and not exists (select 1 from public.transport_orders o where o.mission_id = m.id);
$$;

create or replace function public.secoto_recouvrement_marquer_paye(p_cible text, p_id uuid, p_mode text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('recouvrement');
        v_statut text;
        v_order public.transport_orders%rowtype; v_payment public.payments%rowtype;
        v_mode text := coalesce(nullif(p_mode, ''), 'virement');
begin
  if v_mode not in ('virement', 'especes', 'carte', 'autre') then raise exception 'Mode de paiement invalide.'; end if;
  -- 193 : statut avant paiement (la commission ne vaut que pour une course en retard).
  select l.statut into v_statut from secoto_private.recouvrement_lignes() l where l.cible = p_cible and l.cible_id = p_id;
  if p_cible = 'mission' then
    if not exists (select 1 from secoto_private.recouvrement_lignes() l where l.cible = 'mission' and l.cible_id = p_id) then
      raise exception 'Mission introuvable.';
    end if;
    insert into public.recouvrement_missions_payees(mission_id, mode, paye_par) values (p_id, v_mode, v_uid)
    on conflict (mission_id) do nothing;
    perform secoto_private.audit('recouvrement_paye', 'mission', p_id::text, jsonb_build_object('mode', v_mode));
    if v_statut = 'retard' then perform secoto_private.recouvrement_commission('mission', p_id, v_uid, 'marque_paye'); end if;
    return jsonb_build_object('result', 'paid');
  elsif p_cible <> 'commande' then
    raise exception 'Cible invalide.';
  end if;

  select * into v_order from public.transport_orders o where o.id = p_id for update;
  if not found or v_order.status not in ('partner_confirmed', 'delivered') then raise exception 'Commande introuvable.'; end if;
  select * into v_payment from public.payments p where p.id = v_order.payment_id for update;
  if not found then raise exception 'Paiement introuvable.'; end if;
  if v_payment.status = 'paid' then return jsonb_build_object('result', 'deja_paye'); end if;
  if v_payment.empreinte_statut = 'ok' then
    raise exception 'Un montant est encore bloqué sur la carte du client : demandez à l''admin de le libérer avant de marquer la course payée.';
  end if;
  if v_payment.status not in ('pending', 'requires_capture', 'capture_failed') then
    raise exception 'Paiement dans l''état « % » : à voir avec l''admin.', v_payment.status;
  end if;
  update public.payments
     set status = 'paid', paid_at = now(), captured_at = now(), reglement_echeance = null,
         debit_a_livraison = false,   -- plus aucun débit possible sur la carte
         last_error = format('Payé par %s (confirmé par SECOTO)', v_mode), updated_at = now()
   where id = v_payment.id;
  if v_order.status = 'delivered' then perform secoto_private.od_issue_invoice(v_order.id); end if;
  perform secoto_private.notify_event(v_order.account_id, 'payment', 'Paiement reçu',
    format('Commande %s : votre règlement de %s est bien reçu. Merci !', v_order.public_ref, secoto_private.reglement_eur(v_payment.amount_cents)),
    null, 'courses', 'recouvrement-paye:' || v_order.id::text, v_order.id);
  perform secoto_private.audit('recouvrement_paye', 'transport_order', v_order.id::text, jsonb_build_object('mode', v_mode));
  if v_statut = 'retard' then perform secoto_private.recouvrement_commission('commande', v_order.id, v_uid, 'marque_paye'); end if;
  return jsonb_build_object('result', 'paid');
end;
$$;

create or replace function public.secoto_admin_equipe()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  return jsonb_build_object(
    'reglages', coalesce((select value from public.app_settings where key = 'equipe'), '{}'::jsonb),
    'membres', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'nom', coalesce(a.full_name, a.email), 'email', a.email,
        'role', a.role) order by a.role, a.full_name)
      from public.accounts a where a.role::text in ('recouvrement', 'commercial') and a.deleted_at is null), '[]'::jsonb),
    'commissions', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'ref', o.public_ref,
        'commercial', (select coalesce(x.full_name, x.email) from public.accounts x where x.id = c.commercial_id),
        'marge_cents', c.marge_cents, 'pct', c.pct, 'montant_cents', c.montant_cents, 'statut', c.statut,
        'commande_statut', o.status, 'created_at', c.created_at) order by c.created_at desc)
      from public.commercial_commissions c join public.transport_orders o on o.id = c.order_id), '[]'::jsonb),
    -- 193 : commissions du recouvrement.
    'commissions_recouvrement', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'ref', c.ref,
        'agent', (select coalesce(x.full_name, x.email) from public.accounts x where x.id = c.agent_id),
        'marge_cents', c.marge_cents, 'pct', c.pct, 'montant_cents', c.montant_cents, 'statut', c.statut,
        'origine', c.origine, 'created_at', c.created_at) order by c.created_at desc)
      from public.recouvrement_commissions c), '[]'::jsonb),
    'propositions', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'cible', p.cible, 'cible_id', p.cible_id,
        'ref', coalesce((select o.public_ref from public.transport_orders o where p.cible = 'commande' and o.id = p.cible_id),
                        (select m.public_ref from public.missions m where p.cible = 'mission' and m.id = p.cible_id)),
        'transporteur_nom', p.transporteur_nom, 'transporteur_tel', p.transporteur_tel, 'prix_cents', p.prix_cents,
        'note', p.note, 'statut', p.statut, 'created_at', p.created_at) order by p.created_at desc)
      from public.commercial_propositions p where p.created_at > now() - interval '60 days'), '[]'::jsonb));
end;
$$;

-- Lien de paiement lié à la course (carte ; le virement est dans le message).
create or replace function public.secoto_recouvrement_lien(p_cible text, p_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('recouvrement');
        v_l record; v_base text; v_url text; v_link public.devis_payment_links%rowtype;
begin
  select * into v_l from secoto_private.recouvrement_lignes() l where l.cible = p_cible and l.cible_id = p_id;
  if not found then raise exception 'Course introuvable.'; end if;
  if v_l.statut = 'paye' then raise exception 'Cette course est déjà payée.'; end if;
  select coalesce(value ->> 'app_url', 'https://app.secoto-transport.fr') into v_base
    from public.app_settings where key = 'branding';
  v_base := coalesce(v_base, 'https://app.secoto-transport.fr');
  if p_cible = 'mission' then
    v_link := secoto_private.devis_link(p_id, v_l.montant_cents, 30, v_uid);
    v_url := v_base || '/.netlify/functions/devis-pay?t=' || v_link.token;
  else
    v_url := v_base || '/?ecran=courses';
  end if;
  insert into public.recouvrement_liens(cible, cible_id, agent_id, en_retard, url)
  values (p_cible, p_id, v_uid, v_l.statut = 'retard', v_url);
  perform secoto_private.audit('recouvrement_lien', p_cible, p_id::text, jsonb_build_object('url', v_url));
  return jsonb_build_object('url', v_url, 'cible', p_cible, 'ref', v_l.ref, 'montant_cents', v_l.montant_cents,
                            'connexion', p_cible = 'commande');
end;
$$;

create or replace function public.secoto_recouvrement_mes_commissions()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('recouvrement');
begin
  return jsonb_build_object(
    'pct', secoto_private.equipe_reglage('commission_recouvrement_pct', 10),
    'lignes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'ref', c.ref, 'montant_cents', c.montant_cents, 'statut', c.statut, 'origine', c.origine,
        'created_at', c.created_at, 'validee_at', c.validee_at, 'payee_at', c.payee_at) order by c.created_at desc)
      from public.recouvrement_commissions c where c.agent_id = v_uid), '[]'::jsonb));
end;
$$;

-- Réglages admin : ajoute le % du recouvrement (paramètre facultatif, compatible avec l'ancien appel).
drop function if exists public.secoto_admin_equipe_reglages(numeric, integer);
create or replace function public.secoto_admin_equipe_reglages(p_pct numeric, p_delai_h integer, p_pct_recouvrement numeric default null)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v jsonb;
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if p_pct is null or p_pct < 0 or p_pct > 100 then raise exception 'Le pourcentage doit être entre 0 et 100.'; end if;
  if p_pct_recouvrement is not null and (p_pct_recouvrement < 0 or p_pct_recouvrement > 100) then
    raise exception 'Le pourcentage doit être entre 0 et 100.';
  end if;
  if p_delai_h is null or p_delai_h < 0 or p_delai_h > 720 then raise exception 'Délai invalide.'; end if;
  v := coalesce((select value from public.app_settings where key = 'equipe'), '{}'::jsonb)
       || jsonb_build_object('commission_commercial_pct', p_pct, 'sans_transporteur_delai_h', p_delai_h);
  if p_pct_recouvrement is not null then v := v || jsonb_build_object('commission_recouvrement_pct', p_pct_recouvrement); end if;
  insert into public.app_settings(key, value) values ('equipe', v)
  on conflict (key) do update set value = excluded.value;
  return v;
end;
$$;

create or replace function public.secoto_admin_commission_recouvrement_statut(p_id uuid, p_statut text)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if p_statut not in ('en_attente', 'validee', 'payee', 'annulee') then raise exception 'Statut invalide.'; end if;
  update public.recouvrement_commissions set statut = p_statut,
         validee_at = case when p_statut in ('validee', 'payee') then coalesce(validee_at, now()) else validee_at end,
         payee_at = case when p_statut = 'payee' then now() else payee_at end
   where id = p_id;
  if not found then raise exception 'Commission introuvable.'; end if;
  return jsonb_build_object('statut', p_statut);
end;
$$;

-- ---------------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------------
revoke all on function secoto_private.recouvrement_marge(text, uuid) from public, anon, authenticated;
revoke all on function secoto_private.recouvrement_commission(text, uuid, uuid, text) from public, anon, authenticated;
revoke all on function secoto_private.recouvrement_commission_si_lien(text, uuid) from public, anon, authenticated;
revoke all on function secoto_private.trg_recouvrement_lien_mission_paye() from public, anon, authenticated;
revoke all on function secoto_private.trg_recouvrement_commande_payee() from public, anon, authenticated;
revoke all on function secoto_private.recouvrement_lignes() from public, anon, authenticated;

do $g$
declare f text;
begin
  foreach f in array array[
    'public.secoto_recouvrement_marquer_paye(text, uuid, text)',
    'public.secoto_recouvrement_lien(text, uuid)',
    'public.secoto_recouvrement_mes_commissions()',
    'public.secoto_admin_equipe()',
    'public.secoto_admin_equipe_reglages(numeric, integer, numeric)',
    'public.secoto_admin_commission_recouvrement_statut(uuid, text)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $g$;
