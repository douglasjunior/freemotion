import { Audio, Img, Sequence, staticFile, Video } from 'freemotion';
import { useEffect } from 'react';


/** Opens files that don't exist and says when it is mounted, to notice if the Studio does it ahead of time. */
export const Ending = () => {
  useEffect(() => {
    console.log('Ending is mounted');
  }, []);
  return (
    <>
      <Video muted src={staticFile('ending.mp4')} />
      <Img src={staticFile('ending.png')} />
      <Audio src={staticFile('ending.mp3')} />
      <Sequence name="Credits" track="text" from={1}><div /></Sequence>
    </>
  );
};
