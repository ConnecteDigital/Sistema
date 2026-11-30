import { afterEach, describe, expect, it, vi } from "vitest";

describe("acesso vencido (JWT expired)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("renova o acesso e repete o pedido com o token novo", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://exemplo.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon");
    const seen: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const auth = new Headers(init?.headers).get("Authorization") ?? "";
        seen.push(auth);
        return auth === "Bearer novo"
          ? new Response(JSON.stringify([{ id: "1" }]), { status: 200, headers: { "Content-Type": "application/json" } })
          : new Response(JSON.stringify({ code: "PGRST301", message: "JWT expired" }), { status: 401, headers: { "Content-Type": "application/json" } });
      }),
    );
    const { createClient } = await import("./client");
    const sb = createClient();
    const refresh = vi.spyOn(sb.auth, "refreshSession").mockResolvedValue({ data: { session: { access_token: "novo" } }, error: null } as never);
    const { data, error } = await sb.from("category_groups").select("*");
    expect(error).toBeNull();
    expect(data).toEqual([{ id: "1" }]);
    expect(refresh).toHaveBeenCalledOnce();
    expect(seen.at(-1)).toBe("Bearer novo");
  });
});
