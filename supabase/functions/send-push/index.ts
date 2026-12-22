// Supabase Edge Function: send-push
// Called by Database Webhooks (INSERT on messages, contact_messages, notices).
// It asks Postgres (push_plan) who should be notified and what to say, then sends Web Push.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const supabase = createClient(
  Deno.env.get('SUPABASE_URL')!,
  Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? Deno.env.get('SERVICE_KEY')!,   // SERVICE_KEY = your sb_secret_ key, if needed
);

webpush.setVapidDetails(
  Deno.env.get('VAPID_SUBJECT')!,        // e.g. mailto:you@example.com
  Deno.env.get('VAPID_PUBLIC_KEY')!,
  Deno.env.get('VAPID_PRIVATE_KEY')!,
);

Deno.serve(async (req) => {
  if (req.headers.get('x-webhook-secret') !== Deno.env.get('WEBHOOK_SECRET')) {
    return new Response('unauthorized', { status: 401 });
  }
  const payload = await req.json();
  if (payload.type !== 'INSERT' || !payload.record?.id) return new Response('ignored');

  const { data, error } = await supabase.rpc('push_plan', { p_table: payload.table, p_id: payload.record.id });
  if (error) { console.error('push_plan failed:', error.message); return new Response(error.message, { status: 500 }); }

  const dead: string[] = [];
  await Promise.all((data ?? []).map(async (t: Record<string, string>) => {
    try {
      await webpush.sendNotification(
        { endpoint: t.r_endpoint, keys: { p256dh: t.r_p256dh, auth: t.r_auth } },
        JSON.stringify({ title: t.r_title, body: t.r_body, tag: t.r_tag, url: t.r_url }),
        { TTL: 3600, urgency: 'high' },
      );
    } catch (e) {
      // 404/410 = the browser/app was uninstalled or permission revoked: forget it
      if (e.statusCode === 404 || e.statusCode === 410) dead.push(t.r_endpoint);
      else console.error('push error', e.statusCode, e.body);
    }
  }));
  if (dead.length) await supabase.from('push_subscriptions').delete().in('endpoint', dead);

  return new Response(JSON.stringify({ targets: (data ?? []).length, removed: dead.length }), { headers: { 'content-type': 'application/json' } });
});
