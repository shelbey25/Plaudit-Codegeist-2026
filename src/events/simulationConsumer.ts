import { AppError } from '../services/errors';
import { failRun, runBatch, type RunDeps, type SimulationMessage } from '../simulation/runService';

export const MAX_SIMULATION_RETRIES = 3;

export async function consumeSimulationMessage(deps: RunDeps, message: SimulationMessage, retryCount: number): Promise<'done' | 'retry'> {
  try {
    const outcome = await runBatch(deps, message);
    console.log(JSON.stringify({ msg: 'simulation batch', runId: message.runId, from: message.from, outcome }));
    return 'done';
  } catch (error) {
    console.error(JSON.stringify({ msg: 'simulation batch failed', runId: message.runId, from: message.from, retryCount, error: error instanceof Error ? error.name + ': ' + error.message : 'unknown' }));
    if (error instanceof AppError || retryCount >= MAX_SIMULATION_RETRIES) {
      await failRun(deps, message, error);
      return 'done';
    }
    return 'retry';
  }
}
