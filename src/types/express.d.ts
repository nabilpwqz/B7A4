import type { Domain, Role } from "@prisma/client";

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        role: Role;
        domain: Domain | null;
      };
    }
  }
}

export {};
