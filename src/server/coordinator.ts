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
import {
  DailyLimitReached,
  DatabaseError,
  isBusy,
  requireBudget,
  type Claim,
  type Reserve,
  type Store,
} from './store.js';
import type { Inference } from './hermes.js';
import { EngineError } from './model-boundary.js';
import { ModelChecks } from './check.js';
import { log } from './log.js';
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';

/** What a run may cost before anything is known about it: one call that reports no tokens. */
const unknownCost = (run: Experiment, cell: Cell) =>
  chargedCost(run, {
    ...cell,
    state: 'error',
    startedAt: now(),
    trace: null,
    error: { kind: 'interrupted', message: '' },
  });

interface Active {
  claim: Claim;
  controller: AbortController;
  /** Fires if the lease was not renewed in time, so a cut-off server stops spending. */
  watchdog?: NodeJS.Timeout;
  done: Promise<void>;
}

/** Skips a call while the previous one is still going, and never throws. */
function once(work: () => Promise<void>) {
  let busy = false;
  return () => {
    if (busy) return;
    busy = true;
    void work()
      .catch(() => Logger.error('Could not reach the queue. Trying again soon.', 'Worker'))
      .finally(() => (busy = false));
  };
}

export class Coordinator {
  private readonly active = new Set<Active>();
  private filling: Promise<void> = Promise.resolve();
  private readonly timers: NodeJS.Timeout[] = [];
  private closed = false;
  private readonly checks: ModelChecks;
  constructor(
    private readonly settings: Settings,
    private readonly store: Store,
    private readonly runner: Inference,
  ) {
    this.checks = new ModelChecks(settings);
    if (store.leaseMs === null) return;
    // Other servers share this queue, so look for work, lost servers and lost claims.
    const every = store.leaseMs / 15;
    this.timers.push(
      setInterval(
        once(() => this.renew()),
        every,
      ),
      setInterval(
        once(() => this.look()),
        every,
      ),
    );
    void this.fill();
  }
  async library(): Promise<Library> {
    const health = await this.settings.health();
    return { health, sample: this.settings.sample, experiments: await this.store.list() };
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
    let prior = await this.store.findRequest(key, hash);
    if (prior) return prior;
    if (request.mode === 'rescore') {
      const source = await this.get(request.sourceId!);
      let run: Experiment;
      try {
        run = rescore(source, request.spec);
      } catch (e) {
        throw new BadRequestException(e instanceof Error ? e.message : 'Invalid source.');
      }
      return this.store.insert(run, key, hash);
    }
    const health = await this.settings.health();
    if (this.closed) throw new ServiceUnavailableException('Stopping the worker.');
    prior = await this.store.findRequest(key, hash);
    if (prior) return prior;
    if (!health.ready) throw new ServiceUnavailableException(health.reason);
    const { spec } = request;
    if (![spec.baseline, spec.candidate].every((a) => health.enabledModels.includes(a.model)))
      throw new BadRequestException('Select an available model for each configuration.');
    const run = newExperiment(spec, health.runtime);
    await this.requireDailyBudget(run);
    const saved = await this.store.insert(run, key, hash);
    await this.fill();
    return this.get(saved.id);
  }
  /** Continues a stopped experiment. Never automatic, because it can spend money. */
  async resume(id: string) {
    const run = await this.get(id);
    if (isBusy(run)) return run;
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
    await this.requireDailyBudget(run);
    // A second click may have resumed it while the models were being checked.
    await this.store.resume(id, run.resumedAt?.length ?? 0);
    await this.fill();
    return this.get(id);
  }
  /** Says no at once, instead of queueing an experiment that cannot start today. */
  private async requireDailyBudget(run: Experiment) {
    const dailyUsd = this.settings.dailyBudgetUsd;
    if (dailyUsd === null) return;
    const usd = Math.max(...run.cells.map((cell) => unknownCost(run, cell)));
    try {
      requireBudget(await this.store.spentToday(), { usd, dailyUsd });
    } catch (e) {
      if (!(e instanceof DailyLimitReached)) throw e;
      throw new HttpException(
        `Today's spending limit of $${dailyUsd.toFixed(2)} for all experiments is used up. ` +
          'It starts again at 00:00 UTC. To continue sooner, raise EVAL_DAILY_BUDGET_USD and restart.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
  /** Checks that one model answers. Refused while this server runs an experiment. */
  check(body: unknown) {
    if (this.closed) throw new ServiceUnavailableException('Stopping the worker.');
    if (this.active.size)
      throw new ConflictException('An experiment is running. Check the model when it is done.');
    return this.checks.run(body);
  }
  async health() {
    if (this.closed) throw new ServiceUnavailableException('Stopping the worker.');
    try {
      const waiting = await this.store.waiting();
      return { status: 'ok', running: this.active.size > 0, waiting };
    } catch {
      throw new ServiceUnavailableException('The database cannot be read.');
    }
  }
  /** Takes waiting experiments, oldest first, while this server has room for one more. */
  private fill() {
    this.filling = this.filling
      .then(async () => {
        while (!this.closed && this.active.size < this.settings.workers) {
          const asked = performance.now();
          const claim = await this.store.claim();
          if (!claim) return;
          if (this.closed) return await this.store.release(claim);
          this.run(claim, asked);
        }
      })
      .catch(() => Logger.error('Could not take the next experiment.', 'Worker'));
    return this.filling;
  }
  private run(claim: Claim, asked: number) {
    const controller = new AbortController();
    const entry: Active = { claim, controller, done: Promise.resolve() };
    this.active.add(entry);
    this.checks.stop();
    this.guard(entry, asked);
    entry.done = this.process(claim, controller.signal)
      .catch(async () => {
        Logger.error('Experiment interrupted. No further calls will be made.', 'Worker');
        // If storage itself failed, the next start or another server marks this run instead.
        await this.interrupt(claim);
      })
      .finally(() => {
        clearTimeout(entry.watchdog);
        this.active.delete(entry);
        if (!this.closed) void this.fill();
      });
  }
  /** Counts from before the question was sent, so this server always gives up first. */
  private guard(entry: Active, asked: number) {
    if (this.store.leaseMs === null) return;
    clearTimeout(entry.watchdog);
    const left = this.store.leaseMs - (performance.now() - asked);
    entry.watchdog = setTimeout(() => entry.controller.abort(), Math.max(0, left));
  }
  private async renew() {
    await Promise.all(
      [...this.active].map(async (entry) => {
        const asked = performance.now();
        // False means cancelled from another server, or taken away after a long silence.
        if (await this.store.renew(entry.claim)) this.guard(entry, asked);
        else entry.controller.abort();
      }),
    );
  }
  private async look() {
    for (const experiment of await this.store.expire())
      log('experiment_stopped', { experiment, reason: 'interrupted', spentUsd: null });
    await this.fill();
  }
  private async interrupt(claim: Claim) {
    try {
      await this.store.stop(claim, 'interrupted');
    } catch {
      Logger.error('Could not save the interruption.', 'Worker');
    }
  }
  async cancel(id: string) {
    const run = await this.store.cancel(id);
    for (const { claim, controller } of this.active) if (claim.id === id) controller.abort();
    return run;
  }
  async onApplicationShutdown() {
    if (this.closed) return;
    this.closed = true;
    this.checks.stop();
    for (const timer of this.timers) clearInterval(timer);
    await this.filling;
    await Promise.all(
      [...this.active].map(async ({ claim, controller, done }) => {
        await this.interrupt(claim);
        controller.abort();
        await done;
      }),
    );
    await this.store.close();
  }
  /** An answer may have cost money, so a short database problem must not lose it. */
  private async save(claim: Claim, cell: Cell, signal: AbortSignal, reserve?: Reserve) {
    for (;;) {
      try {
        return await this.store.transition(claim, cell, reserve);
      } catch (e) {
        if (!(e instanceof DatabaseError) || signal.aborted) throw e;
        await wait(500);
      }
    }
  }
  private async process(claim: Claim, signal: AbortSignal) {
    const { id } = claim;
    const run = await this.get(id);
    // A waiting experiment can outlive the server that accepted it. Half of it, or all of it, on
    // other settings would not be the comparison someone asked for.
    if (digest(run.runtime) !== digest(this.settings.runtime)) {
      await this.store.stop(claim, 'settings');
      log('experiment_stopped', { experiment: id, reason: 'settings', spentUsd: 0 });
      return;
    }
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
        await this.store.stop(claim, 'budget');
        log('experiment_stopped', { experiment: id, reason: 'budget', spentUsd: spent });
        return;
      }
      const task = run.spec.tasks.find((t) => t.id === initial.taskId)!;
      const cell: Cell = { ...initial, state: 'running', startedAt: now() };
      const reserve = {
        usd: Math.max(largest, unknownCost(run, cell)),
        dailyUsd: this.settings.dailyBudgetUsd,
      };
      try {
        if (!(await this.save(claim, cell, signal, reserve))) return;
      } catch (e) {
        if (!(e instanceof DailyLimitReached)) throw e;
        await this.store.stop(claim, 'daily');
        log('experiment_stopped', { experiment: id, reason: 'daily', spentUsd: spent });
        return;
      }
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
      if (!(await this.save(claim, cell, signal))) return;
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
        await this.store.stop(claim, 'unavailable');
        log('experiment_stopped', { experiment: id, reason: 'unavailable', spentUsd: spent });
        return;
      }
    }
    log('experiment_finished', { experiment: id, spentUsd: spent });
  }
}
