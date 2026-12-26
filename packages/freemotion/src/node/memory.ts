import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { freemem, totalmem } from 'node:os';
import { promisify } from 'node:util';


type Memory = {
  readonly total: number;
  readonly available: number;
};

export type MemoryReading = {
  readonly machine: Memory;
  /** What the render can use when it runs in a container with a memory limit. */
  readonly container?: Memory;
};

/**
 * - `enough`: there is more than what should be left free.
 * - `low`: close what can be closed.
 * - `critical`: the machine is about to freeze.
 */
export type MemoryLevel = 'enough' | 'low' | 'critical';

export type MemoryStatus = {
  readonly level: MemoryLevel;
  /** Bytes that can be taken without memory running low, not even when it goes up and down a little. Negative when there are none. */
  readonly spare: number;
};

const GB = 1024 ** 3;
/** Memory left for the rest of the machine: a share of the total, up to a size that is comfortable on any machine. */
const RESERVE_SHARE = 0.15;
const MAX_RESERVE = 4 * GB;
/** How much memory goes up and down by itself, as a share of the one left free. */
const MARGIN_SHARE = 1 / 8;
/** The status is asked for on every frame, and reading the memory more often than this tells nothing new. */
const READING_INTERVAL_MS = 500;
/** Memory can dip for a moment, so it is only critical when it stays there this long. */
const CRITICAL_AFTER_MS = 1000;

/** Bytes that macOS can hand out right away: the free ones and the copies of files on disk, from the output of `vm_stat`. */
export function parseVmStat(output: string): number {
  const read = (pattern: RegExp) => Number(output.match(pattern)?.[1]);
  return (read(/^Pages free:\s+(\d+)/m) + read(/^File-backed pages:\s+(\d+)/m)) * read(/page size of (\d+) bytes/);
}

async function machineAvailableMemory(): Promise<number> {
  // On macOS, `freemem()` leaves out the memory that the system reclaims on demand, which is most of it.
  if (process.platform === 'darwin') {
    const output = await promisify(execFile)('/usr/bin/vm_stat').then(({ stdout }) => stdout, () => '');
    const available = parseVmStat(output);
    if (Number.isFinite(available)) {
      return available;
    }
  }
  return freemem();
}

/** Bytes of cached files that count as used by the container but are handed out on demand, from its `memory.stat`. */
export const parseReclaimable = (memoryStat: string): number => Number(memoryStat.match(/^(?:total_)?inactive_file (\d+)$/m)?.[1] ?? 0);

async function containerMemory(): Promise<Memory | undefined> {
  const total = process.constrainedMemory();
  if (total === 0 || total >= totalmem()) {
    return undefined;
  }
  const readStat = (path: string) => readFile(path, 'utf8');
  const memoryStat = await readStat('/sys/fs/cgroup/memory.stat')
    .catch(() => readStat('/sys/fs/cgroup/memory/memory.stat'))
    .catch(() => '');
  return { total, available: process.availableMemory() + parseReclaimable(memoryStat) };
}

export async function readMemory(): Promise<MemoryReading> {
  const [available, container] = await Promise.all([machineAvailableMemory(), containerMemory()]);
  return { machine: { total: totalmem(), available }, container };
}

const reserveOf = ({ total }: Memory) => Math.min(total * RESERVE_SHARE, MAX_RESERVE);
const isLow = (memory: Memory) => memory.available < reserveOf(memory);
const spareIn = (memory: Memory) => memory.available - reserveOf(memory) * (1 + MARGIN_SHARE);

/** Tells how much room the machine has left, so that a render slows down instead of using up the memory. */
export class MemoryMonitor {
  private status: Promise<MemoryStatus> | null = null;
  private readAt = 0;
  private criticalSince: number | null = null;

  constructor(private readonly read: () => Promise<MemoryReading> = readMemory, private readonly now: () => number = Date.now) {}

  getStatus(): Promise<MemoryStatus> {
    const time = this.now();
    if (!this.status || time - this.readAt >= READING_INTERVAL_MS) {
      this.readAt = time;
      this.status = this.read().then(reading => this.rate(reading));
    }
    return this.status;
  }

  /** The status from a new reading, for after something that takes memory. */
  refreshStatus(): Promise<MemoryStatus> {
    this.status = null;
    return this.getStatus();
  }

  private rate({ machine, container }: MemoryReading): MemoryStatus {
    const memories = container ? [machine, container] : [machine];
    const spare = Math.min(...memories.map(spareIn));
    // Only the machine can be critical: running out of memory in a container ends the container and nothing else.
    if (machine.available < reserveOf(machine) / 4) {
      this.criticalSince ??= this.readAt;
    } else {
      this.criticalSince = null;
    }
    if (this.criticalSince !== null && this.readAt - this.criticalSince >= CRITICAL_AFTER_MS) {
      return { level: 'critical', spare };
    }
    return { level: memories.some(isLow) ? 'low' : 'enough', spare };
  }
}
