import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { act, create } from 'react-test-renderer';

import { resetEnvironment, setEnvironment } from './environment.js';
import { useCurrentFrame, useFrameState, useVideoConfig } from './frame.js';
import { Sequence, Series } from './sequence.js';
import { Stage } from './stage.js';
import { getTimelineSnapshot, TimelineContext, type TimelineEntry } from './timeline-registry.js';


const config = { fps: 30, width: 320, height: 180, durationInFrames: 100 };

const Probe = ({ name }: { readonly name: string }) => {
  const frame = useCurrentFrame();
  const { durationInFrames } = useVideoConfig();
  return <i>{`${name}@${frame}/${durationInFrames}`}</i>;
};

const draw = (frame: number, children: ReactNode) => renderToStaticMarkup(<Stage config={config} frame={frame}>{children}</Stage>);
const probes = (html: string) => [...html.matchAll(/<i>([^<]+)<\/i>/g)].map(match => match[1]);

describe('Stage', () => {
  it('draws at native size with border-box scoped to the stage', () => {
    const html = draw(0, null);
    expect(html).toContain('width:320px;height:180px');
    expect(html).toContain('[data-freemotion-stage] *');
  });
});

describe('Sequence', () => {
  it('shifts time for its children', () => {
    const tree = <Sequence from={10}><Probe name="a" /></Sequence>;
    expect(probes(draw(10, tree))).toEqual(['a@0/100']);
    expect(probes(draw(25, tree))).toEqual(['a@15/100']);
  });

  it('unmounts outside its window', () => {
    const tree = <Sequence from={10} durationInFrames={5}><Probe name="a" /></Sequence>;
    expect(probes(draw(9, tree))).toEqual([]);
    expect(probes(draw(14, tree))).toEqual(['a@4/100']);
    expect(probes(draw(15, tree))).toEqual([]);
  });

  it('nests', () => {
    const tree = (
      <Sequence from={10}>
        <Sequence from={5}><Probe name="inner" /></Sequence>
      </Sequence>
    );
    expect(probes(draw(20, tree))).toEqual(['inner@5/100']);
  });

  it('wraps in an absolute fill unless layout is none', () => {
    expect(draw(0, <Sequence><b /></Sequence>)).toContain('position:absolute');
    expect(draw(0, <Sequence layout="none"><b /></Sequence>)).not.toContain('position:absolute');
  });

  it('rejects invalid timing', () => {
    expect(() => draw(0, <Sequence from={Number.NaN} />)).toThrow(/"from"/);
    expect(() => draw(0, <Sequence durationInFrames={0} />)).toThrow(/positive/);
  });

  describe('premountFor', () => {
    const PremountProbe = () => {
      const frame = useCurrentFrame();
      const { frozen, premounting } = useFrameState();
      return <span data-frame={frame} data-frozen={String(frozen)} data-premounting={String(premounting)} />;
    };

    afterEach(() => {
      resetEnvironment();
    });

    it('premounts hidden with frame 0 frozen when local frame is within -premountFor', () => {
      // from 20, premountFor 10:
      // frame 15 gives local frame -5
      const tree = (
        <Sequence from={20} durationInFrames={30} premountFor={10}>
          <PremountProbe />
        </Sequence>
      );

      const html = draw(15, tree);
      expect(html).toContain('visibility:hidden');
      expect(html).toContain('data-frame="0"');
      expect(html).toContain('data-frozen="true"');
      expect(html).toContain('data-premounting="true"');
    });

    it('does not mount when local frame is before -premountFor', () => {
      // frame 9 gives local frame -11 (before -premountFor 10)
      const tree = (
        <Sequence from={20} durationInFrames={30} premountFor={10}>
          <PremountProbe />
        </Sequence>
      );

      const html = draw(9, tree);
      expect(html).not.toContain('data-frame');
    });

    it('does not premount during render mode', () => {
      setEnvironment({ isRendering: true, isPlayer: false });
      const tree = (
        <Sequence from={20} durationInFrames={30} premountFor={10}>
          <PremountProbe />
        </Sequence>
      );

      const html = draw(15, tree);
      expect(html).not.toContain('data-frame');
    });
  });
});

describe('Series', () => {
  const tree = (
    <Series>
      <Series.Sequence durationInFrames={10}><Probe name="a" /></Series.Sequence>
      <Series.Sequence durationInFrames={20}><Probe name="b" /></Series.Sequence>
      <Series.Sequence durationInFrames={10} offset={-5}><Probe name="c" /></Series.Sequence>
    </Series>
  );

  it('plays items one after the other', () => {
    expect(probes(draw(0, tree))).toEqual(['a@0/100']);
    expect(probes(draw(10, tree))).toEqual(['b@0/100']);
    expect(probes(draw(24, tree))).toEqual(['b@14/100']);
  });

  it('overlaps with a negative offset', () => {
    expect(probes(draw(25, tree))).toEqual(['b@15/100', 'c@0/100']);
    expect(probes(draw(34, tree))).toEqual(['c@9/100']);
  });

  it('only accepts Series.Sequence children', () => {
    expect(() => draw(0, <Series><div /></Series>)).toThrow(/only accepts/);
  });

  it('only allows an infinite duration on the last item', () => {
    const invalid = (
      <Series>
        <Series.Sequence durationInFrames={Infinity}><b /></Series.Sequence>
        <Series.Sequence durationInFrames={10}><b /></Series.Sequence>
      </Series>
    );
    expect(() => draw(0, invalid)).toThrow(/only the last/);
  });
});

describe('useCurrentFrame', () => {
  it('explains where it can be used', () => {
    expect(() => renderToStaticMarkup(<Probe name="x" />)).toThrow(/inside a <Stage>/);
  });
});


describe('studio timeline registration', () => {
  it('registers absolute nested and series offsets, then removes them', async () => {
    setEnvironment({ isStudio: true });
    let root: ReturnType<typeof create>;
    try {
      await act(() => {
        root = create(
          <Stage config={config} frame={12}>
            <Sequence name="parent" from={5}>
              <Series><Series.Sequence name="first" durationInFrames={3} /><Series.Sequence name="second" durationInFrames={10} /></Series>
            </Sequence>
          </Stage>,
        );
      });
      expect(getTimelineSnapshot()).toEqual(expect.arrayContaining([
        expect.objectContaining({ name: 'parent', from: 5, depth: 0 }),
        expect.objectContaining({ name: 'first', from: 5, depth: 1 }),
        expect.objectContaining({ name: 'second', from: 8, depth: 1 }),
      ]));
      await act(() => {
        root.unmount();
      });
      expect(getTimelineSnapshot()).toEqual([]);
    } finally {
      resetEnvironment();
    }
  });

  it('does not register outside Studio or without a name', async () => {
    for (const isStudio of [false, true]) {
      setEnvironment({ isStudio });
      let root: ReturnType<typeof create>;
      await act(() => {
        root = create(<Stage config={config} frame={0}><Sequence {...(!isStudio ? { name: 'hidden' } : {})} /></Stage>);
      });
      expect(getTimelineSnapshot()).toEqual([]);
      await act(() => {
        root.unmount();
      });
    }
    resetEnvironment();
  });
});

describe('Sequence while the Studio looks for sequences', () => {
  const discover = (children: ReactNode) => {
    const entries: TimelineEntry[] = [];
    draw(0, <TimelineContext value={{ depth: 0, from: 0, to: 100, discover: entry => entries.push(entry) }}>{children}</TimelineContext>);
    return entries.map(({ id: _id, ...entry }) => entry);
  };

  it('reports the nested ones wherever they are', () => {
    expect(discover(
      <Sequence name="scene" track="scene" from={40} durationInFrames={20}>
        <Sequence from={5}><Sequence name="title" track="text" from={1} durationInFrames={3}><div /></Sequence></Sequence>
      </Sequence>,
    )).toEqual([
      { name: 'scene', track: 'scene', from: 40, to: 60, depth: 0 },
      { name: 'title', track: 'text', from: 46, to: 49, depth: 2 },
    ]);
  });

  it('reports only the frames that are shown', () => {
    expect(discover(
      <>
        <Sequence name="early" from={-10} durationInFrames={20}><div /></Sequence>
        <Sequence name="parent" from={80}>
          <Sequence name="long" from={10} durationInFrames={500}><div /></Sequence>
          <Sequence name="never" from={20}><div /></Sequence>
        </Sequence>
      </>,
    )).toEqual([
      { name: 'early', track: undefined, from: 0, to: 10, depth: 0 },
      { name: 'parent', track: undefined, from: 80, to: 100, depth: 0 },
      { name: 'long', track: undefined, from: 90, to: 100, depth: 1 },
    ]);
  });
});
