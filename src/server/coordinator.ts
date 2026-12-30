import {
  BadRequestException,
  ConflictException,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import { makePrompt, readableError, startSchema } from '../shared/contract.js';
import type { Cell, Experiment, Library } from '../shared/contract.js';
import { grade } from '../shared/score.js';
import { digest, newExperiment, now, rescore } from './protocol.js';
import type { Settings } from './settings.js';
import type { Store } from './store.js';
import type { Inference } from './hermes.js';
import { EngineError } from './model-boundary.js';
import { z } from 'zod';

export class Coordinator {
  private active?: { id: string; controller: AbortController; done: Promise<void> };
  private closed = false;
  constructor(
    private readonly settings: Settings,
    private readonly store: Store,
    private readonly runner: Inference,
  ) {}
  async library(): Promise<Library> {
    const health = await this.settings.health();
    return { health, sample: this.settings.sample, experiments: this.store.list() };
  }
  get(id: string) {
    return this.store.read(id);
  }
  async start(body: unknown, key: unknown) {
    if (typeof key !== 'string' || !z.string().uuid().safeParse(key).success)
      throw new BadRequestException('Supply a UUID in the Idempotency-Key header.');
    const parsed = startSchema.safeParse(body);
    if (!parsed.success) throw new BadRequestException(readableError(parsed.error));
    const request = parsed.data,
      hash = digest(request);
    let prior = this.store.findRequest(key, hash);
    if (prior) return prior;
    if (request.mode === 'rescore') {
      const source = this.get(request.sourceId!);
      let run: Experiment;
      try {
        run = rescore(source, request.spec);
      } catch (e) {
        throw new BadRequestException(e instanceof Error ? e.message : 'Invalid source.');
      }
      this.store.insert(run, key, hash);
      return run;
    }
    const health = await this.settings.health();
    if (this.closed) throw new ServiceUnavailableException('Stopping the worker.');
    prior = this.store.findRequest(key, hash);
    if (prior) return prior;
    if (this.active)
      throw new ConflictException(
        this.active.controller.signal.aborted
          ? 'The cancelled experiment is still stopping. Try again in a moment.'
          : 'One experiment is already running. Wait or cancel it before starting another.',
      );
    if (!health.ready) throw new ServiceUnavailableException(health.reason);
    const { spec } = request;
    if (![spec.baseline, spec.candidate].every((a) => health.enabledModels.includes(a.model)))
      throw new BadRequestException('Select an available model for each configuration.');
    const run = newExperiment(spec, health.runtime);
    this.store.insert(run, key, hash);
    const controller = new AbortController();
    const done = this.process(run, controller.signal)
      .catch(() => {
        Logger.error('Experiment interrupted. No further calls will be made.', 'Worker');
        try {
          this.store.interrupt(run.id, 'interrupted');
        } catch {
          // Storage itself failed. The next start marks this run as interrupted.
          Logger.error('Could not save the interruption.', 'Worker');
        }
      })
      .finally(() => {
        this.active = undefined;
      });
    this.active = { id: run.id, controller, done };
    return this.get(run.id);
  }
  cancel(id: string) {
    const run = this.store.interrupt(id, 'cancelled');
    if (this.active?.id === id) this.active.controller.abort();
    return run;
  }
  async onApplicationShutdown() {
    this.closed = true;
    if (this.active) {
      this.store.interrupt(this.active.id, 'interrupted');
      this.active.controller.abort();
      await this.active.done;
    }
    this.store.close();
  }
  private async process(run: Experiment, signal: AbortSignal) {
    let failures = 0;
    for (const initial of run.cells) {
      if (signal.aborted) return;
      const task = run.spec.tasks.find((t) => t.id === initial.taskId)!;
      const cell: Cell = { ...initial, state: 'running', startedAt: now() };
      if (!this.store.transition(run.id, cell)) return;
      const begin = performance.now();
      try {
        const result = await this.runner.execute(
          run.spec[cell.side],
          makePrompt(run.spec, task),
          run.runtime,
          signal,
        );
        cell.answer = result.answer;
        cell.trace = result.trace;
        cell.score = grade(task.check, result.answer);
        cell.state = 'complete';
        failures = 0;
      } catch (e) {
        failures++;
        cell.error =
          e instanceof EngineError
            ? { kind: e.kind, message: e.message }
            : { kind: 'engine', message: 'Unexpected engine error. No score was recorded.' };
        if (e instanceof EngineError) cell.trace = e.trace;
        cell.state = 'error';
      }
      if (signal.aborted) return;
      cell.latencyMs = Math.round(performance.now() - begin);
      if (!this.store.transition(run.id, cell)) return;
      if (failures >= 2) {
        this.store.interrupt(run.id, 'unavailable');
        return;
      }
    }
  }
}
