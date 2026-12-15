// SPDX-License-Identifier: FSL-1.1-MIT
// Sign in with Google: OAuth 2.0 authorization code flow with state + PKCE (SPEC §7, §11 Auth).
// Behind an interface so tests use a fake and make no network requests.
import crypto from "node:crypto";

export interface GoogleProfile { sub: string; email: string; emailVerified: boolean; name: string }
export interface GoogleOAuth {
  authUrl(o: { state: string; challenge: string; redirectUri: string }): string;
  exchange(o: { code: string; verifier: string; redirectUri: string }): Promise<GoogleProfile>;
}

const b64url = (b: Buffer) => b.toString("base64url");
export const pkce = () => {
  const verifier = b64url(crypto.randomBytes(32));
  return { verifier, challenge: b64url(crypto.createHash("sha256").update(verifier).digest()), state: b64url(crypto.randomBytes(16)) };
};

export function googleOAuth(clientId: string, clientSecret: string, fetchImpl: typeof fetch = fetch): GoogleOAuth {
  return {
    authUrl({ state, challenge, redirectUri }) {
      const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, response_type: "code", scope: "openid email profile", state, code_challenge: challenge, code_challenge_method: "S256", prompt: "select_account" });
      return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
    },
    async exchange({ code, verifier, redirectUri }) {
      const r = await fetchImpl("https://oauth2.googleapis.com/token", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: redirectUri, grant_type: "authorization_code", code_verifier: verifier }),
        signal: AbortSignal.timeout(10_000), // like every other outbound call: no default timeout in fetch
      });
      if (!r.ok) throw new Error(`google token exchange failed: ${r.status}`);
      const { id_token } = (await r.json()) as { id_token?: string };
      // the ID token came straight from Google's token endpoint over TLS, so its claims are trusted (OIDC Core 3.1.3.7)
      const claims = JSON.parse(Buffer.from(String(id_token).split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
      if (claims.aud !== clientId || !["accounts.google.com", "https://accounts.google.com"].includes(String(claims.iss))) throw new Error("google id_token has the wrong audience or issuer");
      return { sub: String(claims.sub), email: String(claims.email ?? "").toLowerCase(), emailVerified: claims.email_verified === true, name: String(claims.name ?? claims.email ?? "") };
    },
  };
}
