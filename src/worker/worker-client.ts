import { runPipeline, type PipelinePhase } from '../core/pipeline.ts';
import type { PipelineRequest, PipelineResult } from '../core/types.ts';
import type { WorkerRequestMessage, WorkerResponseMessage } from './processor.worker.ts';

export interface PipelineProgress {
  revision: number;
  phase: PipelinePhase;
  percent: number;
}

export interface PipelineWorkerClientOptions {
  /** Inputs smaller than this byte estimate run synchronously for instant feedback (default 64 KiB) */
  syncThresholdBytes?: number;
  /** Always dispatch to the Web Worker when available (useful for testing) */
  forceWorker?: boolean;
  onProgress?: (progress: PipelineProgress) => void;
}

export interface PipelineWorkerCallbacks {
  onProgress?: (progress: PipelineProgress) => void;
  onResult?: (result: PipelineResult) => void;
  onError?: (revision: number, message: string) => void;
}

interface PendingEntry {
  revision: number;
  resolve?: (result: PipelineResult | null) => void;
  reject?: (err: Error) => void;
  callbacks?: PipelineWorkerCallbacks;
}

const DEFAULT_SYNC_THRESHOLD_BYTES = 64 * 1024;

function estimateActiveInputBytes(request: PipelineRequest): number {
  let total = 0;
  for (let i = 0; i < request.sources.length; i++) {
    const s = request.sources[i]!;
    if (!s.excluded) {
      total += s.content.length;
    }
  }
  return total;
}

export class PipelineWorkerClient {
  private readonly syncThresholdBytes: number;
  private readonly forceWorker: boolean;
  private readonly onProgress?: (progress: PipelineProgress) => void;

  private worker: Worker | null = null;
  private latestRevision = -1;
  private pending = new Map<number, PendingEntry>();

  constructor(options: PipelineWorkerClientOptions = {}) {
    this.syncThresholdBytes = options.syncThresholdBytes ?? DEFAULT_SYNC_THRESHOLD_BYTES;
    this.forceWorker = options.forceWorker ?? false;
    this.onProgress = options.onProgress;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;

    const worker = new Worker(new URL('./processor.worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.addEventListener('message', (event: MessageEvent<WorkerResponseMessage>) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.type === 'progress') {
        if (msg.revision !== this.latestRevision) return;
        const progress: PipelineProgress = {
          revision: msg.revision,
          phase: msg.phase,
          percent: msg.percent,
        };
        const entry = this.pending.get(msg.revision);
        this.onProgress?.(progress);
        entry?.callbacks?.onProgress?.(progress);
        return;
      }

      if (msg.type === 'result') {
        const rev = msg.result.revision;
        const entry = this.pending.get(rev);
        this.pending.delete(rev);

        if (rev !== this.latestRevision) {
          entry?.resolve?.(null);
          return;
        }
        entry?.callbacks?.onResult?.(msg.result);
        entry?.resolve?.(msg.result);
        return;
      }

      if (msg.type === 'error') {
        const rev = msg.revision;
        const entry = this.pending.get(rev);
        this.pending.delete(rev);

        if (rev !== this.latestRevision) {
          entry?.resolve?.(null);
          return;
        }
        entry?.callbacks?.onError?.(rev, msg.message);
        entry?.reject?.(new Error(msg.message));
      }
    });

    worker.addEventListener('error', (event: ErrorEvent) => {
      const message = event.message || 'Worker encountered an unexpected error';
      const activeRev = this.latestRevision;
      const activeEntry = this.pending.get(activeRev);
      this.pending.delete(activeRev);
      this.resolveAllPendingAsStale(activeRev);
      this.terminateWorkerOnly();
      activeEntry?.callbacks?.onError?.(activeRev, message);
      activeEntry?.reject?.(new Error(message));
    });

    this.worker = worker;
    return worker;
  }

  private resolveAllPendingAsStale(exceptRevision?: number): void {
    for (const [rev, entry] of this.pending) {
      if (rev !== exceptRevision) {
        entry.resolve?.(null);
        this.pending.delete(rev);
      }
    }
  }

  private terminateWorkerOnly(): void {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
  }

  process(request: PipelineRequest): Promise<PipelineResult | null>;
  process(request: PipelineRequest, callbacks: PipelineWorkerCallbacks): void;
  process(
    request: PipelineRequest,
    callbacks?: PipelineWorkerCallbacks,
  ): Promise<PipelineResult | null> | void {
    this.latestRevision = request.revision;
    // Supersede any older in-flight worker requests immediately
    this.resolveAllPendingAsStale(request.revision);

    const canUseWorker = typeof Worker !== 'undefined';
    const approxBytes = estimateActiveInputBytes(request);

    if (!canUseWorker || (!this.forceWorker && approxBytes < this.syncThresholdBytes)) {
      try {
        const result = runPipeline(request);
        if (request.revision !== this.latestRevision) {
          return callbacks ? undefined : Promise.resolve(null);
        }
        if (callbacks) {
          callbacks.onResult?.(result);
          return;
        }
        return Promise.resolve(result);
      } catch (err) {
        const error = err instanceof Error ? err : new Error('Processing failed');
        if (callbacks) {
          callbacks.onError?.(request.revision, error.message);
          return;
        }
        return Promise.reject(error);
      }
    }

    const worker = this.ensureWorker();
    const message: WorkerRequestMessage = {
      type: 'process',
      request,
    };

    if (callbacks) {
      this.pending.set(request.revision, {
        revision: request.revision,
        callbacks,
      });
      worker.postMessage(message);
      return;
    }

    return new Promise<PipelineResult | null>((resolve, reject) => {
      this.pending.set(request.revision, {
        revision: request.revision,
        resolve,
        reject,
      });
      worker.postMessage(message);
    });
  }

  /**
   * Terminates the active worker and clears all pending references.
   * Called when the user selects Clear to release memory immediately.
   */
  terminateAndReset(): void {
    this.latestRevision = -1;
    this.resolveAllPendingAsStale();
    this.pending.clear();
    this.terminateWorkerOnly();
  }

  dispose(): void {
    this.terminateAndReset();
  }
}
