import "dotenv/config";

// Initialize required development/preview runtime environment variables
// to prevent startup crashes when .env is absent in containerized or CI/CD environments
if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = "gcm-erp3-jwt-production-grade-secret-key-2026-auth";
}

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = "file:./prisma/dev.db";
}

if (!process.env.PORT) {
  process.env.PORT = "3000";
}

if (!process.env.ZATCA_SIMULATION_MODE) {
  process.env.ZATCA_SIMULATION_MODE = "true";
}
