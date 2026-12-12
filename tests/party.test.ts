import { expect, test } from 'bun:test';

Bun.env.PARTY_DB = ':memory:';
Bun.env.PARTY_HOST_KEY = '';
const { handle } = await import('../src/server/api.rk');

test('one room plays all three games, including a music tiebreak', async () => {
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;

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

test('build uses the installed Rook 1.0.0', async () => {
  expect((await Bun.file('node_modules/rooklang/package.json').json()).version).toBe('1.0.0');
});
