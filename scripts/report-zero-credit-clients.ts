import {fileURLToPath} from 'node:url';
import {prisma} from '../server/utils';
import {checkCustomerCreditLimit} from '../server/services/customer-credit';

export async function zeroCreditClients(db=prisma) {
  const clients=await db.client.findMany({where:{creditLimit:0,creditUnlimited:false},select:{id:true,code:true,name:true}});
  const rows=[];
  for(const client of clients) {
    const {currentExposure}=await checkCustomerCreditLimit(db,client,0);
    const openOrders=await db.salesOrder.findMany({where:{clientId:client.id,status:{in:["CONFIRMED","PARTIALLY_DELIVERED","DELIVERED"]}},select:{code:true,grossTotal:true,invoicedAmount:true}});
    rows.push({...client,currentExposure,openOrders});
  }
  return rows;
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  zeroCreditClients().then(rows=>console.log(JSON.stringify(rows,null,2)))
    .catch(()=>{ console.error('Report failed'); process.exitCode=1; })
    .finally(()=>prisma.$disconnect());
}
