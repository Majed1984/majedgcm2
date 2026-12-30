import type { PrismaClient } from '@prisma/client';
import {getCronHealth} from './cron-health';
import { accountingDayRange, accountingToday } from '../lib/accounting-date';

// No employee, supplier or account identifiers are returned to the workspace.
// Use the request's Prisma client so project membership filters remain in effect.
export async function workspaceIndicators(db:PrismaClient, modules:string[], role:string, finance:boolean, now:Date) {
  const view = (key:string)=>modules.includes(key);
  const horizon = new Date(now.getTime()+30*86400000);
  const week = new Date(now.getTime()-7*86400000);
  const ageing = new Date(now.getTime()-90*86400000);
  const jobs:Promise<{label:string;ar:string;route:string;value:number;attention:boolean}>[]=[];
  function add(label:string,ar:string,route:string,count:Promise<number>,attention=true) {
    jobs.push(count.then(value=>({label,ar,route,value,attention:attention && value>0})));
  }
  if(view('proposals') && ['Sales Manager','MD / Executive Director','Admin'].includes(role)){
    add('Submitted proposals idle 7+ days','عروض مقدمة دون تحديث منذ أسبوع','/proposals',
      db.proposal.count({where:{status:'SUBMITTED',updatedAt:{lte:week}}}));
    if(finance&&view('transactions')) add('Quotes below cost','عروض أسعار دون التكلفة','/transactions',
      db.transactionFinancialSummary.count({where:{netProfitExVat:{lt:0},transaction:{transactionType:'Quotation / Commercial Offer'}}}));
  }
  if(view('projects')) {
    add('Independent requests awaiting review','طلبات مستقلة قيد المراجعة','/projects',
      db.projectRequisition.count({where:{fulfilmentMode:'PROJECT',status:'SUBMITTED'}}));
    add('Active projects past target','مشاريع نشطة تجاوزت الموعد','/projects',
      db.project.count({where:{status:{in:['ACTIVE','IN_PROGRESS']},targetEndDate:{not:'',lt:accountingToday(now)}}}));
  }
  if(view('manpower') && ['Manpower Manager','Admin','MD / Executive Director'].includes(role)){
    const workers={personnelDomain:'MANPOWER_WORKER',status:{in:['ACTIVE','AVAILABLE','STANDBY']}};
    add('Workers on bench','العمال غير الموزعين','/manpower',db.worker.count({where:{...workers,deploymentStatus:'BENCH'}}),false);
    add('Worker certificates expired or due in 30 days','شهادات العمال المنتهية أو المستحقة خلال ٣٠ يوماً','/manpower',
      db.workerCertification.count({where:{worker:workers,expiryDate:{lte:horizon},status:{not:'REVOKED'}}}));
  }
  if(view('hr') && ['HR / Payroll','Admin'].includes(role))
    add('Employee IDs or passports expired or due in 30 days','هويات أو جوازات الموظفين المنتهية أو المستحقة خلال ٣٠ يوماً','/hr/employees',
      db.worker.count({where:{personnelDomain:'COMPANY_EMPLOYEE',status:{notIn:['TERMINATED','ARCHIVED']},OR:[{iqama_expiry:{lte:horizon}},{passport_expiry:{lte:horizon}}]}}));
  if(view('payroll') && ['HR / Payroll','Finance Manager','Admin'].includes(role))
    add('Approved payslips without payment identity','قسائم معتمدة دون هوية دفع','/payroll',
      db.payslip.count({where:{batch:{status:'APPROVED'},OR:[{paymentIdentityHash:null},{paymentIdentityHash:''}]}}));
  if(view('fleet') && ['Fleet Manager','MD / Executive Director','Admin'].includes(role)){
    add('Assignments past planned return','معدات تجاوزت موعد الإرجاع','/fleet',
      db.equipmentAssignment.count({where:{status:'ACTIVE',endDate:{lt:accountingDayRange(now).start}}}));
    add('Assigned equipment with no usage in 7 days','معدات مخصصة دون استخدام مسجل خلال أسبوع','/fleet',
      db.equipmentAssignment.count({where:{status:'ACTIVE',startDate:{lte:week},usages:{none:{date:{gte:week},status:{not:'REJECTED'}}}}}));
  }
  if(view('procurement') && ['Procurement Manager','Admin','MD / Executive Director'].includes(role)){
    const where={status:{in:['APPROVED','ORDERED','GRN_PENDING','PARTIALLY_RECEIVED']},
      items:{some:{receivedQuantity:{lt:db.poItem.fields.quantity}}}};
    add('Open orders with unreceived quantities','طلبات شراء بكميات غير مستلمة','/procurement',db.purchaseOrder.count({where}));
    add('Suppliers with open deliveries aged 30+ days','موردون بطلبات مفتوحة لمدة ٣٠ يوماً','/procurement',
      db.purchaseOrder.groupBy({by:['supplierName'],where:{...where,createdAt:{lte:new Date(now.getTime()-30*86400000)}}}).then(rows=>rows.length));
  }
  if(view('materials') && ['Procurement Manager','Admin','MD / Executive Director'].includes(role)){
    add('Reservations exceeding on-hand stock','حجوزات تتجاوز الرصيد المتاح','/materials',
      db.warehouseStock.count({where:{reservedQuantity:{gt:db.warehouseStock.fields.quantity}}}));
    add('Stock records unchanged for 90+ days','سجلات مخزون دون تغيير لمدة ٩٠ يوماً','/materials',
      db.warehouseStock.count({where:{quantity:{gt:0},updatedAt:{lte:ageing}}}));
  }
  if(view('finance') && finance && ['Finance Manager','Admin','MD / Executive Director'].includes(role)){
    add('Posted receipts without journal links','مقبوضات مرحلة دون قيد مرتبط','/finance',db.payment.count({where:{status:'POSTED',journalEntryId:null}}));
    add('Journals awaiting discrepancy review','قيود بانتظار مراجعة الفروقات','/finance',db.journalEntry.count({where:{status:'DISCREPANCY_REVIEW'}}));
  }
  if(view('admin') && ['Admin','System Admin'].includes(role))
    add('Jobs failed, stale or never observed','مهام فاشلة أو متأخرة أو لم تُرصد','/admin',
      getCronHealth().then(h=>h.activeTasks.filter(t=>['FAILED','STALE','NEVER_OBSERVED'].includes(t.status)).length));
  return Promise.all(jobs);
}
