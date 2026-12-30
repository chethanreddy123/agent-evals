/**
 * One JSON object per line, ready for any log collector. Only IDs, timings and
 * outcomes. Never log a prompt, an answer or a provider message.
 */
export function log(event: string, fields: Record<string, string | number | null>) {
  if (process.env.EVAL_LOG === 'off') return;
  console.log(JSON.stringify({ time: new Date().toISOString(), event, ...fields }));
}
