import { test } from 'node:test';
import assert from 'node:assert/strict';
import { startHarness, TOKEN } from './helpers/harness.js';

const calls = (mock, method, path) => mock.calls.filter((c) => c.method === method && c.path === path);
const run = (name, options, body) => test(name, async () => {
  const h = await startHarness({ radarr: false, sonarr: true, aiostreams: true, ...options });
  try { await body(h); } finally { await h.close(); }
});
const press = (h, stream) => h.get(new URL(stream.url).pathname);

run('Kitsu ids are only announced when AIOStreams is configured', { aiostreams: false }, async (h) => {
  const manifest = await (await h.get(`/${TOKEN}/manifest.json`)).json();
  assert.deepEqual(manifest.idPrefixes, ['tt']);
  assert.deepEqual(await h.streams('series', 'kitsu:8671:4'), []);
});

run('a season with its own Kitsu entry is requested as that season', {}, async (h) => {
  const manifest = await (await h.get(`/${TOKEN}/manifest.json`)).json();
  assert.deepEqual(manifest.idPrefixes, ['tt', 'kitsu:']);
  const [stream] = await h.streams('series', 'kitsu:8671:1');
  assert.match(stream.description, /season 2/);
  assert.ok(stream.url.endsWith('/do/anime/tvdb76666/2'));
  await press(h, stream);
  assert.equal(calls(h.sonarr, 'POST', '/series')[0].body.seriesType, 'anime');
  assert.deepEqual(calls(h.sonarr, 'PUT', '/episode/monitor')[0].body.episodeIds, [4, 5]);
  assert.equal(calls(h.sonarr, 'POST', '/command')[0].body.seasonNumber, 2);
  assert.match((await h.streams('series', 'kitsu:8671:1'))[0].name, /Requested/);
});

run('a show that is counted straight through gets the season with that episode', {}, async (h) => {
  const [stream] = await h.streams('series', 'kitsu:199:5');
  assert.match(stream.description, /episode 5/);
  assert.ok(stream.url.endsWith('/do/anime/tvdb76666/e5'));
  await press(h, stream);
  await press(h, stream); // players ask twice
  assert.equal(calls(h.sonarr, 'POST', '/command').length, 1);
  assert.equal(calls(h.sonarr, 'POST', '/command')[0].body.seasonNumber, 2);
  assert.match((await h.streams('series', 'kitsu:199:5'))[0].name, /Requested/);
  assert.match((await h.streams('series', 'kitsu:199:1'))[0].description, /season 1/, 'the first season was not requested');
  h.sonarr.state.episodes[4].hasFile = true;
  assert.deepEqual(await h.streams('series', 'kitsu:199:5'), []);
});

run('an episode number that does not exist is not requested', {}, async (h) => {
  await press(h, (await h.streams('series', 'kitsu:199:900'))[0]);
  assert.equal(calls(h.sonarr, 'POST', '/command').length, 0);
});

run('the second half of a season continues its episode numbers', {}, async (h) => {
  assert.ok((await h.streams('series', 'kitsu:44240:5'))[0].url.endsWith('/do/anime/tvdb76666/4'));
  await press(h, (await h.streams('series', 'kitsu:8671:1'))[0]);
  Object.assign(h.sonarr.state.episodes[4], { seasonNumber: 4, episodeNumber: 21, hasFile: true });
  assert.deepEqual(await h.streams('series', 'kitsu:44240:5'), [], 'episode 5 is episode 21 of season 4');
});

run('without a TVDB entry the IMDb numbering is used', {}, async (h) => {
  assert.ok((await h.streams('series', 'kitsu:300:2'))[0].url.endsWith('/do/anime/tt10/1'));
});

run('an unknown anime or one without a season offers nothing', {}, async (h) => {
  for (const id of ['kitsu:999:1', 'kitsu:301:1', 'kitsu:8671']) assert.deepEqual(await h.streams('series', id), []);
});

run('an anime film is requested in Radarr, also without an IMDb id', { radarr: true }, async (h) => {
  assert.ok((await h.streams('movie', 'kitsu:176'))[0].url.endsWith('/do/movie/tt1'));
  const [stream] = await h.streams('movie', 'kitsu:177');
  assert.ok(stream.url.endsWith('/do/movie/tmdb44'));
  await press(h, stream);
  assert.equal(calls(h.radarr, 'POST', '/movie')[0].body.title, 'Film Without IMDb Id');
});

run('Sonarr marks an anime opened with an IMDb id by its genre', {}, async (h) => {
  h.sonarr.state.genres = ['Animation', 'Anime'];
  await press(h, (await h.streams('series', 'tt10:1:1'))[0]);
  assert.equal(calls(h.sonarr, 'POST', '/series')[0].body.seriesType, 'anime');
});

run('a series that is not monitored becomes monitored with its season', {}, async (h) => {
  await press(h, (await h.streams('series', 'tt10:1:1'))[0]);
  h.sonarr.state.series.get('tt10').monitored = false;
  h.advance(11 * 60 * 1000);
  await press(h, (await h.streams('series', 'tt10:1:1'))[0]);
  assert.equal(h.sonarr.state.series.get('tt10').monitored, true);
});

run('made-up ids and seasons get a 404', { radarr: true }, async (h) => {
  for (const path of ['anime/kitsu199/1', 'anime/tvdb1/x5', 'anime/tvdb1', 'season/tt10/e5', 'movie/tt1/e5', 'movie/evil1']) {
    assert.equal((await h.get(`/${TOKEN}/do/${path}`)).status, 404, path);
  }
});
