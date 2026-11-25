// LOCAL PREVIEW ONLY. Replaces @forge/bridge outside Jira.
import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';

export async function invoke(name: string, payload?: unknown): Promise<unknown> {
  const response = await fetch('/__preview/invoke', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, payload }),
  });
  return response.json();
}
export const view = {
  theme: {
    enable: async () => {
      const dark = new URLSearchParams(location.search).get('theme') === 'dark';
      await setGlobalTheme({ colorMode: dark ? 'dark' : 'light' });
    },
  },
};
export const rovo = {
  isEnabled: async () => true,
  open: async (payload: unknown) => console.info('preview: would open Rovo', payload),
};
export const router = { open: async (url: string) => console.info('preview: would open', url) };
