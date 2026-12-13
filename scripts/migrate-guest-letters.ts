import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Database } from 'bun:sqlite';
import { createClient } from '@libsql/client/web';
import { get, put } from '@vercel/blob';

interface Letter {
  id: string;
  created: number;
  payload: string;
  mime: string;
  photo: Uint8Array;
}

const [, , snapshot, destinationHost] = process.argv;
const { TURSO_DATABASE_URL: url, TURSO_AUTH_TOKEN: authToken, BLOB_READ_WRITE_TOKEN: blobToken } = Bun.env;
assert(snapshot && destinationHost && url && authToken && blobToken,
  'Provide a SQLite backup path, destination hostname and the destination credentials.');
assert.equal(new URL(url).hostname, destinationHost, 'Unexpected Turso destination.');

const source = new Database(snapshot, { readonly: true });
const letters = source.query<Letter, []>('SELECT id, created, payload, mime, photo FROM guest_submissions').all();
const deleted = source.query<{ id: string }, []>('SELECT id FROM guest_deleted_submissions').all();
source.close();

const db = createClient({ url, authToken, fetch });
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const find = (id: string) => db.execute({
  sql: `SELECT id, created, payload, mime, length(photo) AS inline_bytes, pathname
    FROM guest_submissions LEFT JOIN guest_photo_blobs USING (id) WHERE id = ?`,
  args: [id],
});

try {
  for (const { id } of deleted) {
    assert.equal((await find(id)).rows.length, 0, 'A deleted source letter conflicts with a destination letter.');
  }
  if (deleted.length > 0) {
    await db.batch(deleted.map(({ id }) => ({ sql: 'INSERT OR IGNORE INTO guest_deleted_submissions (id) VALUES (?)', args: [id] })), 'write');
  }

  let uploaded = 0;
  for (const letter of letters) {
    const { id, created, payload, mime, photo } = letter;
    assert.match(id, /^[a-f0-9]{36}$/);
    assert(photo.byteLength > 0);
    const digest = hash(photo);
    const pathname = `guest-letters/${id}/import-${digest}`;
    const existing = (await find(id)).rows[0];
    const sameMetadata = (row: typeof existing) => row?.created === created && row.payload === payload && row.mime === mime
      && row.inline_bytes === 0 && row.pathname === pathname;
    if (existing) {
      assert(sameMetadata(existing), 'An existing destination letter differs from the backup.');
    } else {
      const tombstone = await db.execute({ sql: 'SELECT id FROM guest_deleted_submissions WHERE id = ?', args: [id] });
      assert.equal(tombstone.rows.length, 0, 'The letter was already deleted at the destination.');
      const previous = await get(pathname, { access: 'private', token: blobToken, useCache: false });
      if (previous?.statusCode === 200) {
        const content = new Uint8Array(await new Response(previous.stream).arrayBuffer());
        assert.equal(hash(content), digest, 'An existing Blob differs from the backup.');
      } else {
        await put(pathname, Buffer.from(photo), { access: 'private', token: blobToken, contentType: mime, addRandomSuffix: false });
      }
      await db.batch([
        { sql: 'INSERT INTO guest_submissions (id, created, payload, mime, photo) VALUES (?, ?, ?, ?, ?)',
          args: [id, created, payload, mime, new Uint8Array(0)] },
        { sql: 'INSERT INTO guest_photo_blobs (id, pathname) VALUES (?, ?)', args: [id, pathname] },
      ], 'write');
      uploaded++;
    }

    const copied = (await find(id)).rows[0];
    assert(sameMetadata(copied), 'Destination metadata differs from the backup.');
    const blob = await get(pathname, { access: 'private', token: blobToken, useCache: false });
    assert(blob?.statusCode === 200, 'Missing private photo.');
    const bytes = new Uint8Array(await new Response(blob.stream).arrayBuffer());
    assert.equal(hash(bytes), digest, 'Destination photo differs from the backup.');
  }
  console.log(`Verified ${letters.length} guest letters and photos, ${uploaded} newly imported. Preserved ${deleted.length} deletion markers.`);
} finally {
  db.close();
}
