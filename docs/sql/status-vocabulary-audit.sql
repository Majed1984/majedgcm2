-- Read-only. Run on production/staging before adding CHECK constraints on status columns.
SELECT 'Project' t, status, COUNT(*) FROM "Project" GROUP BY 2
UNION ALL SELECT 'InvoiceRequest', status, COUNT(*) FROM "InvoiceRequest" GROUP BY 2
UNION ALL SELECT 'Milestone', status, COUNT(*) FROM "Milestone" GROUP BY 2
UNION ALL SELECT 'ProjectAmendment', status, COUNT(*) FROM "ProjectAmendment" GROUP BY 2
UNION ALL SELECT 'Subcontract', status, COUNT(*) FROM "Subcontract" GROUP BY 2
UNION ALL SELECT 'SubcontractIpc', status, COUNT(*) FROM "SubcontractIpc" GROUP BY 2
UNION ALL SELECT 'SubcontractBackcharge', status, COUNT(*) FROM "SubcontractBackcharge" GROUP BY 2
UNION ALL SELECT 'ProjectRequisition', status, COUNT(*) FROM "ProjectRequisition" GROUP BY 2
ORDER BY 1, 2;
