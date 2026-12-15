import type { Role } from "@prisma/client";

declare global {
  namespace Express {
    interface Request {
      // Set by the auth() middleware from the current database row, not from the token alone.
      user?: { id: string; email: string; name: string; role: Role };
    }
  }
}
