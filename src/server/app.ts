import 'reflect-metadata';
import {
  Controller,
  Get,
  Post,
  Body,
  Headers,
  Param,
  Res,
  HttpCode,
  Module,
  ParseUUIDPipe,
  type DynamicModule,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import express, { type Request, type Response, type NextFunction } from 'express';
import { resolve } from 'node:path';
import { uniqueJson } from '../shared/json.js';
import { digest } from './protocol.js';
import { Coordinator } from './coordinator.js';
import { offlineReport } from './report.js';

@Controller('api')
class ExperimentsController {
  constructor(private readonly coordinator: Coordinator) {}
  @Get('workspace') workspace() {
    return this.coordinator.library();
  }
  @Get('experiments/:id') experiment(@Param('id', ParseUUIDPipe) id: string) {
    return this.coordinator.get(id);
  }
  @Post('experiments')
  @HttpCode(202)
  create(@Body() input: unknown, @Headers('idempotency-key') key?: string) {
    return this.coordinator.start(input, key);
  }
  @Post('experiments/:id/cancel')
  @HttpCode(200)
  cancel(@Param('id', ParseUUIDPipe) id: string) {
    return this.coordinator.cancel(id);
  }
  @Get('experiments/:id/export')
  export(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const run = this.coordinator.get(id);
    res.setHeader('Content-Disposition', `attachment; filename="experiment-${id}.json"`);
    return { sha256: digest(run), run };
  }
  @Get('experiments/:id/report')
  report(@Param('id', ParseUUIDPipe) id: string, @Res({ passthrough: true }) res: Response) {
    const html = offlineReport(this.coordinator.get(id));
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

function localOnly(port: number) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  return (req: Request, res: Response, next: NextFunction) => {
    const { host, origin } = req.headers;
    if (
      !host ||
      !hosts.has(host) ||
      (origin && origin !== 'http://' + host) ||
      req.headers['sec-fetch-site'] === 'cross-site'
    ) {
      res.status(403).json({ message: 'Local requests only.' });
      return;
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

export async function createApplication(coordinator: Coordinator, port: number) {
  const app = await NestFactory.create<NestExpressApplication>(Application.init(coordinator), {
    bodyParser: false,
    logger: ['error', 'warn'],
    abortOnError: false,
  });
  app.disable('x-powered-by');
  app.use(
    localOnly(port),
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
