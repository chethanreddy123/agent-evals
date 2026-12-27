// Loopback adapter for the official Z.AI chat API. The key is supplied at runtime.
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

export const glmModels = ['glm-5.4', 'glm-5.3'] as const;
const key = process.env.ZHIPU_AI_API_KEY;
const port = Number(process.env.GLM_PROXY_PORT ?? 8350);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!key) throw Error('Set ZHIPU_AI_API_KEY before starting the GLM adapter.');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid proxy port.');
  createServer(async (req, res) => {
    const reply = (status: number, value: unknown) => {
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(JSON.stringify(value));
    };
    if (req.method === 'GET' && req.url === '/v1/models')
      return reply(200, { object: 'list', data: glmModels.map((id) => ({ id, object: 'model' })) });
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return reply(404, {});
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 512 * 1024) return reply(413, {});
        chunks.push(Buffer.from(chunk));
      }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!glmModels.includes(body.model) || !Array.isArray(body.messages) || body.stream !== false)
        return reply(400, {});
      const response = await fetch('https://api.z.ai/api/paas/v4/chat/completions', {
        method: 'POST',
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          model: body.model,
          messages: body.messages,
          ...(body.tools ? { tools: body.tools } : {}),
          stream: false,
          temperature: 0,
          max_tokens: Math.min(8192, Math.max(256, Number(body.max_tokens) || 2048)),
          reasoning_effort: 'low',
        }),
        signal: AbortSignal.timeout(115000),
        redirect: 'error',
      });
      if (!response.ok) return reply(response.status, { error: 'Z.AI request failed' });
      const data = (await response.json()) as {
        model: string;
        choices: {
          message: { role: string; content: string | null; tool_calls?: unknown };
          finish_reason: string;
        }[];
        usage?: {
          prompt_tokens: number;
          completion_tokens: number;
          prompt_tokens_details?: { cached_tokens?: number };
        };
      };
      if (data.model !== body.model || !data.choices?.length) return reply(502, {});
      // Reasoning text is deliberately excluded from stored traces.
      return reply(200, {
        model: data.model,
        choices: data.choices.map(({ message, finish_reason }) => ({
          message: { role: message.role, content: message.content, tool_calls: message.tool_calls },
          finish_reason,
        })),
        usage: data.usage,
      });
    } catch {
      return reply(502, { error: 'Z.AI adapter request failed' });
    }
  }).listen(port, '127.0.0.1', () => console.log(`GLM adapter listening on 127.0.0.1:${port}`));
}
