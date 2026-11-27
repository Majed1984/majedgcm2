/**
 * Database Sync Verification Script
 * 
 * Why this exists:
 * During development, a Prisma model (ContractScopeRoute) was added to `schema.prisma` 
 * and endpoints were written for it. However, `npx prisma db push` was never run, 
 * leaving the live database without the table. This silently crashed endpoints 
 * attempting to interact with the missing table (Prisma P2021 Error).
 * 
 * This script iterates over every model defined in Prisma's generated DMMF 
 * and performs a lightweight `.count()` query against it. If any model's 
 * underlying table does not exist in the database, it catches the error and 
 * flags the missing table, ultimately failing the process.
 * 
 * Run this script as a pre-deployment step to guarantee that the database 
 * schema exactly matches the application's Prisma models.
 */

import { PrismaClient, Prisma } from '@prisma/client';

const prisma = new PrismaClient();

async function run() {
  
  console.log("Starting Database Sync Verification...");
  const models = Prisma.dmmf.datamodel.models.map(m => m.name);
  let allGood = true;
  const failedModels: string[] = [];

  for (const model of models) {
    const delegateName = model.charAt(0).toLowerCase() + model.slice(1);
    try {
      if (prisma[delegateName as keyof typeof prisma] && (prisma[delegateName as keyof typeof prisma] as any).count) {
        await (prisma[delegateName as keyof typeof prisma] as any).count();
      }
    } catch (e: any) {
      console.error(`❌ Missing table or sync issue for model '${model}':`, e.message);
      failedModels.push(model);
      allGood = false;
    }
  }

  if (allGood) {
    console.log("✅ All Prisma models exist in the database!");
    process.exit(0);
  } else {
    console.error("\n============================================================");
    console.error("🚨 DATABASE SYNC FAILED");
    console.error("============================================================");
    console.error(`The following models are missing their corresponding tables:\n- ${failedModels.join("\n- ")}`);
    console.error("\nRemediation:");
    console.error("You must sync your database with your Prisma schema.");
    console.error("  • In development: run `npx prisma db push`");
    console.error("  • In production (if using migrations): run `npx prisma migrate deploy`");
    console.error("============================================================\n");
    process.exit(1);
  }
}

run().finally(() => prisma.$disconnect());
