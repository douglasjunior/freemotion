import { totalmem } from 'node:os';

import { MemoryMonitor, parseReclaimable, parseVmStat, readMemory, type MemoryReading } from './memory.js';


const GB = 1024 ** 3;

describe('parseVmStat', () => {
  it('adds up the memory macOS can hand out right away', () => {
    expect(parseVmStat(`Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                                    1000.
Pages active:                               5000000.
Pages inactive:                             2000000.
Pages speculative:                               30.
"Translation faults":                   38215202260.
File-backed pages:                              234.
Anonymous pages:                            6000000.
`)).toBe(1234 * 16384);
  });
});

describe('parseReclaimable', () => {
  it('reads the cached files of a container', () => {
    expect(parseReclaimable('anon 500\nfile 900\nactive_file 300\ninactive_file 600\n')).toBe(600);
  });

  it('is zero without them', () => {
    expect(parseReclaimable('')).toBe(0);
  });
});

describe('readMemory', () => {
  it('reads the memory of this machine', async () => {
    const { total, available } = (await readMemory()).machine;
    expect(total).toBe(totalmem());
    expect(available).toBeGreaterThan(0);
    expect(available).toBeLessThan(total);
  });
});

describe('MemoryMonitor', () => {
  /** A monitor asked for the status every 600 ms. */
  const monitorOf = (reading: MemoryReading) => {
    let time = 0;
    return new MemoryMonitor(async () => reading, () => (time += 600));
  };
  const gigabytes = (total: number, available: number) => ({ total: total * GB, available: available * GB });

  it.each([
    { total: 16, available: 8, level: 'enough', spare: 5.3 },
    { total: 16, available: 2.5, level: 'enough', spare: -0.2 },
    { total: 16, available: 2, level: 'low', spare: -0.7 },
    { total: 4, available: 1, level: 'enough', spare: 0.325 },
    { total: 4, available: 0.5, level: 'low', spare: -0.175 },
    { total: 128, available: 7, level: 'enough', spare: 2.5 },
    { total: 128, available: 3.5, level: 'low', spare: -1 },
  ])('calls $available GB of $total GB $level, with $spare GB to spare', async ({ total, available, level, spare }) => {
    const status = await monitorOf({ machine: gigabytes(total, available) }).getStatus();
    expect(status.level).toBe(level);
    expect(status.spare / GB).toBeCloseTo(spare);
  });

  it('goes by the container when it has less room than the machine', async () => {
    const monitor = monitorOf({ machine: gigabytes(64, 32), container: gigabytes(4, 0.5) });
    await expect(monitor.getStatus()).resolves.toMatchObject({ level: 'low' });
  });

  const levelsOverTime = async (monitor: MemoryMonitor) => {
    const levels = [];
    for (let i = 0; i < 3; i++) {
      levels.push((await monitor.getStatus()).level);
    }
    return levels;
  };

  it('calls it critical when almost nothing is left for a while', async () => {
    await expect(levelsOverTime(monitorOf({ machine: gigabytes(16, 0.3) }))).resolves.toEqual(['low', 'low', 'critical']);
  });

  it('never calls it critical for a container, whose limit protects the machine', async () => {
    const monitor = monitorOf({ machine: gigabytes(64, 32), container: gigabytes(4, 0) });
    await expect(levelsOverTime(monitor)).resolves.toEqual(['low', 'low', 'low']);
  });

  it('reads the memory at most twice a second', async () => {
    let time = 0;
    const read = vi.fn(async () => ({ machine: gigabytes(16, 8) }));
    const monitor = new MemoryMonitor(read, () => time);

    await monitor.getStatus();
    time = 499;
    await monitor.getStatus();
    expect(read).toHaveBeenCalledTimes(1);

    time = 500;
    await monitor.getStatus();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('reads the memory again right away when asked to', async () => {
    const readings = [gigabytes(16, 8), gigabytes(16, 2)];
    const monitor = new MemoryMonitor(async () => ({ machine: readings.shift()! }), () => 0);

    await expect(monitor.getStatus()).resolves.toMatchObject({ level: 'enough' });
    await expect(monitor.refreshStatus()).resolves.toMatchObject({ level: 'low' });
    await expect(monitor.getStatus()).resolves.toMatchObject({ level: 'low' });
  });
});
