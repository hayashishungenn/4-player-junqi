import { fetch } from './encrypted-client.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile, readFile, readdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('注册审核、密码修改和权限校验', { timeout: 15000 }, async () => {
 const dir = await mkdtemp(path.join(os.tmpdir(), 'junqi-auth-'));
 const child = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, PORT: '32149', ADMIN_KEY: 'test-key-long-123', ACCOUNTS_FILE: path.join(dir, 'accounts.json'), SIGUO_ROOMS_FILE:path.join(dir,'rooms.json'), SIGUO_PICTURES_DIR:path.join(dir,'pictures'), SIGUO_AVATARS_DIR:path.join(dir,'avatars') }, stdio: 'pipe' });
 try {
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('error', reject); child.once('exit', code => reject(new Error('server exited '+code))); });
  const call = async (route, body, headers = {}, method = 'POST') => {
   const res = await fetch('http://127.0.0.1:32149/api/' + route, { method, headers: { 'content-type': 'application/json', ...headers }, ...(body ? { body: JSON.stringify(body) } : {}) });
   return { status: res.status, body: await res.json() };
  };
  const admin = { 'x-admin-key': 'test-key-long-123' }, credentials = { username: 'tester', password: 'abc12345' };
  assert.equal((await call('register', credentials)).status, 201);
  assert.equal((await call('register', credentials)).status, 409);
  assert.equal((await call('login', credentials)).status, 403);
  assert.equal((await call('admin/registrations', null, {}, 'GET')).status, 403);
  const pending = await call('admin/registrations', null, admin, 'GET');
  assert.equal(pending.body[0].username, 'tester'); assert.equal(pending.body[0].hash, undefined);
  assert.equal((await call('admin/registrations/tester', { action: 'approve' })).status, 403);
  assert.equal((await call('admin/registrations/tester', { action: 'approve' }, admin)).status, 200);
  const login = await call('login', credentials); assert.equal(login.status, 200);
  const headers = { Authorization: 'Bearer ' + login.body.token };
  assert.equal((await call('password', { oldPassword: 'incorrect', password: 'new12345' }, headers)).status, 403);
  assert.equal((await call('password', { oldPassword: credentials.password, password: 'new12345' }, headers)).status, 200);
  assert.equal((await call('password', { oldPassword: 'new12345', password: 'new23456' }, headers)).status, 401);
  assert.equal((await call('login', credentials)).status, 401);
  const renewed = await call('login', { ...credentials, password: 'new12345' });
  assert.equal(renewed.status, 200);
  const renewedHeaders = { Authorization: 'Bearer ' + renewed.body.token };
  const profile = await call('me', null, renewedHeaders, 'GET');
  assert.equal(profile.status, 200);
  assert.equal(profile.body.rating, 1500);
  assert.equal(profile.body.rank, '准尉');
  assert.equal((await call('logout', null, renewedHeaders)).status, 200);
  assert.equal((await call('me', null, renewedHeaders, 'GET')).status, 401);
  assert.equal((await call('password', { oldPassword: 'new12345', password: 'new23456' }, renewedHeaders)).status, 401);
  const other = { username: 'rejected', password: 'abc12345' };
  await call('register', other);
  assert.equal((await call('admin/registrations/rejected', { action: 'reject' }, admin)).status, 200);
  assert.equal((await call('login', other)).status, 401);
  assert.equal((await call('register', other)).status, 201);
  const adjusted = await call('admin/accounts/tester/rating', { rating: 3000 }, admin, 'PATCH');
  assert.equal(adjusted.status, 200);
  assert.equal(adjusted.body.rating, 3000);
  assert.equal(adjusted.body.rank, '上将');
  const marshal = await call('admin/accounts/tester/rating', { rating: 4000 }, admin, 'PATCH');
  assert.equal(marshal.body.rank, '元帅');
  await call('admin/accounts/tester/rating', { rating: 3000 }, admin, 'PATCH');
  const details = await call('admin/accounts?details=1', null, admin, 'GET');
  assert.equal(details.body.find(account => account.username === 'tester').rating, 3000);
  const ratings = await call('ratings', null, {}, 'GET');
  assert.equal(ratings.status, 200);
  assert.equal(ratings.body[0].username, 'tester');
  assert.equal(ratings.body[0].rating, 3000);
  assert.equal(ratings.body[0].rank, '上将');
  assert.equal(ratings.body.some(account => account.username === 'rejected'), false);
 } finally { child.kill(); await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve)); await rm(dir, { recursive: true, force: true }); }
});

test('损坏账号存档先隔离备份，不被首次注册静默覆盖', { timeout: 15000 }, async () => {
 const dir = await mkdtemp(path.join(os.tmpdir(), 'junqi-auth-corrupt-'));
 const accountsFile = path.join(dir, 'accounts.json');
 // 截断的 JSON：包含两个历史账号但无法解析。
 await writeFile(accountsFile, '{"oldAdmin":{"username":"oldAdmin"},"oldUser":{"username":"oldUser"}');
 const child = spawn(process.execPath, ['server/server.js'], { env: { ...process.env, PORT: '32161', ADMIN_KEY: 'test-key-long-123', ACCOUNTS_FILE: accountsFile, SIGUO_ROOMS_FILE: path.join(dir, 'rooms.json'), SIGUO_PICTURES_DIR: path.join(dir, 'pictures'), SIGUO_AVATARS_DIR: path.join(dir, 'avatars') }, stdio: ['ignore', 'pipe', 'pipe'] });
 let stderr = '';
 child.stderr.on('data', chunk => { stderr += chunk; });
 try {
  await new Promise((resolve, reject) => {
   const timer = setTimeout(() => reject(Error('启动超时: ' + stderr)), 8000);
   child.stdout.once('data', () => { clearTimeout(timer); resolve(); });
   child.once('exit', code => reject(Error('服务提前退出 ' + code + ': ' + stderr)));
  });
  const res = await fetch('http://127.0.0.1:32161/api/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'newuser', password: 'abc12345' }) });
  assert.equal(res.status, 201);
  await res.json();
  const backups = (await readdir(dir)).filter(name => name.startsWith('accounts.json.corrupt-'));
  assert.equal(backups.length, 1, '损坏存档应恰好留下一份备份');
  const preserved = await readFile(path.join(dir, backups[0]), 'utf8');
  assert.ok(preserved.includes('oldAdmin') && preserved.includes('oldUser'), '备份必须逐字保留原账号内容');
  const current = JSON.parse(await readFile(accountsFile, 'utf8'));
  assert.ok(current.newuser, '注册应写入新的账号文件');
  assert.match(stderr, /不是有效 JSON/);
 } finally { child.kill(); await new Promise(resolve => child.exitCode !== null ? resolve() : child.once('exit', resolve)); await rm(dir, { recursive: true, force: true }); }
});
