-- 167 — Admin autonome (suite) : les quatre gestes qui manquaient encore.
--   1. Lien de réservation : depuis « Devis rapide », créer un vrai devis
--      (prix du barème ou prix fixé par SECOTO) et obtenir le lien à envoyer
--      au client. Aucun e-mail ni SMS n'est envoyé au client.
--   2. Retirer une course à un transporteur précis : sa proposition est
--      retirée et il n'est plus sollicité sur cette course (rediffusions
--      comprises). Réversible.
--   3. E-mail aux transporteurs inscrits mais pas encore validés, du bon type,
--      pour une course en recherche : aperçu d'abord, envoi ensuite.
--   4. Audit : CA, marge, commandes réalisées / abandonnées, sources (Google
--      Ads compris), modes, transporteurs, clients fidèles, motifs d'annulation.
-- Aucun débit, remboursement ou virement n'est ajouté ici.

-- ---------------------------------------------------------------------------
-- 1. Lien de réservation pour un client
-- ---------------------------------------------------------------------------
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

  v_trajet := coalesce(v_q.pickup ->> 'city', '') || ' → ' || coalesce(v_q.delivery ->> 'city', '');
  v_lien := 'https://app.secoto-transport.fr/?reprendre=' || v_token
    || '&prix=' || v_q.client_price_cents
    || '&trajet=' || replace(replace(v_trajet, ' ', '%20'), '→', '%E2%86%92');

  perform secoto_private.audit('lien_reservation_admin', 'transport_quote', v_id::text, jsonb_build_object(
    'prix_cents', v_q.client_price_cents, 'partenaire_cents', v_q.partner_pay_cents,
    'prix_fixe', p_prix_cents is not null, 'source', p_source));

  return jsonb_build_object(
    'quote_id', v_id, 'url', v_lien, 'statut', v_q.status,
    'prix_cents', v_q.client_price_cents, 'partenaire_cents', v_q.partner_pay_cents,
    'offres', case when v_q.status = 'priced' then v_q.offres else null end,
    'valable_jusqu_au', v_q.valid_until);
end;
$$;
revoke all on function public.secoto_admin_lien_reservation(jsonb, jsonb, integer, integer, text, text, text, text) from public, anon;
grant execute on function public.secoto_admin_lien_reservation(jsonb, jsonb, integer, integer, text, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 2. Retirer une course à un transporteur précis
-- ---------------------------------------------------------------------------
create table if not exists public.od_exclusions (
  order_id uuid not null references public.transport_orders(id) on delete cascade,
  partner_id uuid not null references public.accounts(id) on delete cascade,
  motif text,
  created_by uuid,
  created_at timestamptz not null default now(),
  primary key (order_id, partner_id)
);
alter table public.od_exclusions enable row level security;
revoke all on public.od_exclusions from public, anon, authenticated;

-- Un transporteur retiré n'est plus jamais sollicité sur cette course.
select secoto_private.mig074_patch('secoto_private.od_partner_eligible(uuid,uuid)'::regprocedure,
  'and not secoto_private.commission_en_retard(a.id)',
  'and not exists (select 1 from public.od_exclusions e where e.order_id = o.id and e.partner_id = a.id) and not secoto_private.commission_en_retard(a.id)');

create or replace function public.secoto_admin_od_offres(p_order_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform secoto_private.assert_admin();
  return jsonb_build_object(
    'offres', coalesce((select jsonb_agg(jsonb_build_object(
        'offer_id', x.id, 'partner_id', a.id, 'statut', x.status, 'tour', x.round,
        'transporteur', coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), a.email),
        'telephone', a.phone, 'partenaire_cents', x.partner_pay_cents, 'expire', x.expires_at)
        order by (x.status = 'sent') desc, x.created_at desc)
      from (select distinct on (y.partner_id) y.* from public.transport_offers y
             where y.order_id = p_order_id order by y.partner_id, y.created_at desc) x
      join public.accounts a on a.id = x.partner_id
      where not exists (select 1 from public.od_exclusions e where e.order_id = p_order_id and e.partner_id = x.partner_id)), '[]'::jsonb),
    'exclus', coalesce((select jsonb_agg(jsonb_build_object(
        'partner_id', a.id, 'motif', e.motif, 'le', e.created_at,
        'transporteur', coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), a.email)) order by e.created_at desc)
      from public.od_exclusions e join public.accounts a on a.id = e.partner_id
      where e.order_id = p_order_id), '[]'::jsonb));
end;
$$;
revoke all on function public.secoto_admin_od_offres(uuid) from public, anon;
grant execute on function public.secoto_admin_od_offres(uuid) to authenticated;

create or replace function public.secoto_admin_od_retirer_partenaire(p_order_id uuid, p_partner_id uuid, p_motif text, p_prevenir boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order public.transport_orders%rowtype;
  v_n integer;
begin
  perform secoto_private.assert_admin();
  if length(btrim(coalesce(p_motif, ''))) < 3 then raise exception 'Motif requis.'; end if;
  select * into v_order from public.transport_orders o where o.id = p_order_id for update;
  if not found then raise exception 'Commande introuvable.'; end if;
  if v_order.assigned_partner_id = p_partner_id or v_order.lock_partner_id = p_partner_id then
    raise exception 'Ce transporteur a déjà la course : passez par « Remplacer le partenaire » ou l''annulation.';
  end if;
  insert into public.od_exclusions(order_id, partner_id, motif, created_by)
  values (p_order_id, p_partner_id, left(btrim(p_motif), 500), auth.uid())
  on conflict (order_id, partner_id) do update set motif = excluded.motif, created_by = excluded.created_by, created_at = now();
  update public.transport_offers set status = 'withdrawn'
   where order_id = p_order_id and partner_id = p_partner_id and status = 'sent';
  get diagnostics v_n = row_count;
  if coalesce(p_prevenir, false) then
    perform secoto_private.notify_event(p_partner_id, 'cancellation', 'Mission plus disponible',
      'Cette mission n''est plus disponible pour vous. Aucune pénalité ne s''applique.', null, 'available',
      'od-retire:' || p_order_id::text || ':' || p_partner_id::text, p_order_id);
  end if;
  perform secoto_private.audit('od_partenaire_retire', 'transport_order', p_order_id::text,
    jsonb_build_object('partner_id', p_partner_id, 'motif', p_motif, 'offres_retirees', v_n, 'prevenu', coalesce(p_prevenir, false)));
  return jsonb_build_object('offres_retirees', v_n);
end;
$$;
revoke all on function public.secoto_admin_od_retirer_partenaire(uuid, uuid, text, boolean) from public, anon;
grant execute on function public.secoto_admin_od_retirer_partenaire(uuid, uuid, text, boolean) to authenticated;

create or replace function public.secoto_admin_od_retablir_partenaire(p_order_id uuid, p_partner_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  perform secoto_private.assert_admin();
  delete from public.od_exclusions where order_id = p_order_id and partner_id = p_partner_id;
  perform secoto_private.audit('od_partenaire_retabli', 'transport_order', p_order_id::text, jsonb_build_object('partner_id', p_partner_id));
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.secoto_admin_od_retablir_partenaire(uuid, uuid) from public, anon;
grant execute on function public.secoto_admin_od_retablir_partenaire(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 3. E-mail aux transporteurs pas encore validés (bon type de véhicule)
-- ---------------------------------------------------------------------------
-- Inscrits du bon type, pas encore validés, sans proposition ni retrait sur la course.
create or replace function secoto_private.od_non_valides(p_order_id uuid)
returns table (account_id uuid, email text, nom text, ville text, type text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.email, coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), ''), a.city, a.transporter_type::text
    from public.transport_orders o
    join public.accounts a on a.role::text = 'transporter' and a.deleted_at is null
     and a.status::text = 'pending' and not coalesce(a.is_verified, false)
     and coalesce(a.email, '') like '%@%'
     and ((o.mode = 'convoyage' and a.transporter_type::text = 'convoyeur')
       or (o.mode = 'plateau' and a.transporter_type::text in ('vl', 'pl')))
   where o.id = p_order_id
     and not exists (select 1 from public.transport_offers x where x.order_id = o.id and x.partner_id = a.id)
     and not exists (select 1 from public.od_exclusions e where e.order_id = o.id and e.partner_id = a.id);
$$;
revoke all on function secoto_private.od_non_valides(uuid) from public, anon, authenticated;

create or replace function public.secoto_admin_od_email_non_valides(p_order_id uuid, p_envoyer boolean default false, p_message text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_order public.transport_orders%rowtype;
  v_quote public.transport_quotes%rowtype;
  v_mot text := nullif(left(btrim(coalesce(p_message, '')), 500), '');
  v_liste jsonb;
  v_n integer := 0;
  r record;
begin
  perform secoto_private.assert_admin();
  select * into v_order from public.transport_orders o where o.id = p_order_id;
  if not found then raise exception 'Commande introuvable.'; end if;
  if v_order.status not in ('searching_partner', 'no_partner') then
    raise exception 'La course n''est pas en recherche de transporteur.';
  end if;
  select * into v_quote from public.transport_quotes q where q.id = v_order.quote_id;

  select coalesce(jsonb_agg(jsonb_build_object('nom', nom, 'ville', ville, 'type', type,
           'deja_ecrit', exists (select 1 from public.email_outbox m where m.event_key = 'od-non-valide:' || p_order_id::text || ':' || account_id::text))
           order by ville nulls last), '[]'::jsonb)
    into v_liste from secoto_private.od_non_valides(p_order_id);

  if not coalesce(p_envoyer, false) then
    return jsonb_build_object('destinataires', v_liste, 'emails', 0);
  end if;

  for r in select * from secoto_private.od_non_valides(p_order_id) loop
    insert into public.email_outbox(account_id, to_email, subject, body_text, event_key)
    values (r.account_id, r.email,
      format('Mission %s → %s : finalisez votre inscription SECOTO', v_quote.pickup ->> 'city', v_quote.delivery ->> 'city'),
      format(E'Bonjour%s,\n\nUne mission %s est disponible sur SECOTO : %s → %s (%s), prise en charge le %s.\n'
        || E'Rémunération : %s.\n%s\n'
        || E'Votre compte n''est pas encore validé : pour recevoir cette mission et les suivantes, '
        || E'ajoutez vos documents dans l''application (rubrique Documents) : https://app.secoto-transport.fr/?ecran=documents\n'
        || E'Une question ? Appelez-nous au 07 83 27 82 31.\n\nL''Équipe SECOTO',
        case when r.nom <> '' then ' ' || r.nom else '' end,
        case when v_order.mode = 'plateau' then 'plateau' else 'convoyage' end,
        v_quote.pickup ->> 'city', v_quote.delivery ->> 'city', coalesce(v_quote.vehicle ->> 'model', 'véhicule'),
        to_char(v_order.pickup_at at time zone 'Europe/Paris', 'DD/MM'),
        secoto_private.reglement_eur(v_order.partner_pay_cents),
        coalesce(E'\n' || v_mot || E'\n', '')),
      'od-non-valide:' || p_order_id::text || ':' || r.account_id::text)
    on conflict (event_key) do nothing;
    if found then v_n := v_n + 1; end if;
  end loop;
  perform secoto_private.audit('od_email_non_valides', 'transport_order', p_order_id::text, jsonb_build_object('emails', v_n));
  return jsonb_build_object('destinataires', v_liste, 'emails', v_n);
end;
$$;
revoke all on function public.secoto_admin_od_email_non_valides(uuid, boolean, text) from public, anon;
grant execute on function public.secoto_admin_od_email_non_valides(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. Audit global sur une période
-- ---------------------------------------------------------------------------
create or replace function public.secoto_admin_audit(p_debut date, p_fin date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_de timestamptz := (coalesce(p_debut, current_date - 30))::timestamp at time zone 'Europe/Paris';
  v_a  timestamptz := (coalesce(p_fin, current_date) + 1)::timestamp at time zone 'Europe/Paris';
begin
  perform secoto_private.assert_admin();
  if v_a <= v_de then raise exception 'Période invalide.'; end if;
  return (
  with q as (
    select q.*, coalesce(case when q.gclid is not null then 'google' end, nullif(q.utm_source, ''),
             (select 'déclaré : ' || a.connu_par from public.accounts a where a.id = q.account_id and a.connu_par is not null), 'inconnu') src
      from public.transport_quotes q
     where q.created_at >= v_de and q.created_at < v_a and q.supprime_le is null
       and not exists (select 1 from public.accounts a where a.id = q.account_id and (coalesce(a.is_internal, false) or a.role::text = 'admin'))
  ), o as (
    select o.*, coalesce(case when o.gclid is not null then 'google' end, nullif(o.utm_source, ''),
             (select 'déclaré : ' || a.connu_par from public.accounts a where a.id = o.account_id and a.connu_par is not null), 'inconnu') src
      from public.transport_orders o
     where o.created_at >= v_de and o.created_at < v_a and not coalesce(o.is_test, false)
  ), l as (  -- réalisé : courses livrées dont la prise en charge tombe dans la période
    select o.* from public.transport_orders o
     where o.status in ('delivered', 'completed') and not coalesce(o.is_test, false)
       and o.pickup_at >= v_de and o.pickup_at < v_a
  )
  select jsonb_build_object(
    'debut', v_de, 'fin', v_a,
    'devis', (select count(*) from q),
    'devis_chiffres', (select count(*) from q where q.client_price_cents > 0),
    'commandes', (select count(*) from o),
    'commandes_livrees', (select count(*) from o where o.status in ('delivered', 'completed')),
    'commandes_en_cours', (select count(*) from o where o.status not in ('delivered', 'completed', 'cancelled')),
    'commandes_annulees', (select count(*) from o where o.status = 'cancelled'),
    'realise', (select jsonb_build_object('courses', count(*),
        'ca_cents', coalesce(sum(l.client_price_cents), 0),
        'transporteurs_cents', coalesce(sum(l.partner_pay_cents), 0),
        'marge_cents', coalesce(sum(l.client_price_cents - l.partner_pay_cents), 0)) from l),
    'frais_valides_cents', (select coalesce(round(sum(f.montant) * 100), 0) from public.frais f
        where f.statut::text = 'valide' and f.date >= (v_de at time zone 'Europe/Paris')::date and f.date < (v_a at time zone 'Europe/Paris')::date),
    'sources', coalesce((select jsonb_agg(s order by (s ->> 'marge_cents')::bigint desc, (s ->> 'devis')::int desc) from (
        select jsonb_build_object('source', x.src,
          'devis', (select count(*) from q where q.src = x.src),
          'commandes', (select count(*) from o where o.src = x.src and o.status <> 'cancelled'),
          'livrees', (select count(*) from o where o.src = x.src and o.status in ('delivered', 'completed')),
          'ca_cents', (select coalesce(sum(o.client_price_cents), 0) from o where o.src = x.src and o.status in ('delivered', 'completed')),
          'marge_cents', (select coalesce(sum(o.client_price_cents - o.partner_pay_cents), 0) from o where o.src = x.src and o.status in ('delivered', 'completed'))) s
          from (select src from q union select src from o) x) y), '[]'::jsonb),
    'modes', coalesce((select jsonb_agg(jsonb_build_object('mode', m.mode, 'commandes', m.n, 'livrees', m.liv, 'marge_cents', m.marge) order by m.n desc) from (
        select o.mode, count(*) filter (where o.status <> 'cancelled') n,
               count(*) filter (where o.status in ('delivered', 'completed')) liv,
               coalesce(sum(o.client_price_cents - o.partner_pay_cents) filter (where o.status in ('delivered', 'completed')), 0) marge
          from o group by o.mode) m), '[]'::jsonb),
    'offres', coalesce((select jsonb_agg(jsonb_build_object('offre', m.offre, 'commandes', m.n) order by m.n desc) from (
        select coalesce(o.offre, 'unique') offre, count(*) n from o where o.status <> 'cancelled' group by 1) m), '[]'::jsonb),
    'transporteurs', coalesce((select jsonb_agg(t order by (t ->> 'courses')::int desc) from (
        select jsonb_build_object('transporteur', coalesce(nullif(a.company_name, ''), nullif(a.full_name, ''), '—'),
                 'courses', count(*), 'verse_cents', sum(l.partner_pay_cents)) t
          from l join public.accounts a on a.id = l.assigned_partner_id
         group by a.id, a.company_name, a.full_name order by count(*) desc limit 10) z), '[]'::jsonb),
    'clients_fideles', (select count(*) from (
        select o2.account_id from public.transport_orders o2
         where o2.status in ('delivered', 'completed') and not coalesce(o2.is_test, false) and o2.account_id is not null
         group by o2.account_id having count(*) >= 2
           and bool_or(o2.pickup_at >= v_de and o2.pickup_at < v_a)) c),
    'annulations', coalesce((select jsonb_agg(jsonb_build_object('motif', m.motif, 'n', m.n) order by m.n desc) from (
        select coalesce(nullif(left(btrim(o.cancel_reason), 80), ''), 'Sans motif') motif, count(*) n
          from o where o.status = 'cancelled' group by 1 order by 2 desc limit 8) m), '[]'::jsonb)
  ));
end;
$$;
revoke all on function public.secoto_admin_audit(date, date) from public, anon;
grant execute on function public.secoto_admin_audit(date, date) to authenticated;
