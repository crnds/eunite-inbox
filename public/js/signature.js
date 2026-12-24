// The agent's signature: loaded once, kept until sign-out, saved from Settings.

import { api } from './util.js';

let cached = null;
/** The saved signature, fetched once per session. Rejects when it cannot be read. */
export function loadSignature() {
  cached ??= api('GET', 'signature').then((r) => r.html, (error) => { cached = null; throw error; });
  return cached;
}
export async function saveSignature(html) {
  const result = await api('PUT', 'signature', { html });
  cached = Promise.resolve(result.html);
  return result.html;
}
export const forgetSignature = () => { cached = null; };
/** For the composer: a load that fails is tried again, and rejects only after the fourth time. It never means "no signature". */
export async function loadSignatureSurely() {
  for (let attempt = 0; ; attempt += 1) {
    try { return await loadSignature(); } catch (error) {
      if (attempt === 3) throw error;
      await new Promise((resolve) => setTimeout(resolve, 300 * 2 ** attempt));
    }
  }
}
