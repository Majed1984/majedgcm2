import {fileURLToPath} from 'node:url';
import {prisma} from '../server/utils';

export async function uncataloguedQuotations(db=prisma) {
  const lines=await db.transactionLineItem.findMany({select:{transaction:{select:{code:true,status:true}},itemNumber:true,materialId:true,description:true}});
  const catalogue=new Set((await db.material.findMany({select:{id:true}})).map((m:any)=>m.id));
  return lines.filter((line:any)=>!line.materialId || !catalogue.has(line.materialId));
}
if(process.argv[1]===fileURLToPath(import.meta.url)) {
  uncataloguedQuotations().then(rows=>console.log(JSON.stringify(rows,null,2)))
    .catch(()=>{ console.error('Report failed'); process.exitCode=1; })
    .finally(()=>prisma.$disconnect());
}
