/**
 * Tracing lifecycle tests (#1969).
 *
 * Tracing must be opt-in at runtime: importing the module or `server.ts` must
 * not start the SDK or attach signal handlers, and the SDK shutdown must run
 * as a shutdown closer after the scheduler/HTTP drain.
 */

import { NodeSDK } from '@opentelemetry/sdk-node';
import { initTracing, shutdownTracing } from '../../src/tracing';
import { runShutdown, SHUTDOWN_SIGNALS, type Drainable } from '../../src/shutdown';

jest.mock('@opentelemetry/sdk-node', () => ({
  NodeSDK: jest.fn(),
}));

const nodeSdkMock = NodeSDK as unknown as jest.Mock;
const mockStart = jest.fn();
const mockShutdown = jest.fn();
const originalOtelEnabled = process.env.OTEL_ENABLED;

function signalListenerCounts(): number[] {
  return SHUTDOWN_SIGNALS.map((signal) => process.listenerCount(signal));
}

describe('tracing', () => {
  beforeEach(() => {
    delete process.env.OTEL_ENABLED;
    mockStart.mockReset();
    mockShutdown.mockReset();
    mockShutdown.mockResolvedValue(undefined);
    nodeSdkMock.mockReset();
    nodeSdkMock.mockImplementation(() => ({
      start: mockStart,
      shutdown: mockShutdown,
    }));
  });

  afterEach(async () => {
    await shutdownTracing();
  });

  afterAll(() => {
    if (originalOtelEnabled === undefined) {
      delete process.env.OTEL_ENABLED;
    } else {
      process.env.OTEL_ENABLED = originalOtelEnabled;
    }
  });

  it('does not start the SDK or register signal handlers when imported', () => {
    const before = signalListenerCounts();

    jest.isolateModules(() => {
      require('../../src/tracing');
    });

    expect(nodeSdkMock).not.toHaveBeenCalled();
    expect(signalListenerCounts()).toEqual(before);
  });

  it('does not register signal handlers when server.ts is imported', () => {
    const before = signalListenerCounts();

    jest.isolateModules(() => {
      require('../../src/server');
    });

    expect(signalListenerCounts()).toEqual(before);
  });

  it('starts the SDK once and shuts it down idempotently through the returned closer', async () => {
    const before = signalListenerCounts();
    const closer = initTracing();

    expect(nodeSdkMock).toHaveBeenCalledTimes(1);
    expect(mockStart).toHaveBeenCalledTimes(1);
    expect(signalListenerCounts()).toEqual(before);

    await closer();
    expect(mockShutdown).toHaveBeenCalledTimes(1);

    await closer();
    expect(mockShutdown).toHaveBeenCalledTimes(1);
  });

  it('does not start the SDK when OTEL_ENABLED is false', async () => {
    process.env.OTEL_ENABLED = 'false';

    const closer = initTracing();

    expect(nodeSdkMock).not.toHaveBeenCalled();
    await expect(closer()).resolves.toBeUndefined();
  });

  it('flushes telemetry after the scheduler drain finishes', async () => {
    const order: string[] = [];
    const closer = initTracing();
    mockShutdown.mockImplementation(async () => {
      order.push('telemetry:flush');
    });

    const scheduler: Drainable = {
      drain: jest.fn(async () => {
        order.push('scheduler:start');
        await new Promise((resolve) => setTimeout(resolve, 10));
        order.push('scheduler:end');
        return true;
      }),
    };

    await expect(
      runShutdown({
        drainables: [scheduler],
        closers: [closer],
        timeoutMs: 1000,
        log: () => {},
      })
    ).resolves.toBe(true);

    expect(order).toEqual(['scheduler:start', 'scheduler:end', 'telemetry:flush']);
  });
});
