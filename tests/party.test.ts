import { expect, test } from 'bun:test';

Bun.env.PARTY_DB = ':memory:';
Bun.env.PARTY_HOST_KEY = '';
const { handle } = await import('../src/server/api.rk');

async function request(path: string, method = 'GET', token = '', data?: object, expected = 200) {
  const response = await handle(new Request(`http://localhost:8080/api${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: data === undefined ? undefined : JSON.stringify(data),
  }));
  const result = await response.json();
  expect([response.status, result.error]).toEqual([expected, expected >= 400 ? expect.any(String) : undefined]);
  return result;
}

test('one room plays all three games, including a music tiebreak', async () => {
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;

  try {
    const host = await request('/rooms', 'POST', '', {}, 201);
    const base = `/rooms/${host.room}`;
    const get = (token: string) => request(`${base}/state`, 'GET', token);
    const act = (token: string, data: object, status = 200) => request(`${base}/action`, 'POST', token, data, status);
    async function advance() {
      const { phase, roundId } = await get(host.token);
      return act(host.token, { action: 'advance', phase, roundId });
    }

    const lobby = await get(host.token);
    const tv = lobby.connect.screenToken;
    expect((await get(tv)).connect).toEqual({ invite: lobby.connect.invite, screenToken: '' });
    expect((await get(tv)).settings).toBeNull();
    await act(tv, { action: 'advance', phase: 'lobby', roundId: 0 }, 400);
    const [oleg, vera, max] = await Promise.all(['Олег', 'Вера', 'Макс'].map(name =>
      request(`${base}/join`, 'POST', '', { name, invite: lobby.connect.invite }, 201),
    ));
    expect((await get(host.token)).players).toHaveLength(3);
    await act(oleg.token, { action: 'fact', fact: 'Олег испёк торт' });
    await act(vera.token, { action: 'fact', fact: 'Вера украсила ёлку' });

    const uploaded = await handle(new Request(`http://localhost:8080/api${base}/media`, {
      method: 'POST', headers: { authorization: `Bearer ${host.token}`, 'content-type': 'image/jpeg' },
      body: Bun.file('src/client/assets/album.jpg'),
    }));
    expect(uploaded.status).toBe(201);
    const { id: media } = await uploaded.json() as { id: string };
    const photo = { ...lobby.settings.photos[0], media };
    await act(host.token, { action: 'settings', tracks: [lobby.settings.tracks[0]], photos: [photo] });

    let state = await advance();
    expect(state.transition.to).toBe(0);
    const linked = await get(oleg.token);
    await act(oleg.token, { action: 'answer', roundId: linked.roundId, option: linked.own.id }, 400);
    now = state.transition.end + 1;

    for (let index = 0; index < 2; index++) {
      state = await advance();
      const author = state.players.find((player: { name: string }) => state.prompt.startsWith(player.name));
      for (const player of [oleg, vera, max]) {
        await act(player.token, { action: 'answer', roundId: state.roundId, option: author.id });
      }
      expect((await get(tv)).reveal).toBeNull();
      await advance();
      const revealed = await advance();
      expect(revealed.reveal.correctCount).toBe(2);
      expect((await get(max.token)).reveal.own).toBe(1);
      expect((await get(tv)).reveal.heading).toBe(author.name);
      await advance();
    }

    state = await advance();
    expect(state.transition.to).toBe(1);
    now = state.transition.end + 1;
    state = await advance();
    expect(state.phase).toBe('listening');
    now = state.deadline + 1;
    const music = await get(oleg.token);
    expect(music.phase).toBe('open');
    expect((await get(tv)).grading).toBeNull();
    await act(max.token, { action: 'answer', roundId: music.roundId, title: 'Песня', artist: '' }, 400);
    for (const player of [oleg, vera]) {
      await act(player.token, { action: 'answer', roundId: music.roundId, title: 'Снег на проводах', artist: '' });
    }
    await advance();
    for (const team of [0, 1]) await act(host.token, { action: 'grade', roundId: music.roundId, team, title: true, artist: false });
    expect((await advance()).teams).toEqual([1, 1]);
    await advance();
    await act(host.token, { action: 'tiebreak' });
    state = await advance();
    expect(state).toMatchObject({ tiebreak: true, phase: 'open' });
    await act(oleg.token, { action: 'answer', roundId: state.roundId, title: 'Запасная мелодия' });
    await advance();
    await act(host.token, { action: 'grade', roundId: state.roundId, team: 0, title: true, artist: true });
    expect((await advance()).teams).toEqual([2, 1]);
    await advance();

    state = await advance();
    now = state.transition.end + 1;
    state = await advance();
    expect(state.game).toBe(2);
    expect((await get(tv)).media).toBe(media);
    const asset = await handle(new Request(`http://localhost:8080/api/media/${media}`));
    expect(asset.headers.get('content-type')).toBe('image/jpeg');
    await act(max.token, { action: 'answer', roundId: state.roundId, option: '1' });
    await act(max.token, { action: 'answer', roundId: state.roundId, option: '0' });
    expect((await get(max.token)).ownAnswer.option).toBe('1');
    await advance();
    expect((await advance()).reveal.heading).toBe(photo.options[1]);
    expect((await get(max.token)).reveal.own).toBe(1);
    await advance();
    expect((await advance()).phase).toBe('finished');
  } finally {
    Date.now = originalNow;
  }
});

test('only the lobby host can manage test players within the room limit', async () => {
  const host = await request('/rooms', 'POST', '', {}, 201);
  const base = `/rooms/${host.room}`;
  const lobby = await request(`${base}/state`, 'GET', host.token);
  const guest = await request(`${base}/join`, 'POST', '', { name: 'Вера', invite: lobby.connect.invite }, 201);
  const act = (token: string, data: object, status = 200) => request(`${base}/action`, 'POST', token, data, status);
  const add = { action: 'add-test-player', name: 'Тестовый игрок', fact: 'Испёк торт' };

  await act(lobby.connect.screenToken, add, 400);
  await act(guest.token, add, 400);
  await act(host.token, { ...add, fact: 'а'.repeat(241) }, 400);
  const added = await act(host.token, add);
  const [real, testPlayer] = added.players;
  expect(real).toMatchObject({ name: 'Вера', test: false });
  expect(testPlayer).toMatchObject({ name: add.name, ready: true, test: true });
  expect(added.factCount).toBe(1);
  expect(added.captains[1]).toBe(testPlayer.id);
  expect((await request(`${base}/state`, 'GET', lobby.connect.screenToken)).players).toHaveLength(2);

  await act(host.token, { ...add, name: add.name.toUpperCase() }, 400);
  const remove = { action: 'remove-test-player', playerId: testPlayer.id };
  await act(guest.token, remove, 400);
  await act(host.token, { ...remove, playerId: real.id }, 400);
  const removed = await act(host.token, remove);
  expect(removed.players).toHaveLength(1);
  expect(removed.factCount).toBe(0);
  expect(removed.captains[1]).toBe('');

  let full = removed;
  for (let i = 1; i <= 9; i++) {
    full = await act(host.token, { action: add.action, name: `Участник ${i}`, fact: i <= 2 ? `История ${i}` : undefined });
  }
  expect(full.players).toHaveLength(10);
  expect(full.factCount).toBe(2);
  await act(host.token, add, 400);
  const started = await act(host.token, { action: 'advance', phase: 'lobby', roundId: 0 });
  expect(started.phase).toBe('ready');
  await act(host.token, add, 400);
  await act(host.token, { ...remove, playerId: full.players[1].id }, 400);
});

test('build uses the installed Rook 1.0.0', async () => {
  expect((await Bun.file('node_modules/rooklang/package.json').json()).version).toBe('1.0.0');
});
