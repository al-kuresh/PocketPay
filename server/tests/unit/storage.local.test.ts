import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalStorage } from '../../src/lib/storage/local';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'pocketpay-storage-'));
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe('LocalStorage', () => {
  it('refuses a key that escapes its folder and writes nothing', async () => {
    const storage = new LocalStorage(root);

    await expect(
      storage.put({
        key: '../escape.webp',
        body: Buffer.from('x'),
        contentType: 'image/webp',
        access: 'PUBLIC',
      }),
    ).rejects.toThrow();

    expect(existsSync(path.join(root, 'escape.webp'))).toBe(false);
  });

  it('deletes a stored file, and deleting a missing one is fine', async () => {
    const storage = new LocalStorage(root);
    const o = { key: 'profile/u/a.webp', body: Buffer.from('x'), contentType: 'image/webp', access: 'PUBLIC' } as const;
    await storage.put(o);

    await storage.delete(o.key, 'PUBLIC');

    expect(existsSync(path.join(root, 'public', o.key))).toBe(false);
    await expect(storage.delete(o.key, 'PUBLIC')).resolves.toBeUndefined();
  });

  it('serves public files under /uploads/', () => {
    expect(new LocalStorage(root).publicUrl('profile/u/a.webp')).toBe('/uploads/profile/u/a.webp');
  });
});
