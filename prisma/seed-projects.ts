import { PrismaClient } from "@prisma/client";
import { lstatSync, realpathSync } from "node:fs";
import { resolve, basename } from "node:path";
import { seedRoleSchedule, seedSchedule } from "./project-schedules";
import { inventory, resetPortfolio, seedProjectPortfolio, sealPortfolio } from "./project-portfolio";

async function main() {
  const mode=process.env.NODE_ENV || "development";
  const url=process.env.DATABASE_URL || "file:./dev.db";
  if(!["development","test"].includes(mode) || !/^file:(?!\/\/)[^?#%]+$/.test(url))
    throw Error("Only local development or isolated test SQLite databases are supported.");
  const target=resolve("prisma",url.slice(5));
  const allowed=mode==="development" ? target===resolve("prisma/dev.db") : basename(target)==="fixture.db";
  if(!allowed || !lstatSync(target).isFile() || (mode==="development" && realpathSync(target)!==target))
    throw Error("Refusing unrecognized database path.");
  const db=new PrismaClient({datasources:{db:{url:"file:"+target}}});
  try {
    await db.$transaction(async tx=>{
      if (process.argv.includes("--schedules-only")) {
        const {ids,digest} = await inventory(tx);
        const marker = await tx.projectAudit.findUnique({where:{code:"PM-SEED-V2"}});
        if (ids.length !== 71 || marker?.description !== digest)
          throw Error("Unrecognized or edited portfolio. No schedules changed.");
        for (const projectId of ids) {
          const rows=await tx.projectActivity.findMany({where:{projectId},select:{activityType:true}});
          if (rows.some(r=>r.activityType==="GROUP")) continue;
          if (rows.length!==6) throw Error("Unexpected demo activity count.");
          await seedSchedule(tx,projectId);
        }
        await seedRoleSchedule(tx);
        if ((await inventory(tx)).digest !== digest) {
          await tx.projectAudit.delete({where:{id:marker.id}});
          await sealPortfolio(tx);
        }
      } else {
        const contracts=await tx.contract.findMany({where:{code:{in:Array.from({length:65},(_,i)=>"CON-2026-"+String(1000+i).padStart(6,"0"))}},orderBy:{code:"asc"}});
        const users=await tx.user.findMany({where:{email:{in:["admin@gcm.com","pm@gcm.com","supervisor@gcm.com"]},isActive:true}});
        await resetPortfolio(tx);
        await seedProjectPortfolio(tx,contracts,users);
        await seedRoleSchedule(tx);
        await sealPortfolio(tx);
      }
      if((await tx.$queryRawUnsafe<unknown[]>("PRAGMA foreign_key_check")).length)throw Error("Database relationship check failed.");
    },{timeout:120000});
    console.log("Refreshed the project demonstration portfolio. Shared ERP fixtures preserved.");
  } finally { await db.$disconnect(); }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
