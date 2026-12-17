-- 192 : espaces « Recouvrement » et « Commercial » (rôles à accès limité) + SMS de suivi transporteur.
-- Décision de Nawfal, 17/12/2026.
--
-- Rôles : accounts.role = 'recouvrement' ou 'commercial'. Ils ne se prennent jamais à
-- l'inscription (handle_new_user n'accepte que client / transporter / broker) : seul
-- l'admin les donne, avec public.secoto_admin_equipe_donner.
-- Tables : RLS active sans politique, droits retirés à anon et authenticated. Tout passe par
-- des fonctions SECURITY DEFINER qui vérifient le rôle (l'admin voit tout).
-- Aucun total de chiffre d'affaires ni de marge globale n'est renvoyé à ces rôles.
-- Rejouable sans erreur.

-- ---------------------------------------------------------------------------
-- Réglages (modifiables par l'admin)
-- ---------------------------------------------------------------------------
insert into public.app_settings(key, value)
values ('equipe', jsonb_build_object(
  'commission_commercial_pct', 10,          -- % de la marge SECOTO de la course, jamais du prix total
  'sans_transporteur_delai_h', 24,          -- délai avant qu'une mission apparaisse au commercial
  'devis_abandonnes_jours', 60))
on conflict (key) do nothing;

create or replace function secoto_private.equipe_reglage(p_cle text, p_defaut numeric)
returns numeric language sql stable security definer set search_path to '' as $$
  select coalesce((select (value ->> p_cle)::numeric from public.app_settings where key = 'equipe'), p_defaut);
$$;

-- Vérifie que l'utilisateur a le rôle de l'espace (ou est admin). Renvoie son id.
create or replace function secoto_private.assert_espace(p_espace text)
returns uuid language plpgsql stable security definer set search_path to '' as $$
declare v_uid uuid := auth.uid(); v_role text;
begin
  if v_uid is null then raise exception 'Connexion requise.' using errcode = '42501'; end if;
  select a.role::text into v_role from public.accounts a
   where a.id = v_uid and a.deleted_at is null and coalesce(a.status::text, 'active') <> 'suspended';
  if v_role = 'admin' or v_role = p_espace then return v_uid; end if;
  raise exception 'Accès réservé à l''espace %.', p_espace using errcode = '42501';
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.equipe_relances (
  id uuid primary key default gen_random_uuid(),
  cible text not null check (cible in ('commande', 'mission', 'devis', 'prospect')),
  cible_id uuid not null,
  espace text not null check (espace in ('recouvrement', 'commercial')),
  fait_le date not null default current_date,
  note text check (char_length(note) <= 2000),
  auteur_id uuid references public.accounts(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists equipe_relances_cible_idx on public.equipe_relances (cible, cible_id, created_at desc);

-- Paiement des missions créées par SECOTO (réglées hors de l'app, ex. virement).
create table if not exists public.recouvrement_missions_payees (
  mission_id uuid primary key references public.missions(id) on delete cascade,
  paye_at timestamptz not null default now(),
  mode text not null default 'virement' check (mode in ('virement', 'especes', 'carte', 'autre')),
  paye_par uuid references public.accounts(id) on delete set null
);

create table if not exists public.commercial_devis_suivi (
  quote_id uuid primary key references public.transport_quotes(id) on delete cascade,
  statut text not null default 'a_relancer' check (statut in ('a_relancer', 'converti', 'perdu')),
  commercial_id uuid references public.accounts(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.commercial_prospects (
  id uuid primary key default gen_random_uuid(),
  societe text not null check (char_length(societe) between 1 and 200),
  contact text check (char_length(contact) <= 200),
  telephone text check (char_length(telephone) <= 40),
  email text check (char_length(email) <= 200),
  besoin text check (char_length(besoin) <= 1000),
  note text check (char_length(note) <= 2000),
  statut text not null default 'a_contacter' check (statut in ('a_contacter', 'en_discussion', 'client_actif', 'perdu')),
  prochaine_relance date,
  commercial_id uuid references public.accounts(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.commercial_propositions (
  id uuid primary key default gen_random_uuid(),
  cible text not null check (cible in ('commande', 'mission')),
  cible_id uuid not null,
  commercial_id uuid references public.accounts(id) on delete set null,
  transporteur_nom text not null check (char_length(transporteur_nom) between 1 and 200),
  transporteur_tel text check (char_length(transporteur_tel) <= 40),
  prix_cents integer not null check (prix_cents > 0),
  note text check (char_length(note) <= 1000),
  statut text not null default 'proposee' check (statut in ('proposee', 'retenue', 'refusee')),
  created_at timestamptz not null default now()
);

create table if not exists public.commercial_commissions (
  id uuid primary key default gen_random_uuid(),
  commercial_id uuid not null references public.accounts(id) on delete cascade,
  order_id uuid not null unique references public.transport_orders(id) on delete cascade,
  quote_id uuid references public.transport_quotes(id) on delete set null,
  marge_cents integer not null,
  pct numeric not null,
  montant_cents integer not null check (montant_cents >= 0),
  statut text not null default 'en_attente' check (statut in ('en_attente', 'validee', 'payee', 'annulee')),
  created_at timestamptz not null default now(),
  validee_at timestamptz,
  payee_at timestamptz
);

alter table public.missions add column if not exists sms_contact_transporteur_at timestamptz;

alter table public.equipe_relances enable row level security;
alter table public.recouvrement_missions_payees enable row level security;
alter table public.commercial_devis_suivi enable row level security;
alter table public.commercial_prospects enable row level security;
alter table public.commercial_propositions enable row level security;
alter table public.commercial_commissions enable row level security;
revoke all on public.equipe_relances, public.recouvrement_missions_payees, public.commercial_devis_suivi,
  public.commercial_prospects, public.commercial_propositions, public.commercial_commissions from anon, authenticated;

-- ---------------------------------------------------------------------------
-- RECOUVREMENT
-- ---------------------------------------------------------------------------
-- Une ligne par course à encaisser (commandes en ligne + missions créées par SECOTO).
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
         case when mp.mission_id is not null then 'paye'
              when coalesce(m.progress_status::text, '') in ('delivery_completed', 'completed') or m.status::text = 'completed'
                   then case when now() > m.mission_date + interval '1 day' then 'retard' else 'attente' end
              else 'attente' end,
         case when mp.mission_id is null
                   and (coalesce(m.progress_status::text, '') in ('delivery_completed', 'completed') or m.status::text = 'completed')
              then greatest(0, floor(extract(epoch from now() - m.mission_date) / 86400))::int end,
         m.payment_method::text,
         coalesce(m.progress_status::text, '') in ('delivery_completed', 'completed') or m.status::text = 'completed'
    from public.missions m
    left join public.recouvrement_missions_payees mp on mp.mission_id = m.id
   where m.created_by_role::text = 'admin' and m.od_order_id is null
     and m.status::text in ('assigned', 'completed')
     and not coalesce(m.is_test, false)
     and m.created_at >= timestamptz '2026-12-01 00:00+01'   -- les missions plus anciennes sont soldées
     and coalesce(m.client_price, 0) > 0
     and (nullif(m.client_phone, '') is not null or nullif(m.client_name, '') is not null)
     and not exists (select 1 from public.transport_orders o where o.mission_id = m.id);
$$;

create or replace function public.secoto_recouvrement_liste()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform secoto_private.assert_espace('recouvrement');
  return jsonb_build_object(
    -- Seul total affiché : la somme des impayés en cours (en retard).
    'impayes_cents', coalesce((select sum(l.montant_cents) from secoto_private.recouvrement_lignes() l where l.statut = 'retard'), 0),
    'lignes', coalesce((select jsonb_agg(jsonb_build_object(
        'cible', l.cible, 'id', l.cible_id, 'ref', l.ref, 'client', l.client, 'telephone', l.telephone,
        'email', l.email, 'trajet', l.trajet, 'course_le', l.course_le, 'montant_cents', l.montant_cents,
        'statut', l.statut, 'jours_retard', l.jours_retard, 'mode', l.mode, 'livre', l.livre,
        'derniere_relance', r.fait_le, 'note', r.note, 'relances', r.n)
        order by case l.statut when 'retard' then 0 when 'attente' then 1 else 2 end,
                 l.jours_retard desc nulls last, l.course_le desc)
      from secoto_private.recouvrement_lignes() l
      left join lateral (
        select x.fait_le, x.note, count(*) over () n from public.equipe_relances x
         where x.cible = l.cible and x.cible_id = l.cible_id and x.espace = 'recouvrement'
         order by x.fait_le desc, x.created_at desc limit 1) r on true
      where l.statut <> 'paye' or l.course_le > now() - interval '90 days'), '[]'::jsonb));
end;
$$;

create or replace function public.secoto_equipe_relance(p_cible text, p_cible_id uuid, p_espace text, p_fait_le date, p_note text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace(p_espace); v_id uuid;
begin
  if p_cible not in ('commande', 'mission', 'devis', 'prospect') then raise exception 'Cible invalide.'; end if;
  if p_espace = 'recouvrement' and p_cible not in ('commande', 'mission') then raise exception 'Cible invalide.'; end if;
  if p_espace = 'commercial' and p_cible not in ('devis', 'prospect') then raise exception 'Cible invalide.'; end if;
  if p_fait_le is not null and (p_fait_le > current_date + 1 or p_fait_le < current_date - 365) then
    raise exception 'Date de relance invalide.';
  end if;
  insert into public.equipe_relances(cible, cible_id, espace, fait_le, note, auteur_id)
  values (p_cible, p_cible_id, p_espace, coalesce(p_fait_le, current_date), left(nullif(trim(p_note), ''), 2000), v_uid)
  returning id into v_id;
  return jsonb_build_object('id', v_id);
end;
$$;

-- Marquer comme payé (virement ou espèces reçus hors de l'app).
create or replace function public.secoto_recouvrement_marquer_paye(p_cible text, p_id uuid, p_mode text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('recouvrement');
        v_order public.transport_orders%rowtype; v_payment public.payments%rowtype;
        v_mode text := coalesce(nullif(p_mode, ''), 'virement');
begin
  if v_mode not in ('virement', 'especes', 'carte', 'autre') then raise exception 'Mode de paiement invalide.'; end if;
  if p_cible = 'mission' then
    if not exists (select 1 from secoto_private.recouvrement_lignes() l where l.cible = 'mission' and l.cible_id = p_id) then
      raise exception 'Mission introuvable.';
    end if;
    insert into public.recouvrement_missions_payees(mission_id, mode, paye_par) values (p_id, v_mode, v_uid)
    on conflict (mission_id) do nothing;
    perform secoto_private.audit('recouvrement_paye', 'mission', p_id::text, jsonb_build_object('mode', v_mode));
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
  return jsonb_build_object('result', 'paid');
end;
$$;

-- ---------------------------------------------------------------------------
-- COMMERCIAL
-- ---------------------------------------------------------------------------
-- Devis où le client a vu son prix mais n'a pas réservé.
create or replace function public.secoto_commercial_devis_abandonnes()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_jours int := secoto_private.equipe_reglage('devis_abandonnes_jours', 60)::int;
begin
  perform secoto_private.assert_espace('commercial');
  return coalesce((select jsonb_agg(x order by x ->> 'abandon_le' desc) from (
    select jsonb_build_object(
      'id', q.id,
      'client', coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), 'Visiteur'),
      'pro', coalesce(a.client_type::text, '') = 'pro',
      'telephone', coalesce(nullif(q.contact_phone, ''), a.phone),
      'email', coalesce(nullif(q.contact_email, ''), a.email),
      'trajet', coalesce(q.pickup ->> 'city', '?') || ' → ' || coalesce(q.delivery ->> 'city', '?'),
      'vehicule', coalesce(nullif(q.vehicle ->> 'model', ''), q.vehicle ->> 'class'),
      'mode', q.mode,
      'prix_cents', coalesce((select (e ->> 'client_cents')::int from jsonb_array_elements(
                      case when jsonb_typeof(q.offres) = 'array' then q.offres else '[]'::jsonb end) e
                      where e ->> 'cle' = 'standard' limit 1), q.client_price_cents),
      'abandon_le', q.updated_at,
      'statut', coalesce(s.statut, 'a_relancer'),
      'derniere_relance', r.fait_le, 'note', r.note) x
    from public.transport_quotes q
    left join public.accounts a on a.id = q.account_id
    left join public.commercial_devis_suivi s on s.quote_id = q.id
    left join lateral (select y.fait_le, y.note from public.equipe_relances y
                        where y.cible = 'devis' and y.cible_id = q.id order by y.fait_le desc, y.created_at desc limit 1) r on true
    where q.status::text in ('priced', 'manual_priced', 'expired')
      and q.created_at > now() - make_interval(days => v_jours)
      and coalesce(q.client_price_cents, 0) > 0
      and (nullif(q.contact_phone, '') is not null or nullif(q.contact_email, '') is not null or a.id is not null)
      and (a.id is null or (a.role::text = 'client' and a.deleted_at is null and not secoto_private.compte_de_test(a.email)))
      and not secoto_private.compte_de_test(q.contact_email)
      and not exists (select 1 from public.transport_orders o where o.quote_id = q.id)
      and not exists (select 1 from public.transport_orders o where a.id is not null and o.account_id = a.id
                         and o.created_at > q.created_at and o.status <> 'cancelled')
    order by q.updated_at desc
    limit 300) t), '[]'::jsonb);
end;
$$;

-- converti / perdu / à relancer. « converti » exige une vraie commande : elle crée la commission.
create or replace function public.secoto_commercial_devis_statut(p_quote_id uuid, p_statut text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('commercial');
        v_q public.transport_quotes%rowtype; v_o public.transport_orders%rowtype;
        v_pct numeric := secoto_private.equipe_reglage('commission_commercial_pct', 10);
        v_marge integer; v_role text;
begin
  if p_statut not in ('a_relancer', 'converti', 'perdu') then raise exception 'Statut invalide.'; end if;
  select * into v_q from public.transport_quotes where id = p_quote_id;
  if not found then raise exception 'Devis introuvable.'; end if;
  if p_statut = 'converti' then
    select o.* into v_o from public.transport_orders o
     where o.status <> 'cancelled'
       and (o.quote_id = v_q.id or (v_q.account_id is not null and o.account_id = v_q.account_id and o.created_at > v_q.created_at))
     order by (o.quote_id = v_q.id) desc, o.created_at limit 1;
    if not found then
      raise exception 'Pas encore de réservation pour ce client : marquez « converti » une fois la course réservée.';
    end if;
    select a.role::text into v_role from public.accounts a where a.id = v_uid;
    v_marge := greatest(coalesce(v_o.client_price_cents, 0) - coalesce(v_o.partner_pay_cents, 0), 0);
    if v_role = 'commercial' then  -- l'admin peut classer un devis sans se créer de commission
      insert into public.commercial_commissions(commercial_id, order_id, quote_id, marge_cents, pct, montant_cents)
      values (v_uid, v_o.id, v_q.id, v_marge, v_pct, floor(v_marge * v_pct / 100)::int)
      on conflict (order_id) do nothing;
    end if;
  end if;
  insert into public.commercial_devis_suivi(quote_id, statut, commercial_id, updated_at)
  values (p_quote_id, p_statut, v_uid, now())
  on conflict (quote_id) do update set statut = excluded.statut, commercial_id = excluded.commercial_id, updated_at = now();
  return jsonb_build_object('statut', p_statut);
end;
$$;

create or replace function public.secoto_commercial_prospects()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  perform secoto_private.assert_espace('commercial');
  return coalesce((select jsonb_agg(jsonb_build_object(
      'id', p.id, 'societe', p.societe, 'contact', p.contact, 'telephone', p.telephone, 'email', p.email,
      'besoin', p.besoin, 'note', p.note, 'statut', p.statut, 'prochaine_relance', p.prochaine_relance,
      'a_relancer', p.prochaine_relance is not null and p.prochaine_relance <= current_date and p.statut in ('a_contacter', 'en_discussion'),
      'derniere_relance', (select max(r.fait_le) from public.equipe_relances r where r.cible = 'prospect' and r.cible_id = p.id),
      'updated_at', p.updated_at)
      order by (p.prochaine_relance is not null and p.prochaine_relance <= current_date and p.statut in ('a_contacter', 'en_discussion')) desc,
               p.prochaine_relance nulls last, p.updated_at desc)
    from public.commercial_prospects p), '[]'::jsonb);
end;
$$;

create or replace function public.secoto_commercial_prospect_enregistrer(p jsonb)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('commercial'); v_id uuid := nullif(p ->> 'id', '')::uuid;
        v_statut text := coalesce(nullif(p ->> 'statut', ''), 'a_contacter');
begin
  if nullif(trim(p ->> 'societe'), '') is null then raise exception 'Indiquez la société.'; end if;
  if v_statut not in ('a_contacter', 'en_discussion', 'client_actif', 'perdu') then raise exception 'Statut invalide.'; end if;
  if v_id is null then
    insert into public.commercial_prospects(societe, contact, telephone, email, besoin, note, statut, prochaine_relance, commercial_id)
    values (left(trim(p ->> 'societe'), 200), left(nullif(trim(p ->> 'contact'), ''), 200), left(nullif(trim(p ->> 'telephone'), ''), 40),
            left(nullif(trim(p ->> 'email'), ''), 200), left(nullif(trim(p ->> 'besoin'), ''), 1000), left(nullif(trim(p ->> 'note'), ''), 2000),
            v_statut, nullif(p ->> 'prochaine_relance', '')::date, v_uid)
    returning id into v_id;
  else
    update public.commercial_prospects set
      societe = left(trim(p ->> 'societe'), 200), contact = left(nullif(trim(p ->> 'contact'), ''), 200),
      telephone = left(nullif(trim(p ->> 'telephone'), ''), 40), email = left(nullif(trim(p ->> 'email'), ''), 200),
      besoin = left(nullif(trim(p ->> 'besoin'), ''), 1000), note = left(nullif(trim(p ->> 'note'), ''), 2000),
      statut = v_statut, prochaine_relance = nullif(p ->> 'prochaine_relance', '')::date, updated_at = now()
    where id = v_id;
    if not found then raise exception 'Prospect introuvable.'; end if;
  end if;
  return jsonb_build_object('id', v_id);
end;
$$;

-- Missions publiées sans transporteur après le délai. Jamais le prix payé par le client.
create or replace function public.secoto_commercial_sans_transporteur()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_delai interval := make_interval(hours => secoto_private.equipe_reglage('sans_transporteur_delai_h', 24)::int);
begin
  perform secoto_private.assert_espace('commercial');
  return coalesce((select jsonb_agg(x order by x ->> 'date') from (
    select jsonb_build_object('cible', 'commande', 'id', o.id, 'ref', o.public_ref,
      'trajet', coalesce(q.pickup ->> 'city', '?') || ' → ' || coalesce(q.delivery ->> 'city', '?'),
      'date', o.pickup_at, 'type', o.mode, 'vehicule', coalesce(nullif(q.vehicle ->> 'model', ''), q.vehicle ->> 'class'),
      'roulant', coalesce((q.vehicle ->> 'rolling')::boolean, true),
      'budget_transporteur_cents', o.partner_pay_cents, 'publiee_le', o.created_at,
      'propositions', (select count(*) from public.commercial_propositions cp where cp.cible = 'commande' and cp.cible_id = o.id)) x
      from public.transport_orders o left join public.transport_quotes q on q.id = o.quote_id
     where o.status = 'searching_partner' and o.created_at < now() - v_delai and not coalesce(o.is_test, false)
    union all
    select jsonb_build_object('cible', 'mission', 'id', m.id, 'ref', m.public_ref,
      'trajet', coalesce(m.from_city, '?') || ' → ' || coalesce(m.to_city, '?'),
      'date', m.mission_date, 'type', m.type::text, 'vehicule', m.vehicle,
      'roulant', coalesce(m.vehicle_rolling, true),
      'budget_transporteur_cents', round(coalesce(m.carrier_pay, m.carrier_cost, 0) * 100)::int, 'publiee_le', m.created_at,
      'propositions', (select count(*) from public.commercial_propositions cp where cp.cible = 'mission' and cp.cible_id = m.id))
      from public.missions m
     where m.status::text = 'published' and m.created_at < now() - v_delai and not coalesce(m.is_test, false)) t), '[]'::jsonb);
end;
$$;

create or replace function public.secoto_commercial_proposer_transporteur(p_cible text, p_id uuid, p_nom text, p_tel text, p_prix_cents integer, p_note text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('commercial'); v_ref text; v_id uuid;
begin
  if p_cible = 'commande' then
    select o.public_ref into v_ref from public.transport_orders o where o.id = p_id and o.status = 'searching_partner';
  elsif p_cible = 'mission' then
    select m.public_ref into v_ref from public.missions m where m.id = p_id and m.status::text = 'published';
  end if;
  if v_ref is null then raise exception 'Cette mission n''est plus à pourvoir.'; end if;
  if nullif(trim(p_nom), '') is null then raise exception 'Indiquez le nom du transporteur.'; end if;
  if coalesce(p_prix_cents, 0) <= 0 or p_prix_cents > 2000000 then raise exception 'Indiquez le prix du transporteur.'; end if;
  insert into public.commercial_propositions(cible, cible_id, commercial_id, transporteur_nom, transporteur_tel, prix_cents, note)
  values (p_cible, p_id, v_uid, left(trim(p_nom), 200), left(nullif(trim(p_tel), ''), 40), p_prix_cents, left(nullif(trim(p_note), ''), 1000))
  returning id into v_id;
  perform secoto_private.notify_admins_event('new_request', 'Transporteur proposé par le commercial',
    format('%s : %s propose %s €.', v_ref, left(trim(p_nom), 80), to_char(p_prix_cents / 100.0, 'FM999990.00')),
    'applications', 'commercial-proposition:' || v_id::text, null);
  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.secoto_commercial_mes_commissions()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
declare v_uid uuid := secoto_private.assert_espace('commercial');
begin
  return jsonb_build_object(
    'pct', secoto_private.equipe_reglage('commission_commercial_pct', 10),
    'lignes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', c.id, 'ref', o.public_ref,
        'trajet', coalesce(q.pickup ->> 'city', '?') || ' → ' || coalesce(q.delivery ->> 'city', '?'),
        'montant_cents', c.montant_cents, 'statut', c.statut, 'created_at', c.created_at,
        'validee_at', c.validee_at, 'payee_at', c.payee_at) order by c.created_at desc)
      from public.commercial_commissions c
      join public.transport_orders o on o.id = c.order_id
      left join public.transport_quotes q on q.id = o.quote_id
      where c.commercial_id = v_uid), '[]'::jsonb));
end;
$$;

-- ---------------------------------------------------------------------------
-- ADMIN : accès, réglages, commissions, propositions
-- ---------------------------------------------------------------------------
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
    'propositions', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'cible', p.cible, 'cible_id', p.cible_id,
        'ref', coalesce((select o.public_ref from public.transport_orders o where p.cible = 'commande' and o.id = p.cible_id),
                        (select m.public_ref from public.missions m where p.cible = 'mission' and m.id = p.cible_id)),
        'transporteur_nom', p.transporteur_nom, 'transporteur_tel', p.transporteur_tel, 'prix_cents', p.prix_cents,
        'note', p.note, 'statut', p.statut, 'created_at', p.created_at) order by p.created_at desc)
      from public.commercial_propositions p where p.created_at > now() - interval '60 days'), '[]'::jsonb));
end;
$$;

create or replace function public.secoto_admin_equipe_donner(p_email text, p_role text)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_a public.accounts%rowtype;
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if p_role not in ('recouvrement', 'commercial') then raise exception 'Rôle invalide.'; end if;
  select * into v_a from public.accounts a where lower(a.email) = lower(trim(p_email)) and a.deleted_at is null for update;
  if not found then raise exception 'Aucun compte avec cet e-mail : la personne doit d''abord créer un compte client.'; end if;
  if v_a.role::text not in ('client', 'recouvrement', 'commercial') then
    raise exception 'Ce compte est « % » : seul un compte client peut recevoir un accès équipe.', v_a.role;
  end if;
  if exists (select 1 from public.transport_orders o where o.account_id = v_a.id and o.status not in ('cancelled', 'delivered')) then
    raise exception 'Ce compte a une commande en cours : utilisez un autre compte.';
  end if;
  update public.accounts set role = p_role, updated_at = now() where id = v_a.id;
  perform secoto_private.audit('equipe_acces_donne', 'account', v_a.id::text, jsonb_build_object('role', p_role, 'avant', v_a.role));
  return jsonb_build_object('id', v_a.id, 'role', p_role);
end;
$$;

create or replace function public.secoto_admin_equipe_retirer(p_account_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  update public.accounts set role = 'client', updated_at = now()
   where id = p_account_id and role::text in ('recouvrement', 'commercial');
  if not found then raise exception 'Ce compte n''a pas d''accès équipe.'; end if;
  perform secoto_private.audit('equipe_acces_retire', 'account', p_account_id::text, '{}'::jsonb);
  return jsonb_build_object('result', 'ok');
end;
$$;

create or replace function public.secoto_admin_equipe_reglages(p_pct numeric, p_delai_h integer)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v jsonb;
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if p_pct is null or p_pct < 0 or p_pct > 100 then raise exception 'Le pourcentage doit être entre 0 et 100.'; end if;
  if p_delai_h is null or p_delai_h < 0 or p_delai_h > 720 then raise exception 'Délai invalide.'; end if;
  v := coalesce((select value from public.app_settings where key = 'equipe'), '{}'::jsonb)
       || jsonb_build_object('commission_commercial_pct', p_pct, 'sans_transporteur_delai_h', p_delai_h);
  insert into public.app_settings(key, value) values ('equipe', v)
  on conflict (key) do update set value = excluded.value;
  return v;
end;
$$;

create or replace function public.secoto_admin_commission_statut(p_id uuid, p_statut text)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if p_statut not in ('en_attente', 'validee', 'payee', 'annulee') then raise exception 'Statut invalide.'; end if;
  update public.commercial_commissions set statut = p_statut,
         validee_at = case when p_statut in ('validee', 'payee') then coalesce(validee_at, now()) else validee_at end,
         payee_at = case when p_statut = 'payee' then now() else payee_at end
   where id = p_id;
  if not found then raise exception 'Commission introuvable.'; end if;
  return jsonb_build_object('statut', p_statut);
end;
$$;

create or replace function public.secoto_admin_proposition_statut(p_id uuid, p_statut text)
returns jsonb language plpgsql security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if p_statut not in ('proposee', 'retenue', 'refusee') then raise exception 'Statut invalide.'; end if;
  update public.commercial_propositions set statut = p_statut where id = p_id;
  if not found then raise exception 'Proposition introuvable.'; end if;
  return jsonb_build_object('statut', p_statut);
end;
$$;

-- ---------------------------------------------------------------------------
-- SMS de suivi « contact du transporteur » (envoyé à la main par l'admin)
-- ---------------------------------------------------------------------------
create or replace function public.secoto_admin_sms_contacts()
returns jsonb language plpgsql stable security definer set search_path to '' as $$
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
      'mission_id', m.id,
      'client_tel', coalesce(nullif(m.client_phone, ''),
                             (select a.phone from public.transport_orders o join public.accounts a on a.id = o.account_id
                               where o.mission_id = m.id limit 1)),
      'transporteur', coalesce(nullif(t.company_name, ''), nullif(t.full_name, ''), m.assigned_transporter_name),
      'transporteur_tel', t.phone,
      'envoye_at', m.sms_contact_transporteur_at))
    from public.missions m
    left join public.accounts t on t.id = m.assigned_transporter_id
    where m.assigned_transporter_id is not null and m.status::text = 'assigned'), '[]'::jsonb);
end;
$$;

create or replace function public.secoto_admin_sms_contact_envoye(p_mission_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_at timestamptz;
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  update public.missions set sms_contact_transporteur_at = now() where id = p_mission_id
  returning sms_contact_transporteur_at into v_at;
  if not found then raise exception 'Mission introuvable.'; end if;
  perform secoto_private.audit('sms_contact_transporteur', 'mission', p_mission_id::text, '{}'::jsonb);
  return jsonb_build_object('envoye_at', v_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- Droits
-- ---------------------------------------------------------------------------
revoke all on function secoto_private.equipe_reglage(text, numeric) from public, anon, authenticated;
revoke all on function secoto_private.assert_espace(text) from public, anon, authenticated;
revoke all on function secoto_private.recouvrement_lignes() from public, anon, authenticated;

do $g$
declare f text;
begin
  foreach f in array array[
    'public.secoto_recouvrement_liste()',
    'public.secoto_equipe_relance(text, uuid, text, date, text)',
    'public.secoto_recouvrement_marquer_paye(text, uuid, text)',
    'public.secoto_commercial_devis_abandonnes()',
    'public.secoto_commercial_devis_statut(uuid, text)',
    'public.secoto_commercial_prospects()',
    'public.secoto_commercial_prospect_enregistrer(jsonb)',
    'public.secoto_commercial_sans_transporteur()',
    'public.secoto_commercial_proposer_transporteur(text, uuid, text, text, integer, text)',
    'public.secoto_commercial_mes_commissions()',
    'public.secoto_admin_equipe()',
    'public.secoto_admin_equipe_donner(text, text)',
    'public.secoto_admin_equipe_retirer(uuid)',
    'public.secoto_admin_equipe_reglages(numeric, integer)',
    'public.secoto_admin_commission_statut(uuid, text)',
    'public.secoto_admin_proposition_statut(uuid, text)',
    'public.secoto_admin_sms_contacts()',
    'public.secoto_admin_sms_contact_envoye(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $g$;
