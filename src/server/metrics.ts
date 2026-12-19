import { monitorEventLoopDelay } from 'node:perf_hooks';
import type { Runtime } from './runtime.ts';

// Only aggregate counters are retained. Message contents, names and addresses
// are never included in samples.
export class Metrics {
  /** WebSocket connections accepted and refused. */
  accepted = 0;
  rejected = 0;
  /** Connections closed for bad input, and unexpected failures. */
  protocolErrors = 0;
  failures = 0;
  /** Messages and bytes in each direction. */
  inbound = 0;
  outbound = 0;
  inboundBytes = 0;
  outboundBytes = 0;
  /** Connections dropped because they stopped reading. */
  slowReaders = 0;
  private interval?: NodeJS.Timeout;
  private stopDelay?: () => void;
  start(server: Runtime, seconds: number) {
    if (!seconds) return;
    const delay = monitorEventLoopDelay({ resolution: 20 });
    delay.enable();
    this.stopDelay = () => delay.disable();
    this.interval = setInterval(() => {
      console.info(
        JSON.stringify({
          event: 'server-metrics',
          at: new Date().toISOString(),
          ...server.snapshot(),
          loopP99Ms: delay.percentile(99) / 1e6,
        }),
      );
      delay.reset();
    }, seconds * 1000);
    this.interval.unref();
  }
  snapshot() {
    const {
      accepted,
      rejected,
      protocolErrors,
      failures,
      inbound,
      outbound,
      inboundBytes,
      outboundBytes,
      slowReaders,
    } = this;
    return {
      accepted,
      rejected,
      protocolErrors,
      failures,
      inbound,
      outbound,
      inboundBytes,
      outboundBytes,
      slowReaders,
    };
  }
  stop() {
    clearInterval(this.interval);
    this.stopDelay?.();
  }
}
