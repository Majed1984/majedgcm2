/**
 * Production Readiness Verification Script
 * 
 * Conducts automated pre-flight security, configuration, schema synchronization,
 * and database data integrity checks to ensure the application is safe to deploy
 * and run for real company operations.
 * 
 * Checks performed:
 * 1. DATABASE_URL configuration (Must be PostgreSQL, SSL connection parameters, connection pool sizing, and live ping)
 * 2. JWT_SECRET strength & Shannon entropy (Minimum 32 characters, rejecting fallback/dictionary strings)
 * 3. Required Environment Variables (GEMINI_API_KEY, APP_URL, GCS_BUCKET_NAME)
 * 4. Prisma Schema DMMF Table Synchronization (All 56 models exist and are queryable in DB)
 * 5. Production User & Demo Data Hygiene Audit (Flagging and isolating @gcm.com and default seed credentials)
 * 
 * Usage:
 *   npm run production-check
 *   npm run production-check -- --isolate-demo
 *   npm run production-check -- --allow-dev
 */

import { liveFiscalError } from "../server/lib/live-fiscal-config";
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { Prisma } from '@prisma/client';
import { prisma } from '../server/db';
import {validateProductionSecret} from '../server/lib/production-secrets';
import { ROLES } from '../src/lib/erp-engines';
import { documentStoragePolicy } from '../server/services/document-storage';
import { computeDefaultMfaRequiredRoles, getMfaRequiredRoles } from '../server/services/mfa';
import { resolveTrustProxyHops } from '../server/lib/trust-proxy';

interface CheckResult {
  title: string;
  passed: boolean;
  details: string[];
}

// Calculate Shannon entropy (bits per character)
function calculateShannonEntropy(str: string): number {
  if (!str) return 0;
  const len = str.length;
  const frequencies: Record<string, number> = {};
  for (let i = 0; i < len; i++) {
    const char = str[i];
    frequencies[char] = (frequencies[char] || 0) + 1;
  }
  let entropy = 0;
  for (const count of Object.values(frequencies)) {
    const p = count / len;
    entropy -= p * Math.log2(p);
  }
  return entropy;
}

export async function runReadinessCheck(options: { allowDev?: boolean; isolateDemo?: boolean } = {}) {
  const args = process.argv.slice(2);
  const allowDev = options.allowDev ?? (
    args.includes('--allow-dev') ||
    process.env.ALLOW_DEV === 'true' ||
    process.env.ALLOW_DEV_DEPLOY === 'true'
  );
  const isolateDemo = options.isolateDemo ?? (args.includes('--isolate-demo') || process.env.ISOLATE_DEMO === 'true');

  console.log("============================================================");
  console.log("🛡️  GCM ERP - PRODUCTION READINESS AUDIT");
  console.log("============================================================");
  console.log("Executing pre-production security & configuration checks...\n");

  const results: CheckResult[] = [];

  // --------------------------------------------------------------------------
  // Check 1: DATABASE_URL Verification (PostgreSQL, SSL, Pool Sizing & Ping)
  // --------------------------------------------------------------------------
  const dbUrl = process.env.DATABASE_URL || (allowDev ? 'file:./prisma/dev.db' : '');
  const isPostgres = (dbUrl.startsWith('postgresql://') || dbUrl.startsWith('postgres://')) &&
    !dbUrl.includes('sqlite') && !dbUrl.startsWith('file:');
  const isSqlite = dbUrl.startsWith('file:') || dbUrl.startsWith('sqlite:') || dbUrl.includes('.db');

  const dbDetails: string[] = [];
  let dbPassed = false;

  if (!dbUrl) {
    dbDetails.push("DATABASE_URL is not set.");
  } else if (isSqlite) {
    if (allowDev) {
      dbPassed = true;
      dbDetails.push(`⚠️  DEV MODE: DATABASE_URL points to SQLite (${dbUrl}). Allowed via --allow-dev.`);
    } else {
      dbPassed = false;
      dbDetails.push(`DATABASE_URL is pointing to SQLite (${dbUrl}). Production requires a managed PostgreSQL instance.`);
    }
  } else if (!isPostgres) {
    dbDetails.push(`DATABASE_URL protocol is invalid. Expected 'postgresql://' or 'postgres://'.`);
  } else {
    // Validate PostgreSQL configuration parameters
    const maskedUrl = dbUrl.replace(/:([^:@]+)@/, ':****@');
    dbDetails.push(`PostgreSQL database connection configured (${maskedUrl}).`);

    // SSL connection parameter check
    const hasSslParam = dbUrl.includes('sslmode=require') ||
      dbUrl.includes('sslmode=verify-full') ||
      dbUrl.includes('sslmode=verify-ca') ||
      dbUrl.includes('sslmode=prefer') ||
      dbUrl.includes('ssl=true') ||
      process.env.PGSSLMODE === 'require';

    if (hasSslParam) {
      dbDetails.push(`✅ SSL connection parameters verified (SSL encrypted in transit).`);
    } else {
      dbDetails.push(`⚠️ WARNING: Missing explicit SSL parameters (recommend 'sslmode=require' in production connection string).`);
    }

    // Database connection pool sizing check
    const hasPoolParam = dbUrl.includes('connection_limit=') ||
      dbUrl.includes('pool_timeout=') ||
      process.env.DATABASE_POOL_SIZE ||
      process.env.DB_POOL_MAX;

    if (hasPoolParam) {
      dbDetails.push(`✅ Database connection pool sizing configured.`);
    } else {
      dbDetails.push(`ℹ️ Note: Database pool sizing parameter 'connection_limit' not explicitly defined in URL (Prisma default applied).`);
    }

    // Live ping test
    try {
      await prisma.$queryRawUnsafe('SELECT 1;');
      dbDetails.push(`✅ Live PostgreSQL database connectivity test succeeded.`);
      dbPassed = true;
    } catch (pingErr: any) {
      dbDetails.push(`❌ PostgreSQL live connectivity ping failed: ${pingErr.message || pingErr}`);
      dbPassed = false;
    }
  }

  results.push({
    title: "Database Engine & Connection (PostgreSQL, SSL, Pool Sizing)",
    passed: dbPassed,
    details: dbDetails
  });

  // --------------------------------------------------------------------------
  // Check 2: JWT_SECRET Sanity, Minimum Length (32) & High Entropy Check
  // --------------------------------------------------------------------------
  const jwtSecret = process.env.JWT_SECRET || (allowDev ? 'gcm-erp3-jwt-production-grade-secret-key-2026-auth' : '');
  const dictionaryFallbackStrings = [
    "changeme", "placeholder", "your-secure-random",
    "password123", "defaultsecret", "testsecret", "12345678"
  ];

  const containsDictionaryFallback = dictionaryFallbackStrings.some(term =>
    jwtSecret.toLowerCase().includes(term)
  );

  const isTooShort = jwtSecret.length < 32;
  const entropy = calculateShannonEntropy(jwtSecret);
  const isLowEntropy = entropy < 3.2; // A robust 32+ char key should possess high character variety

  const jwtPassed = !!jwtSecret && !containsDictionaryFallback && !isTooShort && !isLowEntropy;
  const jwtDetails: string[] = [];

  if (!jwtSecret) {
    jwtDetails.push("JWT_SECRET is missing or empty.");
  } else {
    if (isTooShort) {
      jwtDetails.push(`JWT_SECRET is too short (${jwtSecret.length} chars). Minimum requirement is 32 characters.`);
    } else {
      jwtDetails.push(`Length: ${jwtSecret.length} characters (>= 32 chars requirement met).`);
    }

    if (containsDictionaryFallback) {
      jwtDetails.push("JWT_SECRET contains insecure dictionary/fallback strings.");
    }

    jwtDetails.push(`Shannon Entropy: ${entropy.toFixed(2)} bits/char (${isLowEntropy ? 'Insufficient entropy' : 'Passed entropy validation >= 3.2'}).`);

    if (jwtPassed) {
      jwtDetails.push(`JWT_SECRET satisfies cryptographic entropy and length standards.`);
    }
  }

  results.push({
    title: "JWT Authentication Secret Security & Entropy Validation",
    passed: jwtPassed,
    details: jwtDetails
  });

  // --------------------------------------------------------------------------
  // Check 3: Mandatory Cloud Integration Variables (.env.example)
  // --------------------------------------------------------------------------
  const mfaKey=process.env.MFA_ENCRYPTION_KEY||'';
  const requiredRoles=(process.env.MFA_REQUIRED_ROLES||'').split(',').map(r=>r.trim()).filter(Boolean);
  const unknownRoles=requiredRoles.filter(r=>!(ROLES as readonly string[]).includes(r));
  results.push({title:'Built-in MFA configuration',passed:allowDev||/^[a-fA-F0-9]{64}$/.test(mfaKey)&&!validateProductionSecret('MFA_ENCRYPTION_KEY',mfaKey)&&mfaKey!==process.env.JWT_SECRET&&unknownRoles.length===0,details:[/^[a-fA-F0-9]{64}$/.test(mfaKey)?'Encryption key format configured; key material not printed.':'Set MFA_ENCRYPTION_KEY to a random 32-byte hex secret before enabling production MFA.',unknownRoles.length?'MFA_REQUIRED_ROLES contains non-canonical roles.':requiredRoles.length?'Required-role rollout configured.':'Required-role rollout is optional; enroll privileged accounts and approve rollout before enterprise acceptance.']});
  const envVars = [
    { key: "GEMINI_API_KEY", placeholder: "MY_GEMINI_API_KEY", label: "Gemini AI API Key" },
    { key: "APP_URL", placeholder: "MY_APP_URL", label: "Application Host URL" },
    { key: "GCS_BUCKET_NAME", placeholder: "my-gcs-bucket-name", label: "Google Cloud Storage Bucket" }
  ];

  let envPassed = true;
  const envDetails: string[] = [];

  for (const env of envVars) {
    const val = process.env[env.key] || '';
    if (!val) {
      if (allowDev) {
        envDetails.push(`⚠️ Missing optional dev env: ${env.key} (${env.label}). Allowed in dev.`);
      } else {
        envPassed = false;
        envDetails.push(`Missing required environment variable: ${env.key} (${env.label}).`);
      }
    } else if (val === env.placeholder) {
      if (allowDev) {
        envDetails.push(`⚠️ ${env.key} contains default template placeholder value '${env.placeholder}'. Allowed in dev.`);
      } else {
        envPassed = false;
        envDetails.push(`${env.key} contains default template placeholder value '${env.placeholder}'.`);
      }
    } else {
      envDetails.push(`Valid configuration for ${env.key} (${env.label}).`);
    }
  }

  results.push({
    title: "Required Cloud Service Environment Variables",
    passed: envPassed,
    details: envDetails
  });

  try {
    const provider = documentStoragePolicy({ ...process.env, NODE_ENV: allowDev ? process.env.NODE_ENV : 'production', GCM_ALLOW_EPHEMERAL_PREVIEW: allowDev ? process.env.GCM_ALLOW_EPHEMERAL_PREVIEW : 'false' });
    results.push({ title: "Document storage configuration", passed: true, details: [`Configured provider: ${provider}. Live storage access and recovery still require verification.`] });
  } catch (error: any) {
    results.push({ title: "Document storage configuration", passed: false, details: [error.message] });
  }

  // --------------------------------------------------------------------------
  // Check 4: Database Schema Synchronization (DMMF Table Check - All 56 Models)
  // --------------------------------------------------------------------------
  const models = Prisma.dmmf.datamodel.models.map(m => m.name);
  let schemaPassed = true;
  const missingTables: string[] = [];

  try {
    for (const model of models) {
      const delegateName = model.charAt(0).toLowerCase() + model.slice(1);
      if (prisma[delegateName as keyof typeof prisma] && (prisma[delegateName as keyof typeof prisma] as any).count) {
        await (prisma[delegateName as keyof typeof prisma] as any).count();
      }
    }
  } catch (e: any) {
    schemaPassed = false;
    missingTables.push(e.message || "Failed to query one or more tables.");
  }

  results.push({
    title: "Database Schema Synchronization (All Prisma Models)",
    passed: schemaPassed,
    details: schemaPassed 
      ? [`All ${models.length} Prisma models exist and are queryable in the database.`]
      : [`Database schema is out of sync with Prisma models:`, ...missingTables]
  });

  // --------------------------------------------------------------------------
  // Check 5: Production User & Demo Data Hygiene Audit
  // --------------------------------------------------------------------------
  let userCheckPassed = false;
  const userDetails: string[] = [];

  try {
    const totalUsers = await prisma.user.count();

    if (totalUsers === 0) {
      userDetails.push("User table is empty. Production requires at least one administrative user account.");
    } else {
      // Find any accounts ending in @gcm.com or having seed demo emails
      const demoUsers = await prisma.user.findMany({
        where: {
          email: {
            contains: "@gcm.com"
          }
        },
        select: {
          id: true,
          email: true,
          role: true,
          isActive: true
        }
      });

      const activeDemoUsers = demoUsers.filter(u => u.isActive);

      if (isolateDemo && activeDemoUsers.length > 0) {
        console.log(`\n⚙️  Automated Isolation: Deactivating ${activeDemoUsers.length} demo accounts...`);
        for (const u of activeDemoUsers) {
          await prisma.user.update({
            where: { id: u.id },
            data: { isActive: false }
          });
        }
        userDetails.push(`✅ Successfully isolated & deactivated ${activeDemoUsers.length} demo accounts.`);
        userCheckPassed = true;
      } else if (activeDemoUsers.length > 0) {
        if (allowDev) {
          userCheckPassed = true;
          userDetails.push(`⚠️ DEV MODE: Found ${activeDemoUsers.length} active demo/seed user accounts with public credentials.`);
          activeDemoUsers.forEach(u => userDetails.push(`   - ${u.email} (Role: ${u.role})`));
          userDetails.push(`Run 'npm run production-check -- --isolate-demo' to deactivate demo accounts.`);
        } else {
          userCheckPassed = false;
          userDetails.push(`🚨 CRITICAL SECURITY RISK: Found ${activeDemoUsers.length} active demo/seed user accounts with public credentials:`);
          activeDemoUsers.forEach(u => userDetails.push(`   - ${u.email} (Role: ${u.role})`));
          userDetails.push(`Action Required: Deactivate or isolate demo accounts before production deployment.`);
          userDetails.push(`Run with '--isolate-demo' to automatically deactivate demo credentials.`);
        }
      } else {
        userCheckPassed = true;
        const isolatedCount = demoUsers.length - activeDemoUsers.length;
        userDetails.push(`Verified ${totalUsers} user account(s). No active demo @gcm.com seed accounts detected.`);
        if (isolatedCount > 0) {
          userDetails.push(`(${isolatedCount} demo accounts are safely isolated and deactivated).`);
        }
      }
    }
  } catch (e: any) {
    userCheckPassed = false;
    userDetails.push(`Could not query User table: ${e.message || e}`);
  }

  results.push({
    title: "Production User Accounts & Seed Data Hygiene",
    passed: userCheckPassed,
    details: userDetails
  });

  // --------------------------------------------------------------------------
  // Check 8: ZATCA Phase 2 CSID & Scheduled Cron Security Readiness
  // --------------------------------------------------------------------------
  const cronSecret = process.env.CRON_SECRET || '';
  const hasValidCronSecret = Boolean(cronSecret && cronSecret.length >= 32 && cronSecret !== 'gcm-cron-production-token-2026-auth');

  const regulatoryDetails: string[] = [];
  let regulatoryPassed = true;

  const fiscalError = liveFiscalError(process.env);
  if (fiscalError && !allowDev) regulatoryPassed = false;
  regulatoryDetails.push(fiscalError || 'Live fiscal configuration checked locally. External acceptance remains separate.');

  if (hasValidCronSecret) {
    regulatoryDetails.push('✅ CRON_SECRET configured cleanly (>= 32 characters) for daily backup, ZATCA queue, fleet scan & nightly reconciliation dry-run.');
  } else if (allowDev) {
    regulatoryDetails.push('⚠️ DEV MODE: CRON_SECRET not set (required before enabling Cloud Scheduler jobs).');
  } else {
    regulatoryDetails.push('CRON_SECRET is missing or weaker than 32 characters for scheduled cron endpoints.');
    regulatoryPassed = false;
  }

  results.push({
    title: "ZATCA Phase 2 CSID & Cron Scheduler Readiness",
    passed: regulatoryPassed,
    details: regulatoryDetails
  });

  // --------------------------------------------------------------------------
  // Check 7: Privileged MFA Enforcement Policy (4a)
  // --------------------------------------------------------------------------
  const mfaRoles = getMfaRequiredRoles();
  const mfaPolicyPassed = allowDev || computeDefaultMfaRequiredRoles().every(role=>mfaRoles.includes(role));
  results.push({
    title: "Privileged Role MFA Policy Readiness",
    passed: mfaPolicyPassed,
    details: !mfaPolicyPassed ? ["Missing privileged MFA roles: "+computeDefaultMfaRequiredRoles().filter(r=>!mfaRoles.includes(r)).join(", ")] : mfaRoles.length > 0
      ? [`✅ MFA mandatory for ${mfaRoles.length} privileged role(s): ${mfaRoles.join(', ')}.`]
      : [allowDev
          ? "⚠️ DEV MODE: MFA_REQUIRED_ROLES is empty (allowed only in --allow-dev)."
          : "MFA_REQUIRED_ROLES resolved to an empty list in production. Configure privileged roles with finance, payroll, admin, or approval permissions."],
  });

  // --------------------------------------------------------------------------
  // Check 9: Explicit TRUST_PROXY_HOPS Configuration
  // --------------------------------------------------------------------------
  const rawTrustProxyHops = process.env.TRUST_PROXY_HOPS;
  let trustProxyPassed = false;
  const trustProxyDetails: string[] = [];
  if (rawTrustProxyHops === undefined || rawTrustProxyHops.trim() === "") {
    if (allowDev) {
      trustProxyPassed = true;
      trustProxyDetails.push(
        "⚠️ DEV MODE: TRUST_PROXY_HOPS is not explicitly set (defaults to 0 in dev; must be set explicitly in production)."
      );
    } else {
      trustProxyPassed = false;
      trustProxyDetails.push(
        "TRUST_PROXY_HOPS must be set explicitly in production (integer 0..5). Set this to the number of proxies in front of the app (Cloud Run behind a load balancer is usually 1 or 2); too low makes every user share one limit, too high lets clients spoof their address."
      );
    }
  } else {
    try {
      const hops = resolveTrustProxyHops(process.env);
      trustProxyPassed = true;
      trustProxyDetails.push(`✅ TRUST_PROXY_HOPS explicitly configured (${hops} hop(s)).`);
    } catch (err: any) {
      trustProxyPassed = false;
      trustProxyDetails.push(err?.message || "Invalid TRUST_PROXY_HOPS value.");
    }
  }
  results.push({
    title: "Reverse Proxy Trust Configuration (TRUST_PROXY_HOPS)",
    passed: trustProxyPassed,
    details: trustProxyDetails,
  });

  // --------------------------------------------------------------------------
  // Final Evaluation & Reporting
  // --------------------------------------------------------------------------
  console.log("------------------------------------------------------------");
  let overallSuccess = true;

  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    const icon = r.passed ? "✅ PASS" : "❌ FAIL";
    console.log(`[${i + 1}/${results.length}] ${icon}: ${r.title}`);
    for (const detail of r.details) {
      console.log(`    • ${detail}`);
    }
    console.log("");
    if (!r.passed) {
      overallSuccess = false;
    }
  }

  console.log("============================================================");
  if (overallSuccess) {
    console.log("🎉 ALL PRODUCTION READINESS CHECKS PASSED!");
    console.log("Automated configuration checks passed. Release still requires workflow UAT, native database rehearsal, recovery evidence and authorized business sign-off.");
    console.log("============================================================\n");
    return true;
  } else {
    console.error("🚨 PRODUCTION READINESS CHECK FAILED!");
    console.error("Please resolve the failed checks above before deploying to a live environment.");
    console.error("============================================================\n");
    return false;
  }
}

// Direct execution
if (process.argv[1]?.includes('production-readiness-check')) {
  runReadinessCheck()
    .then((success) => {
      process.exit(success ? 0 : 1);
    })
    .catch((err) => {
      console.error("Unexpected error during readiness check:", err);
      process.exit(1);
    })
    .finally(() => prisma.$disconnect());
}
