import crypto from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { getSessionUserFromDb } from "./supabase.ts";
import type { AppUser } from "../types/grading.ts";

export interface AuthenticatedRequest extends Request {
  authUser?: AppUser;
  authTokenHash?: string;
}

export function getConfiguredAdminUsername(): string {
  return (process.env.ADMIN_USERNAME ?? "").trim().toLowerCase();
}

export function getConfiguredAdminPasscode(): string {
  return (process.env.ADMIN_PASSCODE ?? "").trim();
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString("hex");
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || typeof header !== "string") return null;
  const match = header.match(/^Bearer\s+([A-Za-z0-9._~+/-]+=*)$/i);
  return match ? match[1] : null;
}

export async function requireAuth(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  try {
    const rawToken = extractBearerToken(req);
    if (!rawToken) {
      res.status(401).json({ error: "Sesi login diperlukan. Silakan masuk terlebih dahulu." });
      return;
    }

    const tokenHash = hashSessionToken(rawToken);
    const { schemaReady, user } = await getSessionUserFromDb(tokenHash);
    if (!schemaReady) {
      res.status(503).json({ error: "Skema database belum siap." });
      return;
    }
    if (!user) {
      res.status(401).json({ error: "Sesi login telah berakhir atau tidak valid." });
      return;
    }

    req.authUser = user;
    req.authTokenHash = tokenHash;
    next();
  } catch {
    res.status(500).json({ error: "Gagal memverifikasi sesi login." });
  }
}

export function requireAdmin(
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction
): void {
  if (!req.authUser) {
    res.status(401).json({ error: "Sesi login diperlukan." });
    return;
  }
  if (req.authUser.role !== "admin") {
    res.status(403).json({ error: "Akses ditolak. Fitur ini khusus untuk Admin." });
    return;
  }
  next();
}
