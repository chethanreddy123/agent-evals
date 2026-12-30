import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  Logger,
} from '@nestjs/common';
import {
  makePrompt,
  readableError,
  sides,
  startSchema,
  unfinishedCells,
} from '../shared/contract.js';
import type { Cell, Experiment, Library } from '../shared/contract.js';
import { chargedCost } from '../shared/analysis.js';
import { grade } from '../shared/score.js';
import { digest, newExperiment, now, rescore } from './protocol.js';
import type { Settings } from './settings.js';
import type { Store } from './store.js';
import type { Inference } from './hermes.js';
import { EngineError } from './model-boundary.js';
import { log } from './log.js';
import { z } from 'zod';

const MAX_WAITING = 10;
const busy = (run: Experiment) => run.status === 'queued' || run.status === 'running';

export class Coordinator {
  private active?: { id: string; controller: AbortController; done: Promise<void> };
  private waiting: string[] = [];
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
    this.requireRoom();
    if (!health.ready) throw new ServiceUnavailableException(health.reason);
    const { spec } = request;
    if (![spec.baseline, spec.candidate].every((a) => health.enabledModels.includes(a.model)))
      throw new BadRequestException('Select an available model for each configuration.');
    const run = newExperiment(spec, health.runtime);
    this.store.insert(run, key, hash);
    return this.enqueue(run.id);
  }
  /** Continues a stopped experiment. Never automatic, because it can spend money. */
  async resume(id: string) {
    const run = this.get(id);
    if (busy(run)) return run;
    if (!unfinishedCells(run).length)
      throw new ConflictException('There is nothing left to resume.');
    const health = await this.settings.health();
    if (this.closed) throw new ServiceUnavailableException('Stopping the worker.');
    if (!health.ready) throw new ServiceUnavailableException(health.reason);
    // Half an experiment on other settings would not be a fair comparison.
    if (digest(run.runtime) !== digest(health.runtime))
      throw new ConflictException(
        'The model or runtime settings changed since this experiment started. Edit a copy instead.',
      );
    if (!sides.every((side) => health.enabledModels.includes(run.spec[side].model)))
      throw new ConflictException('A model in this experiment is not available now.');
    // A second click may have resumed it while the models were being checked.
    const latest = this.get(id);
    if (busy(latest) || latest.resumedAt?.length !== run.resumedAt?.length) return latest;
    this.requireRoom();
    this.store.resume(id);
    return this.enqueue(id);
  }
  health() {
    if (this.closed) throw new ServiceUnavailableException('Stopping the worker.');
    try {
      this.store.ping();
    } catch {
      throw new ServiceUnavailableException('The database cannot be read.');
    }
    return { status: 'ok', running: Boolean(this.active), waiting: this.waiting.length };
  }
  private requireRoom() {
    if (this.waiting.length >= MAX_WAITING)
      throw new HttpException(
        `The queue is full. Wait for one of the ${MAX_WAITING} waiting experiments to start.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
  }
  private enqueue(id: string) {
    this.waiting.push(id);
    this.next();
    return this.get(id);
  }
  // One experiment runs at a time, in the order they were started.
  private next() {
    if (this.closed || this.active) return;
    const id = this.waiting.shift();
    if (!id) return;
    const controller = new AbortController();
    const done = this.process(id, controller.signal)
      .catch(() => {
        Logger.error('Experiment interrupted. No further calls will be made.', 'Worker');
        try {
          this.store.interrupt(id, 'interrupted');
        } catch {
          // Storage itself failed. The next start marks this run as interrupted.
          Logger.error('Could not save the interruption.', 'Worker');
        }
      })
      .finally(() => {
        this.active = undefined;
        this.next();
      });
    this.active = { id, controller, done };
  }
  cancel(id: string) {
    const run = this.store.interrupt(id, 'cancelled');
    this.waiting = this.waiting.filter((other) => other !== id);
    if (this.active?.id === id) this.active.controller.abort();
    return run;
  }
  async onApplicationShutdown() {
    this.closed = true;
    for (const id of this.waiting.splice(0)) this.store.interrupt(id, 'interrupted');
    if (this.active) {
      this.store.interrupt(this.active.id, 'interrupted');
      this.active.controller.abort();
      await this.active.done;
    }
    this.store.close();
  }
  private async process(id: string, signal: AbortSignal) {
    const run = this.get(id);
    const limit = this.settings.budgetUsd;
    const costs = run.cells.map((c) => chargedCost(run, c));
    let spent = costs.reduce((sum, n) => sum + n, run.replacedUsd ?? 0);
    let largest = Math.max(0, ...costs);
    let failures = 0;
    log('experiment_started', { experiment: id, runs: run.cells.length });
    for (const initial of run.cells) {
      if (signal.aborted) return;
      if (initial.state !== 'queued') continue;
      // Leave room for one more run as costly as the largest so far.
      if (limit !== null && spent + largest > limit) {
        this.store.interrupt(id, 'budget');
        log('experiment_stopped', { experiment: id, reason: 'budget', spentUsd: spent });
        return;
      }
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
      const cost = chargedCost(run, cell);
      spent += cost;
      largest = Math.max(largest, cost);
      log('run_finished', {
        experiment: id,
        run: cell.ordinal,
        outcome: cell.error?.kind ?? (cell.score?.pass ? 'pass' : 'fail'),
        ms: cell.latencyMs,
        costUsd: cost,
      });
      if (failures >= 2) {
        this.store.interrupt(run.id, 'unavailable');
        log('experiment_stopped', { experiment: id, reason: 'unavailable', spentUsd: spent });
        return;
      }
    }
    log('experiment_finished', { experiment: id, spentUsd: spent });
  }
}
