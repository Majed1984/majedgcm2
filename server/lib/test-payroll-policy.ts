/** Synthetic approvals for isolated verification/demo fixtures only. Never classify live records. */
export function gosiFixture(cohort = 'EXPAT') {
 return { gosiCohort: cohort, gosiReviewReference: 'SYNTHETIC-FIXTURE-NOT-LEGAL-APPROVAL', gosiReviewedBy: 'FIXTURE-HR', gosiReviewedAt: new Date('2026-01-01'), nationality: cohort === 'EXPAT' ? 'India' : 'Saudi Arabia', isSaudiNational: cohort !== 'EXPAT' };
}
export async function seedPayrollPolicyFixtures(db:any) {
 if(process.env.NODE_ENV==='production')throw new Error('Synthetic payroll approvals are forbidden in production.');
 for(const cohort of ['EXPAT','LEGACY','NEW_ENTRANT']) {
  const code='TEST-ONLY-GOSI-'+cohort;
  await db.payrollPolicy.upsert({where:{code},update:{},create:{code,cohort,effectiveFrom:new Date('2000-01-01'),effectiveTo:new Date('2100-01-01'),employeeRate:cohort==='EXPAT'?0:0.0975,employerRate:cohort==='EXPAT'?0.02:0.1175,monthlyCap:45000,wageBasis:'EARNED_WAGES',sourceUrl:'https://www.gosi.gov.sa/',status:'APPROVED',createdBy:'FIXTURE-HR',approvedBy:'FIXTURE-FINANCE',approvalReference:'SYNTHETIC-NOT-LEGAL-APPROVAL',approvedAt:new Date('2026-01-01')}});
 }
}
