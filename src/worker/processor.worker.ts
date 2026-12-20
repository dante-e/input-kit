import { runPipelineWithProgress, type PipelinePhase } from '../core/pipeline.ts';
import type { PipelineRequest, PipelineResult } from '../core/types.ts';

export type WorkerRequestMessage = {
  type: 'process';
  request: PipelineRequest;
};

export type WorkerResponseMessage =
  | {
      type: 'progress';
      revision: number;
      phase: PipelinePhase;
      percent: number;
    }
  | {
      type: 'result';
      result: PipelineResult;
    }
  | {
      type: 'error';
      revision: number;
      message: string;
    };

const workerScope = self as unknown as DedicatedWorkerGlobalScope;

function post(message: WorkerResponseMessage): void {
  workerScope.postMessage(message);
}

workerScope.addEventListener('message', (event: MessageEvent<WorkerRequestMessage>) => {
  const data = event.data;
  if (!data || data.type !== 'process') return;

  const { request } = data;
  const { revision } = request;

  try {
    const result = runPipelineWithProgress(request, (phase, percent) => {
      post({ type: 'progress', revision, phase, percent });
    });
    post({ type: 'result', result });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Processing failed';
    post({ type: 'error', revision, message });
  }
});
