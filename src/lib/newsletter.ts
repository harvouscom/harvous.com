/**
 * The newsletter form (src/components/next/NewsletterForm.astro) and the button behind the link it
 * emails (src/pages/newsletter/confirm.astro). Both only pass the request on to the app, which
 * keeps the list and sends the email (`server/routes/newsletter.ts` in harvouscom/harvous).
 *
 * Nobody joins by having their address typed in: the app emails a link, and the press on the
 * confirm page is what joins. A press rather than the visit itself, because mail scanners open
 * links.
 *
 * Uses the address and secret the church form already has (HARVOUS_INTAKE_URL and
 * HARVOUS_INTAKE_SECRET); without them the form says it isn't working rather than swallow an address.
 */

export type NewsletterEnv = {
  HARVOUS_INTAKE_URL?: string;
  HARVOUS_INTAKE_SECRET?: string;
  NEWSLETTER_LIMIT?: { limit(options: { key: string }): Promise<{ success: boolean }> };
};

const MAX_BODY_CHARS = 4096;
const TIMEOUT_MS = 10_000;

/** Which step a POST is, or null when the path isn't ours. */
export function newsletterStep(pathname: string): 'join' | 'confirm' | null {
  const path = pathname.replace(/\/$/, '');
  return path === '/newsletter' ? 'join' : path === '/newsletter/confirm' ? 'confirm' : null;
}

export async function handleNewsletter(request: Request, step: 'join' | 'confirm', env: NewsletterEnv): Promise<Response> {
  const json = (body: Record<string, unknown>, status: number) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  // Without JavaScript the browser navigates, so a success needs somewhere to land.
  const done = () =>
    (request.headers.get('accept') ?? '').includes('text/html')
      ? new Response(null, { status: 303, headers: { Location: '/newsletter/check/' } })
      : json({ ok: true }, 200);

  const origin = request.headers.get('origin');
  if (origin && origin !== new URL(request.url).origin) return json({ error: 'forbidden' }, 403);

  const raw = await request.text();
  if (raw.length > MAX_BODY_CHARS) return json({ error: 'payload_too_large' }, 413);
  const form = new URLSearchParams(raw);
  // A filled honeypot is answered exactly like a success.
  if (form.get('bot-field')) return done();

  const url = env.HARVOUS_INTAKE_URL?.trim();
  const secret = env.HARVOUS_INTAKE_SECRET?.trim();
  if (!url || !secret) return json({ error: 'not_configured' }, 503);

  const limited = await env.NEWSLETTER_LIMIT?.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
  if (limited && !limited.success) return json({ error: 'slow_down' }, 429);

  try {
    const response = await fetch(new URL(`/api/newsletter/${step}`, url), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-harvous-intake-secret': secret },
      body: JSON.stringify(step === 'join' ? { email: form.get('email'), page: form.get('page') ?? '/' } : { token: form.get('token') }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.ok) return done();
    // Their mistake to fix, or ours to apologise for.
    return json({ error: response.status === 400 ? 'invalid' : 'failed' }, response.status === 400 ? 400 : 502);
  } catch {
    return json({ error: 'failed' }, 502);
  }
}
