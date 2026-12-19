import type {Prisma} from '@prisma/client';

type Tx = Prisma.TransactionClient;
async function guarded<T>(name:string, operation:()=>Promise<T>) {
  try { return await operation(); }
  catch (error:any) {
    if(error?.code !== 'P2003') throw error;
    throw Object.assign(new Error('Linked records prevent removal of '+name+'. Resolve dependencies first.'),
      {httpStatus:409,statusCode:409,code:'LINKED_RECORDS'});
  }
}

// M50 production delete inventory. Each call stays inside the caller's transaction.
export const restrictedDeletes = {
  invoiceLines:(tx:Tx,ids:string[])=>guarded('invoice lines',()=>tx.financeInvoiceLine.deleteMany({where:{invoiceId:{in:ids}}})),
  invoices:(tx:Tx,run:string)=>guarded('invoices',()=>tx.financeInvoice.deleteMany({where:{code:{contains:run}}})),
  projects:(tx:Tx,run:string)=>guarded('projects',()=>tx.project.deleteMany({where:{code:{contains:run}}})),
  batchSources:(tx:Tx,id:string)=>guarded('payroll sources',()=>tx.payrollBatchSource.deleteMany({where:{payrollBatchId:id}})),
  boq:(tx:Tx,id:string)=>guarded('BOQ item',()=>tx.boqItem.delete({where:{id}}))
};
