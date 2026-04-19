// POST /api/auth/signup, POST /api/auth/login, GET /api/auth/me
import { Router } from "express";
import { z } from "zod";
import { q } from "../db.js";
import {
  hashPassword,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from "../auth.js";

const router = Router();

const credsSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(6).max(128),
});

const signupSchema = credsSchema.extend({
  role: z.enum(["operator", "rider"]),
  displayName: z.string().max(80).optional(),
});

router.post("/signup", (req, res) => {
  const parsed = signupSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid signup payload",
      issues: parsed.error.issues,
    });
  }
  const { email, password, role, displayName } = parsed.data;
  const existing = q.userByEmail.get(email.toLowerCase());
  if (existing) {
    return res.status(409).json({ error: "Email already registered" });
  }
  const info = q.insertUser.run(
    email.toLowerCase(),
    hashPassword(password),
    role,
    displayName ?? email.split("@")[0],
  );
  const user = q.userById.get(Number(info.lastInsertRowid));
  if (!user) return res.status(500).json({ error: "User creation failed" });
  const token = signToken(user);
  return res.status(201).json({
    token,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      displayName: user.display_name,
    },
  });
});

router.post("/login", (req, res) => {
  const parsed = credsSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid login payload" });
  }
  const { email, password } = parsed.data;
  const user = q.userByEmail.get(email.toLowerCase());
  if (!user || !verifyPassword(password, user.pw_hash)) {
    return res.status(401).json({ error: "Invalid email or password" });
  }
  const token = signToken(user);
  return res.json({
    token,
    user: {
      id: user.id,
      email: user.email,
      role: user.role,
      displayName: user.display_name,
    },
  });
});

router.get("/me", requireAuth, (req: AuthedRequest, res) => {
  const u = req.user!;
  return res.json({
    user: {
      id: u.id,
      email: u.email,
      role: u.role,
      displayName: u.display_name,
    },
  });
});

export default router;
