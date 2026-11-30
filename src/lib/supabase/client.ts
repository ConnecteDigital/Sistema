import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

export const supabaseConfigured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

let client: SupabaseClient | null = null;

export function createClient(): SupabaseClient {
  client ??= createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    global: { fetch: retryWhenExpired },
  });
  return client;
}

/**
 * O acesso (JWT) vale 1 hora e é renovado em segundo plano; com o computador em repouso ou a aba
 * congelada a renovação pode não acontecer e o banco responde "JWT expired". Aqui renovamos o acesso
 * e repetimos o mesmo pedido uma vez; se não der para renovar, a pessoa volta para o login.
 */
async function retryWhenExpired(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  const url = input instanceof Request ? input.url : String(input);
  if (res.status !== 401 || url.includes("/auth/v1/") || !client) return res;
  if (!/jwt expired/i.test(await res.clone().text())) return res;

  const { data, error } = await client.auth.refreshSession();
  if (error || !data.session) {
    // Recarga completa de propósito: zera os dados da sessão vencida antes do login.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    if (typeof window !== "undefined") window.location.assign("/login");
    return res;
  }
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set("Authorization", `Bearer ${data.session.access_token}`);
  return fetch(input, { ...init, headers });
}
