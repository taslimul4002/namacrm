import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getSession = vi.fn();
const query = vi.fn();
vi.mock("./server", () => ({
  getAuth: () => ({ api: { getSession } }),
}));
vi.mock("@/lib/postgres/auth-pool", () => ({
  getAuthPool: () => ({ query }),
}));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({ auth: { persistSession: false } }),
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
}));

const {
  getCurrentAccount,
  getCurrentPostgresAccount,
  requireRole,
  UnauthorizedError,
  ForbiddenError,
} = await import("./account");

afterEach(() => {
  vi.clearAllMocks();
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test-key";
});

beforeEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.test";
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-test-key";
});

describe("getCurrentAccount", () => {
  it("resolves PostgreSQL-only callers without creating a legacy Supabase client", async () => {
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    getSession.mockResolvedValue({
      user: {
        id: "00000000-0000-0000-0000-000000000001",
        email: "owner@example.test",
        name: "Owner",
        image: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    query.mockResolvedValue({
      rows: [
        {
          account_id: "10000000-0000-0000-0000-000000000001",
          account_name: "Acme",
          account_role: "owner",
          default_currency: "EUR",
        },
      ],
    });

    await expect(getCurrentPostgresAccount()).resolves.toMatchObject({
      userId: "00000000-0000-0000-0000-000000000001",
      accountId: "10000000-0000-0000-0000-000000000001",
      role: "owner",
    });
  });

  it("uses the PostgreSQL identity to resolve the account role", async () => {
    getSession.mockResolvedValue({
      user: {
        id: "00000000-0000-0000-0000-000000000001",
        email: "owner@example.test",
        name: "Owner",
        image: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    query.mockResolvedValue({
      rows: [
        {
          account_id: "10000000-0000-0000-0000-000000000001",
          account_name: "Acme",
          account_role: "owner",
          default_currency: "EUR",
        },
      ],
    });

    await expect(getCurrentAccount()).resolves.toMatchObject({
      userId: "00000000-0000-0000-0000-000000000001",
      accountId: "10000000-0000-0000-0000-000000000001",
      role: "owner",
      account: { name: "Acme", default_currency: "EUR" },
    });
    expect(query).toHaveBeenCalledWith(
      "SELECT * FROM app.auth_account_context_with_settings($1::uuid)",
      ["00000000-0000-0000-0000-000000000001"],
    );
  });

  it("rejects requests without an authenticated PostgreSQL session", async () => {
    getSession.mockResolvedValue(null);
    await expect(getCurrentAccount()).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    expect(query).not.toHaveBeenCalled();
  });

  it("rejects authenticated users without account membership", async () => {
    getSession.mockResolvedValue({
      user: {
        id: "00000000-0000-0000-0000-000000000001",
        email: "user@example.test",
        name: "User",
        image: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    query.mockResolvedValue({ rows: [] });

    await expect(getCurrentAccount()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("fails closed for unknown database roles", async () => {
    getSession.mockResolvedValue({
      user: {
        id: "00000000-0000-0000-0000-000000000001",
        email: "user@example.test",
        name: "User",
        image: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    query.mockResolvedValue({
      rows: [
        {
          account_id: "10000000-0000-0000-0000-000000000001",
          account_name: "Acme",
          account_role: "superadmin",
        },
      ],
    });

    await expect(getCurrentAccount()).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("enforces the minimum role using the PostgreSQL membership role", async () => {
    getSession.mockResolvedValue({
      user: {
        id: "00000000-0000-0000-0000-000000000001",
        email: "viewer@example.test",
        name: "Viewer",
        image: null,
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
      },
    });
    query.mockResolvedValue({
      rows: [
        {
          account_id: "10000000-0000-0000-0000-000000000001",
          account_name: "Acme",
          account_role: "viewer",
        },
      ],
    });

    await expect(requireRole("admin")).rejects.toBeInstanceOf(ForbiddenError);
  });
});
