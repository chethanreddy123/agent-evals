// Short-lived Google access tokens from a service account file, using only Node built-ins.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { z } from 'zod';

const accountSchema = z.object({
  type: z.literal('service_account'),
  project_id: z.string().min(1),
  client_email: z.string().min(1),
  private_key: z.string().min(1),
});
const audience = 'https://oauth2.googleapis.com/token';
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function vertexAccess(file: string, project?: string, send: typeof fetch = fetch) {
  const account = accountSchema.parse(JSON.parse(readFileSync(file, 'utf8')));
  let current: { token: string; expires: number } | undefined;
  const url = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project || account.project_id)}/locations/global/endpoints/openapi`;
  async function token() {
    const now = Math.floor(Date.now() / 1000);
    if (current && current.expires - now > 300) return current.token;
    const claims = {
      iss: account.client_email,
      scope: 'https://www.googleapis.com/auth/cloud-platform',
      aud: audience,
      iat: now,
      exp: now + 3600,
    };
    const unsigned = encode({ alg: 'RS256', typ: 'JWT' }) + '.' + encode(claims);
    const signature = createSign('RSA-SHA256')
      .update(unsigned)
      .sign(account.private_key, 'base64url');
    const response = await send(audience, {
      method: 'POST',
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: `${unsigned}.${signature}`,
      }),
      signal: AbortSignal.timeout(15000),
      redirect: 'error',
    });
    if (!response.ok) throw Error(`Google sign-in failed with HTTP ${response.status}`);
    const body = z
      .object({ access_token: z.string().min(1), expires_in: z.number().positive() })
      .parse(await response.json());
    current = { token: body.access_token, expires: now + body.expires_in };
    return current.token;
  }
  return { url, token };
}
