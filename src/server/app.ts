import 'reflect-metadata';
import {
  Controller,
  Get,
  Post,
  Body,
  Headers,
  Param,
  Req,
  Res,
  HttpCode,
  Module,
  ParseUUIDPipe,
  type DynamicModule,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type Request, type Response, type NextFunction } from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { resolve } from 'node:path';
import { uniqueJson } from '../shared/json.js';
import { digest } from './protocol.js';
import { Coordinator } from './coordinator.js';
import { offlineReport } from './report.js';
import { log } from './log.js';
import type { Shared } from './settings.js';

@Controller('api')
class ExperimentsController {
  constructor(private readonly coordinator: Coordinator) {}
  @Get('health') health() {
    return this.coordinator.health();
  }
  @Get('workspace') workspace() {
    return this.coordinator.library();
  }
  @Get('experiments/:id') experiment(@Param('id', ParseUUIDPipe) id: string) {
    return this.coordinator.get(id);
  }
  @Post('experiments')
  @HttpCode(202)
  async create(
    @Body() input: unknown,
    @Req() req: Request,
    @Headers('idempotency-key') key?: string,
  ) {
    const run = await this.coordinator.start(input, key);
    audit(req, 'start', run.id);
    return run;
  }
  @Post('experiments/:id/cancel')
  @HttpCode(200)
  async cancel(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    const run = await this.coordinator.cancel(id);
    audit(req, 'cancel', id);
    return run;
  }
  @Post('experiments/:id/resume')
  @HttpCode(202)
  async resume(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    const run = await this.coordinator.resume(id);
    audit(req, 'resume', id);
    return run;
  }
  @Post('models/check')
  @HttpCode(200)
  async check(@Body() input: unknown, @Req() req: Request) {
    const result = await this.coordinator.check(input);
    // It can cost money, so it is recorded like the other actions.
    const { model, ok, ms } = result;
    log('audit', { action: 'check', model, ok: String(ok), ms, user: userOf(req) });
    return result;
  }
  @Get('experiments/:id/export')
  async export(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const run = await this.coordinator.get(id);
    res.setHeader('Content-Disposition', `attachment; filename="experiment-${id}.json"`);
    return { sha256: digest(run), run };
  }
  @Get('experiments/:id/report')
  async report(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const html = offlineReport(await this.coordinator.get(id));
    res.attachment(`review-${id}.html`);
    return html;
  }
}
@Module({})
class Application {
  static init(coordinator: Coordinator): DynamicModule {
    return {
      module: Application,
      controllers: [ExperimentsController],
      providers: [{ provide: Coordinator, useValue: coordinator }],
    };
  }
}

const HEALTH = '/api/health';
/** The user comes from the sign-in proxy, or is null on a laptop. */
const userOf = (req: Request) => (req.res?.locals.user as string | undefined) ?? null;
/** Records who changed what. */
function audit(req: Request, action: string, experiment: string) {
  log('audit', { action, experiment, user: userOf(req) });
}
function sameSecret(given: string | string[] | undefined, expected: string) {
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return typeof given === 'string' && timingSafeEqual(hash(given), hash(expected));
}
/**
 * On a laptop, only pages served from this computer may call the app. When it is
 * shared, only the sign-in proxy may, and it proves itself with a secret header.
 */
function trustedOnly(port: number, shared: Shared | null) {
  const origins = new Map(
    [`127.0.0.1:${port}`, `localhost:${port}`].map((host) => [host, 'http://' + host]),
  );
  // The release gate still calls the local address, with the secret.
  if (shared) origins.set(shared.host, shared.origin);
  return (req: Request, res: Response, next: NextFunction) => {
    const { host, origin } = req.headers;
    // Container probes cannot sign in. This reply holds no experiment data.
    const probe = req.method === 'GET' && req.path === HEALTH;
    // A shared link opened from chat arrives as a cross-site page load.
    const openingPage =
      shared &&
      req.method === 'GET' &&
      !req.path.toLowerCase().startsWith('/api') &&
      req.headers['sec-fetch-mode'] === 'navigate';
    const allowed =
      host &&
      origins.has(host) &&
      (!origin || origin === origins.get(host)) &&
      (req.headers['sec-fetch-site'] !== 'cross-site' || openingPage) &&
      (!shared || sameSecret(req.headers['x-evals-proxy-secret'], shared.secret));
    if (!allowed && !probe) {
      res.status(403).json({
        message: shared ? 'Open this app through its sign-in page.' : 'Local requests only.',
      });
      return;
    }
    if (shared && allowed) {
      const user = req.headers['x-forwarded-email'];
      if (typeof user === 'string') res.locals.user = user.slice(0, 200);
    }
    if (!['GET', 'HEAD', 'POST'].includes(req.method)) {
      res.status(405).json({ message: 'Method not allowed.' });
      return;
    }
    if (req.method === 'POST' && !req.is('application/json')) {
      res.status(415).json({ message: 'Send application/json.' });
      return;
    }
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.path.startsWith('/api/')) res.setHeader('Cache-Control', 'no-store');
    next();
  };
}

export async function createApplication(
  coordinator: Coordinator,
  port: number,
  shared: Shared | null = null,
) {
  const app = await NestFactory.create<NestExpressApplication>(Application.init(coordinator), {
    bodyParser: false,
    logger: ['error', 'warn'],
    abortOnError: false,
  });
  app.disable('x-powered-by');
  app.use(
    trustedOnly(port, shared),
    express.json({
      limit: '512kb',
      inflate: false,
      verify: (_req, _res, data) => {
        uniqueJson(data.toString('utf8'));
      },
    }),
  );
  // Never reflect the submitted document in a JSON parser error.
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      err && typeof err === 'object' && 'status' in err && err.status === 413 ? 413 : 400;
    res
      .status(status)
      .json({ message: status === 413 ? 'Request exceeds 512 KiB.' : 'Invalid JSON body.' });
  });
  app.useStaticAssets(resolve('dist/client'), {
    index: 'index.html',
    dotfiles: 'deny',
    redirect: false,
  });
  await app.init();
  return app;
}
