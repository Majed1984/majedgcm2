import path from "node:path";
import fs from "node:fs";

export function resolveSqliteDbFilePath(rawUrl?: string): string {
  const raw = (rawUrl || process.env.DATABASE_URL || "file:./dev.db").trim();
  const withoutScheme = raw.replace(/^file:/i, "").replace(/^sqlite:\/\//i, "");
  const cleanPath = withoutScheme.split("?")[0].trim();

  const prismaDevDb = path.resolve(process.cwd(), "prisma", "dev.db");
  const rootDevDb = path.resolve(process.cwd(), "dev.db");

  if (
    !cleanPath ||
    cleanPath === "./dev.db" ||
    cleanPath === "dev.db" ||
    cleanPath === "./prisma/dev.db" ||
    cleanPath === "prisma/dev.db"
  ) {
    if (!fs.existsSync(prismaDevDb) && fs.existsSync(rootDevDb)) {
      return rootDevDb;
    }
    return prismaDevDb;
  }

  if (path.isAbsolute(cleanPath)) {
    return cleanPath;
  }

  const cwdCandidate = path.resolve(process.cwd(), cleanPath);
  const prismaCandidate = path.resolve(process.cwd(), "prisma", cleanPath);
  if (!fs.existsSync(cwdCandidate) && fs.existsSync(prismaCandidate)) {
    return prismaCandidate;
  }
  return cwdCandidate;
}
