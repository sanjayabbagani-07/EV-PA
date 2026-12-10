import { redact } from './redact.mjs';

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'timed_out']);

export class RoutineScheduler {
  constructor({ store, engine, now = () => Date.now(), waitUntil, logger = console } = {}) {
    this.store = store;
    this.engine = engine;
    this.now = now;
    this.logger = logger;
    this.waitUntil = waitUntil || ((promise) => promise.catch((error) => {
      this.logger.warn?.('[agent] routine background task failed:', redact(String(error?.message || error)).slice(0, 200));
    }));
    this.timer = null;
  }

  start(intervalMs = 15_000) {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch((error) => {
        this.logger.warn?.('[agent] routine scheduler tick failed:', redact(String(error?.message || error)).slice(0, 200));
      });
    }, intervalMs);
    this.timer.unref?.();
  }

  stop() {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  async tick() {
    await this.store.reconcileRoutineRuns(this.now());
    const routines = await this.store.claimDueRoutines(this.now(), 10);
    for (const routine of routines) {
      const run = routine.runs.at(-1);
      this.waitUntil(this.#execute(routine, run));
    }
    return routines.length;
  }

  async #execute(routine, run) {
    try {
      const task = await this.engine.startTask({
        userId: routine.userId,
        text: routine.text,
        context: { routineId: routine.id, routineName: routine.name },
      });
      await this.store.updateRoutineRun(routine.userId, routine.id, run.id, {
        taskId: task.id,
        status: task.status,
      });
      const currentRoutine = await this.store.getRoutine(routine.id, routine.userId);
      if (!currentRoutine || currentRoutine.status === 'cancelled') {
        await this.engine.cancel(task.id, routine.userId);
        await this.store.updateRoutineRun(routine.userId, routine.id, run.id, {
          status: 'cancelled',
          finishedAt: new Date(this.now()).toISOString(),
        });
        return;
      }
      const result = await this.engine.run(task.id, routine.userId);
      await this.store.updateRoutineRun(routine.userId, routine.id, run.id, {
        status: result.status,
        finishedAt: TERMINAL.has(result.status) ? result.finishedAt || new Date(this.now()).toISOString() : null,
        ...(result.error ? { error: { code: result.error.code, message: result.error.message } } : {}),
      });
    } catch (error) {
      await this.store.updateRoutineRun(routine.userId, routine.id, run.id, {
        status: 'failed',
        finishedAt: new Date(this.now()).toISOString(),
        error: { code: String(error?.code || 'ROUTINE_START_FAILED').slice(0, 80), message: redact(String(error?.message || 'Scheduled task could not start.')).slice(0, 200) },
      });
      this.logger.warn?.('[agent] scheduled routine execution failed:', routine.id, String(error?.code || 'ROUTINE_START_FAILED').slice(0, 80));
    }
  }
}
