import type { PipelinePhase } from '../core/pipeline.ts';
import type { PipelineRequest, PipelineResult } from '../core/types.ts';
import type { WorkerRequestMessage, WorkerResponseMessage } from './processor.worker.ts';

export interface PipelineProgress {
  revision: number;
  phase: PipelinePhase;
  percent: number;
}

export interface PipelineWorkerClientOptions {
  onProgress?: (progress: PipelineProgress) => void;
}

interface PendingEntry {
  request: PipelineRequest;
  resolve: (result: PipelineResult | null) => void;
  reject: (err: Error) => void;
}

/** After an input of this many characters, Clear ends the worker to give its memory back. */
const LARGE_INPUT_LENGTH = 64 * 1024;

/**
 * Runs the pipeline in a worker. Only the worker script holds the rules and the model, so the
 * page downloads them once. It starts with the page, and small pastes then need no requests.
 */
export class PipelineWorkerClient {
  private readonly onProgress?: (progress: PipelineProgress) => void;

  private worker: Worker | null = null;
  private hasAnswered = false;
  /** The worker script cannot load here, so run the pipeline in the page. */
  private runInPage = typeof Worker === 'undefined';
  private hadLargeInput = false;
  private latestRevision = -1;
  private pending = new Map<number, PendingEntry>();

  constructor(options: PipelineWorkerClientOptions = {}) {
    this.onProgress = options.onProgress;
    if (!this.runInPage) this.ensureWorker();
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    const worker = new Worker(new URL('./processor.worker.ts', import.meta.url), {
      type: 'module',
    });
    this.hasAnswered = false;

    worker.addEventListener('message', (event: MessageEvent<WorkerResponseMessage>) => {
      const msg = event.data;
      if (!msg || worker !== this.worker) return;
      this.hasAnswered = true;

      if (msg.type === 'progress') {
        if (msg.revision !== this.latestRevision) return;
        this.onProgress?.({ revision: msg.revision, phase: msg.phase, percent: msg.percent });
        return;
      }

      const revision = msg.type === 'result' ? msg.result.revision : msg.revision;
      const entry = this.pending.get(revision);
      this.pending.delete(revision);
      if (revision !== this.latestRevision) entry?.resolve(null);
      else if (msg.type === 'result') entry?.resolve(msg.result);
      else entry?.reject(new Error(msg.message));
    });

    worker.addEventListener('error', (event: ErrorEvent) => {
      if (worker !== this.worker) return;
      this.terminateWorkerOnly();
      const entry = this.pending.get(this.latestRevision);
      this.pending.delete(this.latestRevision);
      this.resolveAllPendingAsStale();
      if (!this.hasAnswered) {
        this.runInPage = true;
        if (entry) this.processInPage(entry.request).then(entry.resolve, entry.reject);
        return;
      }
      entry?.reject(new Error(event.message || 'Worker encountered an unexpected error'));
    });

    this.worker = worker;
    return worker;
  }

  private async processInPage(request: PipelineRequest): Promise<PipelineResult | null> {
    const { runPipeline } = await import('../core/pipeline.ts');
    return request.revision === this.latestRevision ? runPipeline(request) : null;
  }

  private resolveAllPendingAsStale(): void {
    for (const entry of this.pending.values()) entry.resolve(null);
    this.pending.clear();
  }

  private terminateWorkerOnly(): void {
    this.worker?.terminate();
    this.worker = null;
  }

  /** Resolves with null when a newer request replaces this one. */
  process(request: PipelineRequest): Promise<PipelineResult | null> {
    this.latestRevision = request.revision;
    this.resolveAllPendingAsStale();
    if (this.runInPage) return this.processInPage(request);

    let length = 0;
    for (const source of request.sources) if (!source.excluded) length += source.content.length;
    if (length >= LARGE_INPUT_LENGTH) this.hadLargeInput = true;

    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(request.revision, { request, resolve, reject });
      const message: WorkerRequestMessage = { type: 'process', request };
      worker.postMessage(message);
    });
  }

  /**
   * Forgets all requests. Called when the user selects Clear. Ends a worker that is busy or
   * that read a large input, to release memory immediately.
   */
  terminateAndReset(): void {
    this.latestRevision = -1;
    const isBusy = this.pending.size > 0;
    this.resolveAllPendingAsStale();
    if (!isBusy && !this.hadLargeInput) return;
    this.terminateWorkerOnly();
    this.hadLargeInput = false;
    if (!this.runInPage) this.ensureWorker();
  }
}
