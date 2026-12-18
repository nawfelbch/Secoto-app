-- ============================================================================
-- SECOTO 195 — Documents : le VRAI transporteur sur le bon de mission
-- ----------------------------------------------------------------------------
-- 1. Carnet de l'apporteur : adresse, assurance RC (compagnie + n° de police),
--    Kbis et attestation d'assurance déposés pour chaque transporteur.
-- 2. Sur une mission qui lui est attribuée, l'apporteur indique quel
--    transporteur de son carnet fait la course (missions.executant_carnet_id).
-- 3. Le bon de mission (fait par la base et par l'app) prend ce transporteur :
--    nom, téléphone, adresse, SIRET, assurance. Sans carnet : le compte
--    transporteur attribué, avec enfin son SIREN (avant : SIRET toujours vide).
-- Rejouable sans erreur. Aucun prix, aucun paiement modifié.
-- ============================================================================

alter table public.broker_carriers
  add column if not exists adresse text,
  add column if not exists assurance_compagnie text,
  add column if not exists assurance_police text,
  add column if not exists kbis_document_id uuid references public.documents(id) on delete set null,
  add column if not exists assurance_document_id uuid references public.documents(id) on delete set null;

alter table public.missions
  add column if not exists executant_carnet_id uuid references public.broker_carriers(id) on delete set null;

-- ---------------------------------------------------------------------------
-- Le transporteur à imprimer sur les documents d'une mission.
-- ---------------------------------------------------------------------------
create or replace function secoto_private.transporteur_pour_documents(p_mission_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare
  m public.missions%rowtype;
  o public.transport_orders%rowtype;
  c public.broker_carriers%rowtype;
  a public.accounts%rowtype;
  v_acc uuid;
  v_siret text;
  v_assur text;
begin
  select * into m from public.missions where id = p_mission_id;
  if m.id is null then return null; end if;
  select * into o from public.transport_orders where mission_id = m.id order by created_at desc limit 1;

  if m.executant_carnet_id is not null then
    select * into c from public.broker_carriers where id = m.executant_carnet_id;
  elsif o.broker_id is not null and o.broker_carrier_id is not null then
    select * into c from public.broker_carriers
     where broker_id = o.broker_id and carrier_account_id = o.broker_carrier_id
     order by created_at desc limit 1;
  end if;

  v_acc := case when c.id is not null then c.carrier_account_id else m.assigned_transporter_id end;
  if v_acc is not null then
    select * into a from public.accounts where id = v_acc;
  end if;

  v_siret := coalesce(
    nullif(btrim(c.siret), ''),
    nullif(btrim(a.billing_siren), ''),
    (select b.siren from public.partner_bank_accounts b
      where b.account_id = v_acc and nullif(btrim(b.siren), '') is not null
      order by b.verified_at desc nulls last, b.updated_at desc limit 1));

  v_assur := nullif(concat_ws(' · ',
    nullif(btrim(c.assurance_compagnie), ''),
    case when nullif(btrim(c.assurance_police), '') is not null then 'police n° ' || btrim(c.assurance_police) end), '');
  if c.assurance_document_id is not null then
    v_assur := coalesce(v_assur || ' — ', '') || 'attestation fournie';
  end if;

  return jsonb_build_object(
    'source', case when c.id is not null then 'carnet' else 'compte' end,
    'carnet_id', c.id,
    'nom', coalesce(nullif(btrim(c.full_name), ''), nullif(btrim(a.company_name), ''), nullif(btrim(a.full_name), ''), m.assigned_transporter_name, ''),
    'tel', coalesce(nullif(btrim(c.phone), ''), a.phone, ''),
    'adresse', coalesce(nullif(btrim(c.adresse), ''), nullif(btrim(a.billing_address), ''), a.city, ''),
    'siret', coalesce(v_siret, ''),
    'assurance', coalesce(v_assur, ''),
    'kbis_fourni', c.kbis_document_id is not null);
end;
$f$;
revoke all on function secoto_private.transporteur_pour_documents(uuid) from public, anon, authenticated;

-- Lecture pour l'app : admin, transporteur attribué, ou apporteur de la commande.
create or replace function public.secoto_transporteur_documents(p_mission_id uuid)
returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception using errcode = '42501', message = 'Connexion requise.'; end if;
  if not (
    secoto_private.current_is_admin()
    or exists (select 1 from public.missions m where m.id = p_mission_id and m.assigned_transporter_id = v_uid)
    or exists (select 1 from public.transport_orders o where o.mission_id = p_mission_id and o.broker_id = v_uid)
  ) then
    raise exception using errcode = '42501', message = 'Mission non accessible.';
  end if;
  return secoto_private.transporteur_pour_documents(p_mission_id);
end;
$f$;
revoke all on function public.secoto_transporteur_documents(uuid) from public, anon;
grant execute on function public.secoto_transporteur_documents(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Carnet : lecture et modification avec les nouveaux champs.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_apporteur_carnet()
returns jsonb language plpgsql stable security definer set search_path to '' as $f$
declare v_id uuid := secoto_private.assert_broker();
begin
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'full_name', c.full_name, 'phone', c.phone, 'email', c.email, 'siret', c.siret,
      'transport_type', c.transport_type, 'source', c.source, 'invited_at', c.invited_at,
      'invite_count', c.invite_count, 'joined_at', c.joined_at, 'deja_inscrit', c.deja_inscrit,
      'adresse', c.adresse, 'assurance_compagnie', c.assurance_compagnie, 'assurance_police', c.assurance_police,
      'kbis_fourni', c.kbis_document_id is not null, 'assurance_fournie', c.assurance_document_id is not null,
      'rattache_jusqu_au', (select max(l.expires_at) from public.broker_carrier_links l
                             where l.broker_carrier_id = c.id and l.revoked_at is null and l.expires_at > now()),
      'created_at', c.created_at) order by c.created_at desc)
    from public.broker_carriers c where c.broker_id = v_id), '[]'::jsonb);
end;
$f$;

create or replace function public.secoto_apporteur_modifier(p_id uuid, p_patch jsonb)
returns void language plpgsql security definer set search_path to '' as $f$
declare v_id uuid := secoto_private.assert_broker(); v_c public.broker_carriers%rowtype;
begin
  select * into v_c from public.broker_carriers c where c.id = p_id and c.broker_id = v_id for update;
  if not found then raise exception 'Transporteur introuvable dans votre carnet.'; end if;
  if p_patch ? 'siret' and nullif(p_patch ->> 'siret', '') is not null and secoto_private.siret_propre(p_patch ->> 'siret') is null then
    raise exception 'Le SIRET comporte 14 chiffres.';
  end if;
  update public.broker_carriers set
    full_name = case when length(btrim(coalesce(p_patch ->> 'full_name', ''))) >= 2 then left(btrim(p_patch ->> 'full_name'), 160) else full_name end,
    transport_type = case when p_patch ->> 'transport_type' in ('plateau_vl', 'porte_voitures_pl', 'camionnette_moto', 'convoyeur')
                          then p_patch ->> 'transport_type' else transport_type end,
    -- 185 : le SIRET d'un transporteur déjà inscrit vient de lui, jamais du carnet.
    siret = case when p_patch ? 'siret' and carrier_account_id is null then secoto_private.siret_propre(p_patch ->> 'siret') else siret end,
    adresse = case when p_patch ? 'adresse' then nullif(left(btrim(p_patch ->> 'adresse'), 200), '') else adresse end,
    assurance_compagnie = case when p_patch ? 'assurance_compagnie' then nullif(left(btrim(p_patch ->> 'assurance_compagnie'), 120), '') else assurance_compagnie end,
    assurance_police = case when p_patch ? 'assurance_police' then nullif(left(btrim(p_patch ->> 'assurance_police'), 60), '') else assurance_police end,
    updated_at = now()
  where id = p_id;
end;
$f$;

-- ---------------------------------------------------------------------------
-- Kbis / attestation d'assurance d'un transporteur du carnet. Même dossier
-- privé et mêmes contrôles que les pièces de l'apporteur.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_apporteur_carnet_document(
  p_id uuid, p_kind text, p_file_name text, p_file_path text,
  p_mime_type text, p_size_bytes bigint, p_idempotency_key uuid)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare
  v_id uuid := secoto_private.assert_broker();
  v_existing jsonb;
  v_doc public.documents%rowtype;
begin
  if p_kind not in ('kbis', 'assurance') then raise exception 'Type de pièce invalide.'; end if;
  if not exists (select 1 from public.broker_carriers c where c.id = p_id and c.broker_id = v_id) then
    raise exception 'Transporteur introuvable dans votre carnet.';
  end if;
  v_existing := secoto_private.lock_operation('carnet_document', p_idempotency_key);
  if v_existing is not null then return v_existing; end if;
  if p_mime_type not in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') then
    raise exception 'Type MIME interdit.';
  end if;
  if p_size_bytes is null or p_size_bytes < 1 or p_size_bytes > 12582912 then
    raise exception 'Taille de document interdite.';
  end if;
  if p_file_path is null or p_file_path like '/%' or p_file_path like '%..%'
     or split_part(p_file_path, '/', 1) <> v_id::text
     or split_part(p_file_path, '/', 2) <> 'account'
     or split_part(p_file_path, '/', 3) <> p_idempotency_key::text
     or length(p_file_path) > 1024 then
    raise exception 'Chemin de document invalide.';
  end if;
  if not exists (
    select 1 from storage.objects o
    where o.bucket_id = 'documents' and o.name = p_file_path
      and coalesce((o.metadata ->> 'size')::bigint, p_size_bytes) = p_size_bytes
      and lower(coalesce(o.metadata ->> 'mimetype', p_mime_type)) = lower(p_mime_type)
  ) then
    raise exception 'Objet Storage non confirme.';
  end if;

  insert into public.documents(account_id, mission_id, recipient_id, type, file_name, file_path,
    file_url, status, doc_type, mime_type, size_bytes, idempotency_key)
  values (v_id, null, null, 'carnet_' || p_kind, left(coalesce(p_file_name, 'document'), 240), p_file_path,
    null, 'uploaded', null, p_mime_type, p_size_bytes, p_idempotency_key)
  returning * into v_doc;

  if p_kind = 'kbis' then
    update public.broker_carriers set kbis_document_id = v_doc.id, updated_at = now() where id = p_id;
  else
    update public.broker_carriers set assurance_document_id = v_doc.id, updated_at = now() where id = p_id;
  end if;

  return secoto_private.finish_operation('carnet_document', p_idempotency_key,
    jsonb_build_object('id', v_doc.id, 'carnet_id', p_id, 'kind', p_kind));
end;
$f$;
revoke all on function public.secoto_apporteur_carnet_document(uuid, text, text, text, text, bigint, uuid) from public, anon;
grant execute on function public.secoto_apporteur_carnet_document(uuid, text, text, text, text, bigint, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- L'apporteur indique quel transporteur de son carnet fait la course.
-- Possible sur une mission qui lui est attribuée, ou sur une commande qu'il a
-- apportée. p_carnet_id null = retirer.
-- ---------------------------------------------------------------------------
create or replace function public.secoto_apporteur_executant(p_mission_id uuid, p_carnet_id uuid)
returns jsonb language plpgsql security definer set search_path to '' as $f$
declare v_id uuid := secoto_private.assert_broker();
begin
  if not exists (select 1 from public.missions m where m.id = p_mission_id and m.assigned_transporter_id = v_id)
     and not exists (select 1 from public.transport_orders o where o.mission_id = p_mission_id and o.broker_id = v_id) then
    raise exception using errcode = '42501', message = 'Mission non accessible.';
  end if;
  if p_carnet_id is not null
     and not exists (select 1 from public.broker_carriers c where c.id = p_carnet_id and c.broker_id = v_id) then
    raise exception 'Transporteur introuvable dans votre carnet.';
  end if;
  update public.missions set executant_carnet_id = p_carnet_id where id = p_mission_id;
  return secoto_private.transporteur_pour_documents(p_mission_id);
end;
$f$;
revoke all on function public.secoto_apporteur_executant(uuid, uuid) from public, anon;
grant execute on function public.secoto_apporteur_executant(uuid, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Patchs : bon de mission de la base, et « Mes documents » de l'apporteur
-- (les pièces du carnet n'y apparaissent pas : ce ne sont pas les siennes).
-- ---------------------------------------------------------------------------
create or replace function secoto_private.mig195_patch(p_fn regprocedure, p_old text, p_new text)
returns void language plpgsql set search_path to '' as $f$
declare v_d text := pg_get_functiondef(p_fn);
begin
  if position(p_new in v_d) > 0 then return; end if;
  if position(p_old in v_d) = 0 then
    raise exception '195 : passage introuvable dans %', p_fn;
  end if;
  execute replace(v_d, p_old, p_new);
end;
$f$;
revoke all on function secoto_private.mig195_patch(regprocedure, text, text) from public, anon, authenticated;

do $p$
declare f regprocedure := 'public.secoto_render_document(uuid,text,text,text)'::regprocedure;
begin
  perform secoto_private.mig195_patch(f,
    $o$public.secoto_esc(coalesce(v_tr.full_name, m.assigned_transporter_name, 'Transporteur'))$o$,
    $n$public.secoto_esc(coalesce(nullif(secoto_private.transporteur_pour_documents(m.id) ->> 'nom', ''), v_tr.full_name, m.assigned_transporter_name, 'Transporteur'))$n$);
  perform secoto_private.mig195_patch(f,
    $o$'{{TRANSPORTEUR_ADRESSE}}', public.secoto_esc(coalesce(v_tr.city, ''))$o$,
    $n$'{{TRANSPORTEUR_ADRESSE}}', public.secoto_esc(coalesce(nullif(secoto_private.transporteur_pour_documents(m.id) ->> 'adresse', ''), v_tr.city, ''))$n$);
  perform secoto_private.mig195_patch(f,
    $o$'{{TRANSPORTEUR_SIRET}}',   ''$o$,
    $n$'{{TRANSPORTEUR_SIRET}}',   public.secoto_esc(coalesce(secoto_private.transporteur_pour_documents(m.id) ->> 'siret', '')));
    v_html := replace(v_html, '{{TRANSPORTEUR_ASSURANCE}}', public.secoto_esc(coalesce(secoto_private.transporteur_pour_documents(m.id) ->> 'assurance', ''))$n$);
  perform secoto_private.mig195_patch(f,
    $o$'{{TRANSPORTEUR_TEL}}',     public.secoto_esc(coalesce(v_tr.phone, ''))$o$,
    $n$'{{TRANSPORTEUR_TEL}}',     public.secoto_esc(coalesce(nullif(secoto_private.transporteur_pour_documents(m.id) ->> 'tel', ''), v_tr.phone, ''))$n$);

  perform secoto_private.mig195_patch('public.secoto_apporteur_profil()'::regprocedure,
    $o$from public.documents d where d.account_id = v_id and d.doc_type is null)$o$,
    $n$from public.documents d where d.account_id = v_id and d.doc_type is null and d.type not like 'carnet\_%')$n$);
end;
$p$;

notify pgrst, 'reload schema';
