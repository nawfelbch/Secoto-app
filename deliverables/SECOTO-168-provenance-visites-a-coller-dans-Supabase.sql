-- 168 — Provenance des visites plus fine dans l'entonnoir.
-- Le site vitrine transmet désormais l'origine réelle du visiteur (Bing,
-- ChatGPT, Facebook…). Le comptage anonyme des étapes accepte donc ces
-- groupes au lieu de tout ranger dans « autre » :
--   ads, naturel, ia, moteurs, social, site, autre, direct.
-- Les visites déjà comptées gardent leur groupe (ads / naturel / direct / autre).
-- Rejouable (mig074_patch ne fait rien si c'est déjà appliqué).
select secoto_private.mig074_patch('public.secoto_etape_formulaire(uuid,text,text,boolean,boolean)'::regprocedure,
  'p_source in (''ads'', ''naturel'', ''direct'', ''autre'')',
  'p_source in (''ads'', ''naturel'', ''direct'', ''autre'', ''ia'', ''moteurs'', ''social'', ''site'')');
