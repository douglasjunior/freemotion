/** A WAV file with a single silent sample. */
const SILENCE = 'data:audio/wav;base64,UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==';

/** Browsers block sound until the person uses the page, and the only way to know is to play something. */
export async function isAudioBlocked(): Promise<boolean> {
  try {
    await new Audio(SILENCE).play();
    return false;
  } catch (error) {
    return error instanceof DOMException && error.name === 'NotAllowedError';
  }
}
