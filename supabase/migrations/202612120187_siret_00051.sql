-- ============================================================================
-- SECOTO — MIGRATION 187 : NOUVEAU SIRET 951 857 531 00051
-- ----------------------------------------------------------------------------
-- Nouvel établissement siège (Kbis) : SIRET 951 857 531 00051 (SIREN
-- 951 857 531 inchangé, RCS Nanterre, APE 8299Z, 39 avenue Léon Gambetta,
-- 92120 Montrouge). L'ancien SIRET 951 857 531 00028 est remplacé :
--   1. Factures émises automatiquement (paiement direct) : FUTURES uniquement
--      (une facture déjà émise ne se modifie pas).
--   2. Maquettes devis / bon de mission / facture enregistrées en base.
-- Rejouable, sans effet si déjà appliquée.
-- ============================================================================

do $m$
begin
  if position($a$SIRET 951 857 531 00028 - RCS Nanterre - intermediaire de mise en relation' /* 123a */$a$
              in pg_get_functiondef('secoto_private.od_issue_direct_invoices(uuid)'::regprocedure)) > 0 then
    perform secoto_private.mig074_patch(
      'secoto_private.od_issue_direct_invoices(uuid)'::regprocedure,
      $a$SIRET 951 857 531 00028 - RCS Nanterre - intermediaire de mise en relation' /* 123a */$a$,
      $a$SIRET 951 857 531 00051 - RCS Nanterre - intermediaire de mise en relation' /* 187a */$a$);
  end if;
  if position($b$SIRET 951 857 531 00028 - RCS Nanterre' /* 123b */$b$
              in pg_get_functiondef('secoto_private.od_issue_direct_invoices(uuid)'::regprocedure)) > 0 then
    perform secoto_private.mig074_patch(
      'secoto_private.od_issue_direct_invoices(uuid)'::regprocedure,
      $b$SIRET 951 857 531 00028 - RCS Nanterre' /* 123b */$b$,
      $b$SIRET 951 857 531 00051 - RCS Nanterre' /* 187b */$b$);
  end if;
end
$m$;

update public.doc_templates
   set html = replace(html, '951 857 531 00028', '951 857 531 00051')
 where html like '%951 857 531 00028%';

notify pgrst, 'reload schema';
