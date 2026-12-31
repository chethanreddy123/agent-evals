import { BadRequestException, ConflictException, HttpException } from '@nestjs/common';
import { z } from 'zod';
import type { ModelCheck } from '../shared/contract.js';
import { completion, usableFinish, readLimited } from './model-boundary.js';
import { now } from './protocol.js';
import type { Settings } from './settings.js';

const requestSchema = z.strictObject({ model: z.string().max(128) });
// All that ever leaves the server about a failure. Provider messages can hold private details.
const problems = {
  key: 'The key is missing or was refused.',
  limit: 'The provider’s usage limit is reached.',
  model: 'The provider does not know this model.',
  timeout: 'It took too long to answer.',
  reach: 'The model server cannot be reached.',
  answer: 'The provider returned an error or an unusable answer.',
};
const byStatus: Record<number, keyof typeof problems> = {
  401: 'key',
  402: 'limit',
  403: 'key',
  404: 'model',
  408: 'timeout',
  429: 'limit',
  502: 'reach',
  503: 'reach',
  504: 'timeout',
};

/** Asks a connected model for a very short reply, over the connection that real runs use. */
export class ModelChecks {
  private readonly running = new Map<string, AbortController>();
  private readonly finished = new Map<string, number>();
  constructor(private readonly settings: Settings) {}

  async run(body: unknown): Promise<ModelCheck> {
    const { backend, check } = this.settings;
    const request = requestSchema.safeParse(body);
    const binding = backend?.models.find((m) => m.id === request.data?.model);
    if (!backend || !binding)
      throw new BadRequestException('Choose a model that is connected in this app.');
    const { id } = binding;
    if (this.running.has(id)) throw new HttpException('This model is being checked now.', 429);
    const left = check.pauseMs - (performance.now() - (this.finished.get(id) ?? -Infinity));
    if (left > 0)
      throw new HttpException(`Checked just now. Try again in ${Math.ceil(left / 1000)} s.`, 429);

    const stopped = new AbortController();
    const deadline = AbortSignal.timeout(check.timeoutMs);
    this.running.set(id, stopped);
    const begin = performance.now();
    let problem: keyof typeof problems | null = null;
    try {
      const reply = await fetch(backend.url + '/chat/completions', {
        method: 'POST',
        // Tells our adapter for hosted models not to repeat a refused request.
        headers: { 'content-type': 'application/json', 'x-evals-check': '1' },
        body: JSON.stringify({
          model: binding.servedId,
          messages: [{ role: 'user', content: 'Reply with OK.' }],
          stream: false,
          temperature: 0,
          max_tokens: 16,
        }),
        signal: AbortSignal.any([deadline, stopped.signal]),
        redirect: 'error',
      });
      if (reply.ok && reply.body) {
        // A reply that was cut off still proves that the model answers.
        const { model, choices } = completion.parse(await readLimited(reply.body));
        if (model !== binding.servedId || !usableFinish(choices[0]!.finish_reason))
          problem = 'answer';
      } else {
        await reply.body?.cancel();
        problem = byStatus[reply.status] ?? 'answer';
      }
    } catch (e) {
      if (stopped.signal.aborted)
        throw new ConflictException('An experiment started, so this check was stopped.');
      // Node reports a failed connection as a TypeError.
      problem = deadline.aborted ? 'timeout' : e instanceof TypeError ? 'reach' : 'answer';
    } finally {
      this.running.delete(id);
      this.finished.set(id, performance.now());
    }
    return {
      model: id,
      ok: !problem,
      ms: Math.round(performance.now() - begin),
      checkedAt: now(),
      problem: problem && problems[problem],
    };
  }
  /** A measured run must not share the model with a check. */
  stop() {
    for (const check of this.running.values()) check.abort();
  }
}
