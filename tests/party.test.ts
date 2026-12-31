import { expect, test } from 'bun:test';

Bun.env.PARTY_DB = ':memory:';
Bun.env.PARTY_HOST_KEY = '';
Bun.env.PARTY_SOLUTIONS_PIN = '2468';
Bun.env.PARTY_ANSWERS_KEY = 'ab'.repeat(18);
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
    await act(host.token, { action: 'set-fact', name: 'Олег', fact: 'Олег испёк торт' });
    await act(host.token, { action: 'set-fact', name: 'Вера', fact: 'Вера украсила ёлку' });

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

test('the host prepares facts before guests join and keeps their text private', async () => {
  const host = await request('/rooms', 'POST', '', {}, 201);
  const base = `/rooms/${host.room}`;
  const get = (token: string) => request(`${base}/state`, 'GET', token);
  const lobby = await get(host.token);
  const setFact = (name: string, fact: string, token = host.token, status = 200) =>
    request(`${base}/action`, 'POST', token, { action: 'set-fact', name, fact }, status);
  const prepared = await setFact(' Вера ', 'Сделала торт');
  expect(prepared.familyFacts).toEqual([{ name: 'Вера', fact: 'Сделала торт', playerId: '' }]);
  expect(prepared.factCount).toBe(0);
  const guest = await request(`${base}/join`, 'POST', '', { name: 'вера', invite: lobby.connect.invite }, 201);
  expect((await get(host.token)).factCount).toBe(1);
  for (const token of [guest.token, lobby.connect.screenToken]) {
    const frame = await get(token);
    expect(frame.familyFacts).toBeNull();
    expect(JSON.stringify(frame)).not.toContain('Сделала торт');
    await setFact('Вера', 'Другой факт', token, 400);
  }
  await request(`${base}/action`, 'POST', guest.token, { action: 'fact', fact: 'Другой факт' }, 400);
  const playerId = (await get(guest.token)).own.id;
  expect((await setFact('ВЕРА', 'Испекла пирог')).familyFacts).toEqual([{ name: 'вера', fact: 'Испекла пирог', playerId }]);
  expect((await setFact('Вера', '')).factCount).toBe(0);
  expect((await get(host.token)).familyFacts).toEqual([]);
  const assign = (name: string, id: string, status = 200, token = host.token) =>
    request(`${base}/action`, 'POST', token, { action: 'assign-fact', name, fact: 'Испекла пирог', playerId: id }, status);
  await assign('Мама', playerId, 400, guest.token);
  await assign('Мама', 'missing', 400);
  expect((await assign('Мама', playerId)).familyFacts).toEqual([{ name: 'Мама', fact: 'Испекла пирог', playerId }]);
  await assign('Другой гость', playerId, 400);
  const second = await request(`${base}/join`, 'POST', '', { name: 'Оля', invite: lobby.connect.invite }, 201);
  const secondId = (await get(second.token)).own.id;
  const moved = await assign('Мама', secondId);
  expect(moved.factCount).toBe(1);
  expect(moved.familyFacts).toEqual([{ name: 'Мама', fact: 'Испекла пирог', playerId: secondId }]);
  expect(moved.players.find((member: { id: string }) => member.id === playerId).ready).toBe(false);
  expect((await assign('Мама', '')).factCount).toBe(0);
});

test('only the host can skip to game results, preserving earned points', async () => {
  const originalNow = Date.now;
  let now = originalNow();
  Date.now = () => now;
  try {
    const host = await request('/rooms', 'POST', '', {}, 201);
    const base = `/rooms/${host.room}`;
    const lobby = await request(`${base}/state`, 'GET', host.token);
    const act = (data: object, status = 200, token = host.token) =>
      request(`${base}/action`, 'POST', token, data, status);
    const advance = (frame: { phase: string; roundId: number }) =>
      act({ action: 'advance', phase: frame.phase, roundId: frame.roundId });
    const skip = (roundId: number) => ({ action: 'skip-game', roundId });
    await act(skip(0), 400);
    const guest = await request(`${base}/join`, 'POST', '', { name: 'Вера', invite: lobby.connect.invite }, 201);
    await act({ action: 'set-fact', name: 'Вера', fact: 'Вера' });
    const other = await request(`${base}/join`, 'POST', '', { name: 'Олег', invite: lobby.connect.invite }, 201);
    await act({ action: 'set-fact', name: 'Олег', fact: 'Олег' });
    const first = await advance(lobby);
    await act(skip(first.roundId), 400, lobby.connect.screenToken);
    now = first.transition.end + 1;
    const open = await advance(first);
    const author = open.players.find((player: { name: string }) => player.name === open.prompt);
    const voter = author.name === 'Вера' ? other : guest;
    await act({ action: 'answer', roundId: open.roundId, option: author.id }, 200, voter.token);
    const closed = await advance(open);
    const revealed = await advance(closed);
    const next = await advance(revealed);
    await act(skip(first.roundId), 400);
    const results = await act(skip(next.roundId));
    expect(results).toMatchObject({ phase: 'gameOver', game: 0, deadline: 0, transition: null, reveal: null });
    expect(results.players).toEqual(revealed.players);
    expect(results.players.map((player: { facts: number }) => player.facts).sort()).toEqual([0, 1]);
    await act(skip(next.roundId), 400);
    const music = await advance(results);
    now = music.transition.end + 1;
    const listening = await advance(music);
    expect(listening.phase).toBe('listening');
    const scores = await act(skip(listening.roundId));
    expect(scores).toMatchObject({ phase: 'gameOver', game: 1, deadline: 0, teams: [0, 0] });
    const photos = await advance(scores);
    const photoResults = await act(skip(photos.roundId));
    expect(photoResults).toMatchObject({ phase: 'gameOver', game: 2 });
    expect((await advance(photoResults)).phase).toBe('finished');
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

test('players can join and create teams only in the lobby', async () => {
  const host = await request('/rooms', 'POST', '', {}, 201);
  const base = `/rooms/${host.room}`;
  const lobby = await request(`${base}/state`, 'GET', host.token);
  const join = (name: string) => request(`${base}/join`, 'POST', '', { name, invite: lobby.connect.invite }, 201);
  const first = await join('Ира');
  const second = await join('Миша');
  const third = await join('Оля');
  const act = (token: string, data: object, status = 200) => request(`${base}/action`, 'POST', token, data, status);
  const create = { action: 'create-team', name: '  Салют  ' };
  await act(first.token, { ...create, name: 'снежки' }, 400);
  await act(first.token, { ...create, name: ' ' }, 400);
  await act(first.token, { action: 'join-team', team: -1 }, 400);
  await act(first.token, { action: 'join-team', team: 0.5 }, 400);
  const created = await act(first.token, create);
  expect(created.teamNames).toEqual(['Мандарины', 'Снежки', 'Салют']);
  expect(created.own.team).toBe(2);
  expect(created.captains[2]).toBe(created.own.id);
  expect(created.captains[0]).toBe(created.players.find((player: { name: string }) => player.name === 'Оля').id);
  const joined = await act(second.token, { action: 'join-team', team: 2 });
  expect(joined.own.team).toBe(2);
  expect(joined.captains[2]).toBe(created.own.id);
  expect(joined.captains[1]).toBe('');
  await act(third.token, create, 400);
  for (const name of ['Ира', 'Оля']) await act(host.token, { action: 'set-fact', name, fact: name });
  await act(host.token, { action: 'advance', phase: 'lobby', roundId: 0 });
  await act(first.token, { action: 'join-team', team: 0 }, 400);
  await act(first.token, { ...create, name: 'Ёлки' }, 400);
});

test('a third team can be named by its captain, score and break a tie for first', async () => {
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
    const addTeam = { action: 'add-team' };
    await act(tv, addTeam, 400);
    expect((await act(host.token, addTeam)).teamNames).toEqual(['Мандарины', 'Снежки', 'Команда 3']);
    const [first, second, third, member] = await Promise.all(['Ира', 'Миша', 'Оля', 'Женя'].map(name =>
      request(`${base}/join`, 'POST', '', { name, invite: lobby.connect.invite }, 201),
    ));
    const next = await act(host.token, addTeam);
    expect(next.activeTeams).toEqual([0, 1, 2]);
    expect(next.teams).toEqual([0, 0, 0, 0]);
    const rename = { action: 'team-name', team: 2, name: '  Полярники  ' };
    await act(member.token, { ...rename, team: 0 }, 400);
    await act(first.token, rename, 400);
    await act(host.token, rename, 400);
    await act(third.token, { ...rename, name: 'СНЕЖКИ' }, 400);
    await act(third.token, { ...rename, name: '   ' }, 400);
    expect((await act(third.token, rename)).teamNames[2]).toBe('Полярники');
    expect((await get(tv)).teamNames[2]).toBe('Полярники');

    await act(host.token, { action: 'set-fact', name: 'Ира', fact: 'Собрала пряничный домик' });
    await act(host.token, { action: 'set-fact', name: 'Оля', fact: 'Украшала ёлку в перчатках' });
    await act(host.token, { action: 'settings', tracks: [lobby.settings.tracks[0]], photos: lobby.settings.photos });
    let state = await advance();
    await act(third.token, rename, 400);
    now = state.transition.end + 1;
    for (let round = 0; round < 2; round++) {
      for (let phase = 0; phase < 4; phase++) await advance();
    }
    state = await advance();
    now = state.transition.end + 1;
    state = await advance();
    now = state.deadline + 1;
    const music = await get(third.token);
    expect(music.roundTeams).toEqual([0, 1, 2]);
    const answer = { action: 'answer', roundId: music.roundId, title: 'Песня', artist: '' };
    await act(member.token, answer, 400);
    for (const captain of [first, second, third]) await act(captain.token, answer);
    await advance();
    const grade = { action: 'grade', roundId: music.roundId, title: true };
    await act(host.token, { ...grade, team: 3 }, 400);
    for (const team of [0, 2]) await act(host.token, { ...grade, team });
    expect((await advance()).teams).toEqual([1, 0, 1, 0]);
    expect((await get(member.token)).reveal.own).toBe(1);
    expect((await get(second.token)).reveal.own).toBe(0);
    expect((await advance()).canTiebreak).toBe(true);

    await act(host.token, { action: 'tiebreak' });
    const tie = await advance();
    expect(tie.roundTeams).toEqual([0, 2]);
    expect((await get(second.token)).eligible).toBe(false);
    const tieAnswer = { ...answer, roundId: tie.roundId };
    await act(second.token, tieAnswer, 400);
    await act(third.token, tieAnswer);
    await advance();
    await act(host.token, { ...grade, team: 2, roundId: tie.roundId });
    expect((await advance()).teams).toEqual([1, 0, 2, 0]);
    expect((await advance()).canTiebreak).toBe(false);
  } finally {
    Date.now = originalNow;
  }
});

test('rooms saved before custom team names retain both original teams', async () => {
  const { action, createRoom, snapshot } = await import('../src/server/game.rk');
  const room = createRoom();
  Reflect.deleteProperty(room, 'teamNames');
  Reflect.deleteProperty(room, 'tiebreakTeams');
  const host = { role: 'host', playerId: '' };
  const now = Date.now();
  expect(snapshot(room, host, now).teamNames).toEqual(['Мандарины', 'Снежки']);
  for (let i = 0; i < 8; i++) action(room, host, { action: 'add-team' }, now, () => false);
  expect(snapshot(room, host, now).teamNames).toHaveLength(10);
  expect(() => action(room, host, { action: 'add-team' }, now, () => false)).toThrow('до десяти команд');
  expect(snapshot(createRoom(), host, now).teamNames).toEqual(['Мандарины', 'Снежки']);
});

test('guest letters require an invitation to send and a PIN session to read or delete', async () => {
  const endpoint = 'http://localhost:8080/api';
  const send = (path: string, method = 'GET', token = '', body?: BodyInit) => handle(new Request(endpoint + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
    },
    body,
  }));
  const id = '1c'.repeat(18);
  const fields = new FormData();
  for (const [key, value] of Object.entries({ id, name: 'Тестовый гость', fact: 'Сделал пряничный домик', people: 'Мы с сестрой', scene: 'Ставили звезду', ending: 'Погас свет', song: 'Снежинка', artist: 'Лариса Долина' })) {
    fields.set(key, value);
  }
  fields.set('photo', Bun.file('src/client/assets/album.jpg'), 'album.jpg');

  expect((await send('/answers', 'POST', '', fields)).status).toBe(403);
  expect((await send('/solutions')).status).toBe(401);
  expect((await send(`/solutions/photos/${id}`)).status).toBe(401);
  expect((await send('/solutions/login', 'POST', '', JSON.stringify({ pin: '0000' }))).status).toBe(403);
  fields.set('invite', 'incorrect');
  expect((await send('/answers', 'POST', '', fields)).status).toBe(403);
  fields.set('invite', Bun.env.PARTY_ANSWERS_KEY ?? '');
  expect((await send('/answers', 'POST', '', fields)).status).toBe(201);
  expect((await send('/answers', 'POST', '', fields)).status).toBe(200);
  fields.delete('invite');
  expect((await send('/answers', 'POST', Bun.env.PARTY_ANSWERS_KEY, fields)).status).toBe(200);
  expect((await send('/solutions', 'GET', Bun.env.PARTY_ANSWERS_KEY)).status).toBe(401);
  const login = await send('/solutions/login', 'POST', '', JSON.stringify({ pin: Bun.env.PARTY_SOLUTIONS_PIN }));
  expect(login.status).toBe(200);
  const { token, invite } = await login.json();
  expect(invite).toBe(Bun.env.PARTY_ANSWERS_KEY);
  const { answers } = await (await send('/solutions', 'GET', token)).json();
  expect(answers).toHaveLength(1);
  expect(answers[0]).toMatchObject({ name: 'Тестовый гость', ending: 'Погас свет', song: 'Снежинка' });
  const photo = await send(`/solutions/photos/${id}`, 'GET', token);
  expect([photo.status, photo.headers.get('content-type'), photo.headers.get('cache-control')]).toEqual([200, 'image/jpeg', 'no-store']);
  expect((await photo.arrayBuffer()).byteLength).toBeGreaterThan(20);

  const otherId = '2d'.repeat(18);
  fields.set('id', otherId);
  expect((await send('/answers', 'POST', invite, fields)).status).toBe(201);
  const remove = (access: string) => send(`/solutions/${id}`, 'DELETE', access);
  expect((await remove('')).status).toBe(401);
  expect((await remove(invite)).status).toBe(401);
  expect((await send('/solutions/not-an-id', 'DELETE', token)).status).toBe(404);
  expect((await send(`/solutions/photos/${id}`, 'GET', token)).status).toBe(200);

  const origin = 'https://qwern-9876r.github.io';
  const preflight = await handle(new Request(`${endpoint}/solutions/${id}`, { method: 'OPTIONS', headers: {
    origin, 'access-control-request-method': 'DELETE', 'access-control-request-headers': 'authorization',
  } }));
  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-origin')).toBe(origin);
  expect(preflight.headers.get('access-control-allow-methods')).toContain('DELETE');

  expect((await remove(token)).status).toBe(200);
  expect((await remove(token)).status).toBe(200);
  expect((await send(`/solutions/photos/${id}`, 'GET', token)).status).toBe(404);
  fields.set('id', id);
  expect((await send('/answers', 'POST', invite, fields)).status).toBe(200);
  const remaining = await (await send('/solutions', 'GET', token)).json();
  expect(remaining.answers.map((answer: { id: string }) => answer.id)).toEqual([otherId]);
  expect((await send(`/solutions/photos/${otherId}`, 'GET', token)).status).toBe(200);
  expect((await send('/solutions/logout', 'POST', token)).status).toBe(200);
  expect((await send(`/solutions/photos/${otherId}`, 'GET', token)).status).toBe(401);
  expect((await send(`/solutions/${otherId}`, 'DELETE', token)).status).toBe(401);
});

test('repeated incorrect PINs are rate limited even when followed by a correct PIN', async () => {
  const login = (pin: string) => handle(new Request('http://localhost:8080/api/solutions/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }),
  }));
  for (let attempt = 0; attempt < 6; attempt++) expect((await login('0000')).status).toBe(403);
  const refused = await login(Bun.env.PARTY_SOLUTIONS_PIN ?? '');
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
});

test('build uses the installed Rook 1.2.0', async () => {
  expect((await Bun.file('node_modules/rooklang/package.json').json()).version).toBe('1.2.0');
});
