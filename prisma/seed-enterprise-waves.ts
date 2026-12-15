import type {Prisma} from '@prisma/client';
import {calculateSaudiEosb,calculateLeaveSalary} from '../server/services/saudi-payroll-engine';
/** Synthetic module examples only. Draft actions stay unposted; posted examples carry balanced demo journals. */
export async function seedEnterpriseWaves(db:Prisma.TransactionClient,employee:any,users:any[]){
 const pm=users.find(u=>u.role==='Project Manager')!,finance=users.find(u=>u.role==='Finance Manager')!,fleet=users.find(u=>u.role==='Fleet Manager')!,mp=users.find(u=>u.role==='Manpower Manager')!;
 const date=new Date();date.setUTCHours(0,0,0,0);const period=date.toISOString().slice(0,7),label='Synthetic enterprise fixture; no live submission or payment.';
 const project=await db.project.findUniqueOrThrow({where:{code:'PRJ-DEMO-ROLE-WORKFLOW'}});
 await db.project.update({where:{id:project.id},data:{contractValue:100000}});
 const milestone=await db.milestone.create({data:{code:'MS-DEMO-ENTERPRISE',projectId:project.id,name:'Synthetic work package'}});
 const stage=await db.stage.create({data:{code:'ST-DEMO-ENTERPRISE',milestoneId:milestone.id,name:'Synthetic site stage'}});
 const asset=await db.equipment.findUniqueOrThrow({where:{code:'EQ-DEMO-ROLE'}}),assignment=await db.equipmentAssignment.findUniqueOrThrow({where:{code:'EA-DEMO-ROLE'}});
 await db.equipment.update({where:{id:asset.id},data:{purchaseCost:6000,salvageValue:0,usefulLifeMonths:60,acquisitionDate:date}});
 await db.equipmentInspection.create({data:{code:'INSP-DEMO-ENTERPRISE',equipmentId:asset.id,assignmentId:assignment.id,inspectedBy:fleet.id,notes:label}});
 await db.equipmentTimesheet.create({data:{code:'ETS-DEMO-ENTERPRISE',equipmentId:asset.id,assignmentId:assignment.id,projectId:project.id,clientId:project.clientId,periodStart:date,periodEnd:date,status:'DRAFT',totalWorkingHours:8,createdBy:pm.id,notes:label}});
 await db.equipmentPmPlan.create({data:{code:'PM-DEMO-ENTERPRISE',name:'Synthetic preventive plan',equipmentId:asset.id,intervalHours:250,intervalDays:30,notes:label}});
 const account=async(code:string,name:string,type:string)=>db.account.create({data:{code,name,nameAr:name,type,category:'SYNTHETIC_DEMO',balance:0}});
 const inventory=await account('10993','Synthetic spare-parts inventory','ASSET'),equipment=await account('15991','Synthetic equipment cost','ASSET'),contra=await account('15993','Synthetic accumulated depreciation','ASSET'),expense=await account('50993','Synthetic operating expense','EXPENSE'),ap=await account('20993','Synthetic outsourced labor payable','LIABILITY'),equity=await account('30993','Synthetic opening equity','EQUITY');
 async function journal(code:string,referenceType:string,referenceId:string,amount:number,dr:any,cr:any){
  const j=await db.journalEntry.create({data:{code,description:label,referenceType,referenceId,status:'POSTED',totalDebit:amount,totalCredit:amount,lines:{create:[{accountId:dr.id,debit:amount},{accountId:cr.id,credit:amount}]}}});
  const drSign=['ASSET','EXPENSE'].includes(dr.type)?1:-1,crSign=['ASSET','EXPENSE'].includes(cr.type)?-1:1;
  await db.account.update({where:{id:dr.id},data:{balance:{increment:amount*drSign}}});await db.account.update({where:{id:cr.id},data:{balance:{increment:amount*crSign}}});return j;
 }
 await journal('JV-DEMO-EQ-OPEN','DEMO_EQUIPMENT_OPENING',asset.id,6000,equipment,equity);
 const dep=await journal('JV-DEMO-EQ-DEP','DEMO_EQUIPMENT_DEPRECIATION',asset.id,100,expense,contra);
 await db.equipmentDepreciationRun.create({data:{code:'DEP-DEMO-ENTERPRISE',equipmentId:asset.id,periodMonth:period,amount:100,accumulatedAfter:100,bookValueAfter:5900,journalEntryId:dep.id,postedBy:finance.id}});
 const warehouse=await db.warehouse.findFirstOrThrow();const part=await db.material.create({data:{code:'PART-DEMO-ENTERPRISE',name:'Synthetic service filter',unitCost:10,quantity:4}});
 await journal('JV-DEMO-PART-OPEN','DEMO_PARTS_OPENING',part.id,50,inventory,equity);
 await db.warehouseStock.create({data:{warehouseId:warehouse.id,materialId:part.id,quantity:4,avgUnitCost:10}});
 const work=await db.equipmentMaintenance.create({data:{code:'WO-DEMO-ENTERPRISE',equipmentId:asset.id,title:'Synthetic filter service',scheduledDate:date,status:'IN_PROGRESS',partsCost:10,totalCost:10,notes:label}});
 const movement=await db.materialMovement.create({data:{code:'MOVE-DEMO-ENTERPRISE',materialId:part.id,warehouseId:warehouse.id,type:'MAINTENANCE_ISSUE',quantity:1,unitCost:10,reference:work.code,notes:label}});
 const partsJournal=await journal('JV-DEMO-PART-ISSUE','DEMO_WORKSHOP_PART',work.id,10,expense,inventory);
 await db.materialMovement.update({where:{id:movement.id},data:{journalEntryId:partsJournal.id}});
 await db.maintenancePartIssue.create({data:{code:'PARTISSUE-DEMO-ENTERPRISE',maintenanceId:work.id,materialId:part.id,warehouseId:warehouse.id,quantity:1,wacUnitCost:10,totalCost:10,materialMovementId:movement.id,journalEntryId:partsJournal.id,issuedBy:fleet.id,notes:label}});
 const vendor=await db.client.create({data:{code:'VENDOR-DEMO-ENTERPRISE',name:'Synthetic subcontract labor supplier',type:'VENDOR'}});
 const boq=await db.boqItem.create({data:{code:'BOQ-DEMO-ENTERPRISE',projectId:project.id,stageId:stage.id,itemNo:'1.1',description:'Synthetic measured work',unit:'m',contractQty:10,unitRate:100,contractAmount:1000,notes:label}});
 await db.boqMeasurement.create({data:{code:'MEASURE-DEMO-ENTERPRISE',boqItemId:boq.id,projectId:project.id,currentQty:1,cumulativeQty:1,measuredAmount:100,status:'DRAFT',measuredBy:pm.id,notes:label}});
 const sub=await db.subcontract.create({data:{code:'SUB-DEMO-ENTERPRISE',projectId:project.id,stageId:stage.id,vendorId:vendor.id,title:'Synthetic subcontract',contractValue:1000,status:'ACTIVE',notes:label}});
 await db.subcontractIpc.create({data:{code:'SUBIPC-DEMO-ENTERPRISE',subcontractId:sub.id,projectId:project.id,periodLabel:period,cumulativeWorkVal:100,currentWorkVal:100,retentionDeducted:10,netPayable:90,vatAmount:13.5,grossPayable:103.5,status:'PENDING',submittedById:pm.id,notes:label}});
 await db.subcontractBackcharge.create({data:{code:'BC-DEMO-ENTERPRISE',subcontractId:sub.id,projectId:project.id,description:'Synthetic open review item',amount:20,createdBy:pm.id}});
 await db.projectWipRun.create({data:{code:'WIP-DEMO-ENTERPRISE',projectId:project.id,periodMonth:period,contractValue:100000,certifiedProgressPct:0,earnedRevenueToDate:0,billedRevenueToDate:0,wipPositionType:'BALANCED',wipAmount:0,postedBy:finance.id}});
 await db.dailySiteReport.create({data:{code:'DSR-DEMO-ENTERPRISE',projectId:project.id,reportDate:date.toISOString().slice(0,10),manpowerCount:1,equipmentCount:1,workSummary:'Synthetic site coordination; pending independent work verification.',preparedBy:pm.id}});
 await db.projectRfi.create({data:{code:'RFI-DEMO-ENTERPRISE',projectId:project.id,stageId:stage.id,subject:'Synthetic drawing clarification',question:'Review the synthetic detail before work.',raisedBy:pm.id}});
 await db.projectSnagItem.create({data:{code:'SNAG-DEMO-ENTERPRISE',projectId:project.id,stageId:stage.id,title:'Synthetic inspection item',createdBy:pm.id}});
 await db.projectDlpRecord.create({data:{code:'DLP-DEMO-ENTERPRISE',projectId:project.id,status:'PRE_PAC',notes:label}});
 const worker=await db.worker.create({data:{code:'WRK-DEMO-OUTSOURCE',first_name:'Synthetic',last_name:'Vendor Worker',full_name:'Synthetic Vendor Worker',personnelDomain:'MANPOWER_WORKER',employmentType:'FREELANCER',sponsorshipType:'VENDOR_SUBCONTRACTED',vendorId:vendor.id,hourly_rate:20,billing_eligibility:false,status:'ACTIVE'}});
 const demand=await db.manpowerRequirement.findUniqueOrThrow({where:{code:'MP-DEMO-ROLE'}});
 const ts=await db.groupTimesheet.create({data:{code:'TS-DEMO-OUTSOURCE',manpower_requirement_id:demand.id,client_id:demand.client_id,contract_id:demand.contract_id,project_id:project.id,stageId:stage.id,period_start:date,period_end:date,status:'APPROVED',submittedByUserId:pm.id,submitted_by:pm.name,approvedByUserId:mp.id,approved_by:mp.name,worker_count:1,total_regular_hours:8,total_approved_regular_hours:8,payrollStatus:'NOT_APPLICABLE',billingStatus:'NOT_APPLICABLE',workers:{create:{worker_id:worker.id,regular_hours:8,approved_regular_hours:8}}}});
 const accrualJournal=await journal('JV-DEMO-VENDOR-ACCRUAL','DEMO_OUTSOURCED_LABOR',ts.id,160,expense,ap);
 await db.manpowerVendorAccrual.create({data:{code:'MPAP-DEMO-ENTERPRISE',groupTimesheetId:ts.id,vendorId:vendor.id,projectId:project.id,stageId:stage.id,workerCount:1,totalRegularHours:8,subtotalAmount:160,grossAmount:160,journalEntryId:accrualJournal.id,createdBy:finance.id,notes:label}});
 await db.projectCost.create({data:{code:'PC-DEMO-OUTSOURCE',projectId:project.id,stageId:stage.id,category:'Manpower',description:label,quantity:8,unit:'hr',unitCost:20,actualCost:160,sourceModule:'MANPOWER',sourceKey:'MP-TS-'+ts.id}});
 await db.project.update({where:{id:project.id},data:{actualCost:160}});
 await db.gosiRemittance.create({data:{code:'GOSI-DEMO-ENTERPRISE',periodMonth:'2000-01',status:'DRAFT',notes:label}});
 const wage=[employee.base_salary,employee.housing_allowance,employee.transportation_allowance,employee.other_allowances].reduce((sum,value)=>sum+Number(value||0),0);
 const eosb=calculateSaudiEosb({employmentType:employee.employmentType,hireDate:employee.hireDate,asOfDate:date,monthlyWageBase:wage}),leave=calculateLeaveSalary(wage,21,'ANNUAL');
 await db.finalSettlement.create({data:{code:'FINAL-DEMO-ENTERPRISE',workerId:employee.id,lastWorkingDate:date,status:'DRAFT',monthlyWageBase:wage,yearsOfService:eosb.yearsOfService,eosbAward:eosb.fullTerminationAward,unusedLeaveDays:21,leaveEncashment:leave,loanOffset:100,netSettlement:Number((eosb.fullTerminationAward+leave-100).toFixed(2)),preparedByUserId:users.find(u=>u.role==='HR / Payroll')!.id,notes:label}});

 const camp=await db.accommodationCamp.create({data:{code:'CAMP-DEMO-ENTERPRISE',name:'Synthetic field camp',location:'Synthetic site',capacity:4,dailyRatePerBed:10,notes:label}});
 const room=await db.campRoom.create({data:{campId:camp.id,roomNumber:'A-01',capacity:4}});
 await db.campBedAssignment.create({data:{campId:camp.id,roomId:room.id,workerId:worker.id,bedNumber:'1',notes:label}});
 const loan=await db.workerLoan.findUniqueOrThrow({where:{code:'LOAN-DEMO-COMPANY'}}),source=await db.companyPayrollSource.findFirstOrThrow({where:{workerId:employee.id}});
 await db.payrollLoanRecovery.create({data:{payrollBatchId:source.payrollBatchId,workerLoanId:loan.id,workerId:employee.id,amount:25,status:'REVERSED',reversedAt:date}});
 const matRfq=(await db.rfq.findFirst({where:{enquiryCategory:'MATERIAL'}}))||(await db.rfq.findFirst());
 const salesOwner=users.find(u=>u.role==='Sales Manager');
 if(matRfq){
  await db.vendorQuoteBid.create({data:{code:'VBID-DEMO-ENTERPRISE',rfqId:matRfq.id,materialId:part.id,description:part.name,quantity:10,unit:part.unit||'PCS',vendorId:vendor.id,unitCost:10,currency:'SAR',leadTimeDays:5,isSelected:true,notes:label,createdBy:salesOwner?.email||pm.email}});
 }
}
