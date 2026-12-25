import texts from './captions.json';


/** The captions of the Timeline composition, that arrive when the page gets a `captions` event. */
export const captions = new Promise<readonly string[]>((resolve) => {
  window.addEventListener('captions', () => resolve(texts), { once: true });
});
