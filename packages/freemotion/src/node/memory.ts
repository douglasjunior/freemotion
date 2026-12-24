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
 * - `plenty`: there is room to open another tab.
 * - `enough`: keep what is running.
 * - `low`: close what can be closed.
 * - `critical`: the machine is about to freeze.
 */
export type MemoryLevel = 'plenty' | 'enough' | 'low' | 'critical';

const GB = 1024 ** 3;
/** Memory left for the rest of the machine: a share of the total, up to a size that is comfortable on any machine. */
const RESERVE_SHARE = 0.15;
const MAX_RESERVE = 4 * GB;
/** The level is asked for on every frame, and reading the memory more often than this tells nothing new. */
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

/** How many times the memory available covers what should be left free. */
const roomIn = ({ total, available }: Memory) => available / Math.min(total * RESERVE_SHARE, MAX_RESERVE);

/** Tells how much room the machine has left, so that a render slows down instead of using up the memory. */
export class MemoryMonitor {
  private level: Promise<MemoryLevel> | null = null;
  private readAt = 0;
  private criticalSince: number | null = null;

  constructor(private readonly read: () => Promise<MemoryReading> = readMemory, private readonly now: () => number = Date.now) {}

  getLevel(): Promise<MemoryLevel> {
    const time = this.now();
    if (!this.level || time - this.readAt >= READING_INTERVAL_MS) {
      this.readAt = time;
      this.level = this.read().then(reading => this.classify(reading));
    }
    return this.level;
  }

  private classify({ machine, container }: MemoryReading): MemoryLevel {
    // Only the machine can be critical: running out of memory in a container ends the container and nothing else.
    if (roomIn(machine) < 0.25) {
      this.criticalSince ??= this.readAt;
    } else {
      this.criticalSince = null;
    }
    if (this.criticalSince !== null && this.readAt - this.criticalSince >= CRITICAL_AFTER_MS) {
      return 'critical';
    }

    const room = Math.min(roomIn(machine), container ? roomIn(container) : Infinity);
    if (room < 1) {
      return 'low';
    }
    return room < 1.5 ? 'enough' : 'plenty';
  }
}
