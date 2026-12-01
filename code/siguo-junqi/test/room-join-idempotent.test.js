import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {fetch,io} from './encrypted-client.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const serverFile = fileURLToPath(new URL('../server/server.js', import.meta.url));
const event = (socket, name, predicate = () => true) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => { socket.off(name, listener); reject(Error('timeout ' + name)); }, 5000);
  function listener(value) {
    if (!predicate(value)) return;
    clearTimeout(timer); socket.off(name, listener); resolve(value);
  }
  socket.on(name, listener);
});

test('同一连接重复 join-room 幂等成功；跨房间与占座守卫保持', {timeout: 30000}, async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'junqi-join-idempotent-'));
  const port = 32311, base = `http://127.0.0.1:${port}`, key = 'join-idempotent-key';
  const sockets = [];
  const child = spawn(process.execPath, [serverFile], {
    cwd: root,
    env: {...process.env, PORT: String(port), ADMIN_KEY: key, SIGUO_DATA_DIR: dir,
      SIGUO_ROOMS_FILE: path.join(dir, 'rooms.json'), SIGUO_HISTORY_DIR: path.join(dir, 'history'),
      SIGUO_PICTURES_DIR: path.join(dir, 'pictures'), SIGUO_AVATARS_DIR: path.join(dir, 'avatars')},
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', data => { stderr += data; });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('server timeout: ' + stderr)), 5000);
    child.stdout.on('data', data => {
      if (String(data).includes('已启动')) { clearTimeout(timer); resolve(); }
    });
    child.once('exit', reject);
  });
  t.after(async () => {
    sockets.forEach(socket => socket.disconnect());
    if (child.exitCode === null) {
      const stopped = new Promise(resolve => child.once('exit', resolve));
      child.kill(); await stopped;
    }
    await rm(dir, {recursive: true, force: true});
  });

  async function api(url, method = 'GET', body, token) {
    const response = await fetch(base + url, {method,
      headers: {'content-type': 'application/json', 'x-admin-key': key, ...(token ? {Authorization: 'Bearer ' + token} : {})},
      body: body === undefined ? undefined : JSON.stringify(body)});
    return response.json();
  }
  async function account(username) {
    await api('/api/admin/accounts', 'POST', {username, password: 'test1234'});
    return (await api('/api/login', 'POST', {username, password: 'test1234'})).token;
  }
  async function connect(token) {
    const socket = io(base, {transports: ['websocket'], forceNew: true});
    sockets.push(socket);
    socket.errors = [];
    socket.on('game-error', message => socket.errors.push(message));
    await event(socket, 'connect');
    socket.authToken = token;
    return socket;
  }

  const [hostToken, guestToken, otherToken] = await Promise.all(
    ['IdemHost', 'IdemGuest', 'IdemOther'].map(account));
  const host = await connect(hostToken);
  const pending = event(host, 'room-state');
  host.emit('create-room', {authToken: hostToken, capacity: 2});
  const created = await pending;
  const code = created.code;
  assert.equal(created.viewerSeat, 'north');

  // 同一 socket 重复加入同一房间：回发会话与房间状态，不报错、不重复记“已连接”。
  const stateAgain = event(host, 'room-state');
  const sessionAgain = event(host, 'session', value => value.code === code);
  host.emit('join-room', {code, authToken: hostToken});
  const [state, session] = await Promise.all([stateAgain, sessionAgain]);
  assert.equal(state.viewerSeat, created.viewerSeat);
  assert.equal(state.logs.length, created.logs.length);
  assert.equal(session.seat, created.viewerSeat);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(host.errors, []);

  // 已经在一个房间时加入其他房间仍应被拒绝。
  const deniedRoom = event(host, 'game-error', message => String(message).includes('已经在房间'));
  host.emit('join-room', {code: 'ZZZZZZ', authToken: hostToken});
  await deniedRoom;

  const guest = await connect(guestToken);
  let joined = event(guest, 'session', value => value.code === code);
  guest.emit('join-room', {code, authToken: guestToken});
  await joined;
  joined = event(guest, 'session', value => value.seat === 'south');
  guest.emit('take-seat', {seat: 'south'});
  await joined;

  // 旁观者重复加入同样幂等，但不能抢占已占座位。
  const other = await connect(otherToken);
  joined = event(other, 'session', value => value.code === code && value.seat === null);
  other.emit('join-room', {code, authToken: otherToken});
  await joined;
  const spectatorState = event(other, 'room-state');
  other.emit('join-room', {code, authToken: otherToken});
  assert.equal((await spectatorState).viewerSeat, null);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(other.errors, []);
  const deniedSeat = event(other, 'game-error', message => String(message).includes('已经有人'));
  other.emit('take-seat', {seat: 'south'});
  await deniedSeat;
});
