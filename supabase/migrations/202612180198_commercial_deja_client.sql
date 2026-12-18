-- ============================================================================
-- SECOTO 198 — Pas de commission commerciale sur un client déjà client de SECOTO
-- (contrat d'apporteur, article 4.1 ; décision de Nawfal, 18/12/2026).
--
-- « Déjà client » = le compte a une commande non annulée passée AVANT que le
-- commercial le présente.
--   - Rattachement automatique (devis converti) : refusé si le client avait une
--     commande non annulée créée avant ce devis.
--   - Rattachement par l'admin : refusé si le client a une commande non annulée
--     de plus de 30 jours. Les commandes des 30 derniers jours sont celles que le
--     commercial vient d'amener : la période de 6 mois démarre à la première
--     d'entre elles, pour qu'elle compte.
-- La commission 192 du devis converti n'est pas touchée (règle inchangée).
-- Rejouable. Retour arrière : réappliquer les deux fonctions de la 197.
-- ============================================================================

create or replace function secoto_private.commercial_deja_client(p_client uuid, p_avant timestamptz, p_sauf_order uuid default null)
returns boolean language sql stable security definer set search_path to '' as $$
  select exists (select 1 from public.transport_orders o
                  where o.account_id = p_client and o.status <> 'cancelled'
                    and o.created_at < p_avant
                    and (p_sauf_order is null or o.id <> p_sauf_order));
$$;
revoke all on function secoto_private.commercial_deja_client(uuid, timestamptz, uuid) from public, anon, authenticated;

create or replace function secoto_private.trg_commercial_rattacher_client()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_client uuid; v_mois int := secoto_private.equipe_reglage('commercial_client_mois', 6)::int; v_devis_le timestamptz;
begin
  if new.origine <> 'devis' then return new; end if;
  select o.account_id into v_client from public.transport_orders o where o.id = new.order_id;
  select q.created_at into v_devis_le from public.transport_quotes q where q.id = new.quote_id;
  if v_client is not null and secoto_private.commercial_client_rattachable(v_client)
     -- 198 : client qui avait déjà commandé avant ce devis → pas de rattachement.
     and not secoto_private.commercial_deja_client(v_client, coalesce(v_devis_le, now()), new.order_id) then
    insert into public.commercial_clients(client_account_id, commercial_id, debut, fin, source)
    values (v_client, new.commercial_id, now(), now() + make_interval(months => v_mois), 'devis')
    on conflict (client_account_id) do nothing;  -- déjà rattaché : on ne vole pas le client
  end if;
  return new;
end;
$$;

create or replace function public.secoto_admin_commercial_client_rattacher(p_email text, p_commercial_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $$
declare v_client uuid; v_mois int := secoto_private.equipe_reglage('commercial_client_mois', 6)::int; v_actuel uuid; v_debut timestamptz;
begin
  if not secoto_private.is_admin(auth.uid()) then raise exception 'Réservé à l''administrateur SECOTO.'; end if;
  if not exists (select 1 from public.accounts where id = p_commercial_id and role::text = 'commercial' and deleted_at is null) then
    raise exception 'Commercial introuvable.';
  end if;
  select id into v_client from public.accounts where lower(email) = lower(trim(p_email)) and deleted_at is null;
  if v_client is null then raise exception 'Aucun compte client avec cet e-mail.'; end if;
  if not secoto_private.commercial_client_rattachable(v_client) then
    raise exception 'Ce compte n''est pas un client professionnel : seul un client pro peut être rattaché.';
  end if;
  -- 198 : déjà client de SECOTO avant d'être présenté par le commercial.
  if secoto_private.commercial_deja_client(v_client, now() - interval '30 days') then
    raise exception 'Ce client commandait déjà chez SECOTO avant d''être présenté : pas de rattachement possible.';
  end if;
  select commercial_id into v_actuel from public.commercial_clients where client_account_id = v_client and fin > now();
  if v_actuel is not null and v_actuel <> p_commercial_id then
    raise exception 'Ce client est déjà rattaché à un autre commercial. Détachez-le d''abord.';
  end if;
  -- La période démarre à sa première commande récente (amenée par le commercial), sinon maintenant.
  select least(now(), coalesce(min(o.created_at), now())) into v_debut
    from public.transport_orders o where o.account_id = v_client and o.status <> 'cancelled';
  insert into public.commercial_clients(client_account_id, commercial_id, debut, fin, source)
  values (v_client, p_commercial_id, v_debut, v_debut + make_interval(months => v_mois), 'admin')
  on conflict (client_account_id) do update
    set commercial_id = excluded.commercial_id, debut = excluded.debut, fin = excluded.fin, source = 'admin'
    where public.commercial_clients.fin <= now() or public.commercial_clients.commercial_id = excluded.commercial_id;
  return jsonb_build_object('client_id', v_client, 'debut', v_debut);
end;
$$;

-- Vérification après application (lecture seule) :
-- select proname from pg_proc where proname = 'commercial_deja_client';
