import { Sequence } from 'freemotion';
import { use } from 'react';

import { captions } from './captions';


export const Captions = () => use(captions).map((text, i) => <Sequence key={text} name={text} from={i * 30} durationInFrames={30}><div /></Sequence>);
