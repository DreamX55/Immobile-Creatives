// Password hashing + JWT sign/verify + Express auth middleware.
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import type { Request, Response, NextFunction } from "express";
import { q, type UserRow } from "./db.js";

const JWT_SECRET =
  process.env.JWT_SECRET ||
  "dev-only-secret-change-me-for-production-deployments";
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "7d";

export type JwtPayload = {
  sub: number;
  email: string;
  role: "operator" | "rider";
};

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string): boolean {
  try {
    return bcrypt.compareSync(plain, hash);
  } catch {
    return false;
  }
}

export function signToken(user: UserRow): string {
  const payload: JwtPayload = {
    sub: user.id,
    email: user.email,
    role: user.role,
  };
  return jwt.sign(payload, JWT_SECRET, { expiresIn: JWT_EXPIRES_IN } as jwt.SignOptions);
}

export function verifyToken(token: string): JwtPayload | null {
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    if (typeof decoded === "string") return null;
    return decoded as unknown as JwtPayload;
  } catch {
    return null;
  }
}

// Extend Express Request with authenticated user.
export interface AuthedRequest extends Request {
  user?: UserRow;
}

export function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
) {
  const header = req.headers.authorization || "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({ error: "Missing or malformed Authorization header" });
  }
  const payload = verifyToken(match[1]);
  if (!payload) {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
  const user = q.userById.get(payload.sub);
  if (!user) {
    return res.status(401).json({ error: "User no longer exists" });
  }
  req.user = user;
  next();
}

export function requireRole(role: "operator" | "rider") {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user) return res.status(401).json({ error: "Not authenticated" });
    if (req.user.role !== role) {
      return res.status(403).json({ error: `${role} role required` });
    }
    next();
  };
}
