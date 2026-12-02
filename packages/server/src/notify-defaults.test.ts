import { describe, expect, it } from 'vitest';

import { defaultPrefs } from './notify.js';

describe('what a player gets before touching the switches', () => {
  it('is everything unless the server is told otherwise', () => {
    expect(defaultPrefs(undefined)).toEqual({ turnResolved: true, gameOver: true, reminder: true });
    expect(defaultPrefs('on')).toEqual({ turnResolved: true, gameOver: true, reminder: true });
  });

  it('is nothing with ALERTS_DEFAULT=off, as on the live server', () => {
    const none = { turnResolved: false, gameOver: false, reminder: false };
    expect(defaultPrefs('off')).toEqual(none);
    expect(defaultPrefs(' off ')).toEqual(none);
  });
});
