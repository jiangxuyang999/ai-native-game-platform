import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GameCard } from '@starport/contracts';
import { catalogTags, filterCatalog } from '../apps/web/src/catalog-search.ts';

function game(gameId: string, fields: Pick<GameCard, 'title' | 'summary' | 'author' | 'tags'>): GameCard {
  return { ...fields, gameId, publishedVersionId: `${gameId}-version`, coverUrl: '/test-cover.png', publishedAt: '2026-12-09T00:00:00.000Z' };
}

const post = game('post-1', { title: '潮汐邮局', summary: '校准分拣钟，核对邮戳。', author: '月面邮务组', tags: ['推理', '可试玩首章'] });
const fog = game('fog-1', { title: '雾港探路', summary: '穿过雾海，到陨石站补给。', author: 'Vega', tags: ['RPG', '完整战役'] });
const ember = game('ember-1', { title: '余烬小队', summary: '进入陨石站拾荒。', author: 'Vega', tags: ['肉鸽', '完整战役'] });
const catalog = [post, fog, ember];

test('an empty or whitespace-only query without a tag preserves the API list and order', () => {
  assert.strictEqual(filterCatalog(catalog, '', ''), catalog);
  assert.strictEqual(filterCatalog(catalog, ' \t　\n ', ''), catalog);
});

test('keywords match title, summary, author and tags, including Chinese substrings and normalized Latin text', () => {
  assert.deepEqual(filterCatalog(catalog, '潮汐', ''), [post]);
  assert.deepEqual(filterCatalog(catalog, '分拣钟', ''), [post]);
  assert.deepEqual(filterCatalog(catalog, '月面邮务', ''), [post]);
  assert.deepEqual(filterCatalog(catalog, '可试玩', ''), [post]);
  assert.deepEqual(filterCatalog(catalog, 'ｖＥＧＡ', ''), [fog, ember]);
  assert.deepEqual(filterCatalog(catalog, 'rpg', ''), [fog]);
});

test('every term must match, possibly across different fields of the same game', () => {
  assert.deepEqual(filterCatalog(catalog, '  vEgA　陨石站\t完整战役 ', ''), [fog, ember]);
  assert.deepEqual(filterCatalog(catalog, '拾荒 vega', ''), [ember]);
  assert.deepEqual(filterCatalog(catalog, '邮戳 vega', ''), []);
});

test('selecting a tag requires an exact tag match and clearing it keeps the typed query', () => {
  assert.deepEqual(filterCatalog(catalog, '', '完整战役'), [fog, ember]);
  assert.deepEqual(filterCatalog(catalog, '', '战役'), []);
  assert.deepEqual(filterCatalog(catalog, 'vega', 'RPG'), [fog]);
  assert.deepEqual(filterCatalog(catalog, 'vega', ''), [fog, ember]);
  assert.deepEqual(filterCatalog(catalog, '校准', 'RPG'), []);
});

test('empty results do not fall back to unfiltered games or match technical fields', () => {
  assert.deepEqual(filterCatalog([], 'vega', 'RPG'), []);
  assert.deepEqual(filterCatalog(catalog, '没有这个词', ''), []);
  for (const query of ['fog-1', 'test-cover', '2026-12-09']) {
    assert.deepEqual(filterCatalog(catalog, query, ''), []);
  }
});

test('tag options come from the loaded catalog without duplicates or blank options', () => {
  const tags = catalogTags([...catalog, { ...post, tags: ['', '  ', ...post.tags] }]);
  assert.equal(tags.length, 5);
  assert.deepEqual(new Set(tags), new Set(['推理', '可试玩首章', 'RPG', '完整战役', '肉鸽']));
});
