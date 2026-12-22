import test from 'node:test';
import assert from 'node:assert/strict';
import { instagramHandle, instagramHandleGivenName, instagramHandleMatch, instagramPairNames } from './instagram-handles.ts';

test('only lowercase usernames count as Instagram handles', () => {
  assert.equal(instagramHandle(' fixture.person_9 '), 'fixture.person_9');
  for (const name of ['Fixture Person', 'Fixture', '12345', 'a', 'name with space', null]) assert.equal(instagramHandle(name), null);
});

test('a username matches a contact by full name, nickname, initial or saved email, never by last name alone', () => {
  assert.equal(instagramHandleMatch('rowanfield', ['rowan field']), 'full-name');
  assert.equal(instagramHandleMatch('field_rowan', ['rowan field']), 'full-name');
  assert.equal(instagramHandleMatch('rowan.field.07', ['rowan field']), 'full-name');
  assert.equal(instagramHandleMatch('row.field14', ['rowena field']), 'nickname');
  assert.equal(instagramHandleMatch('zedfield', ['christopher field']), null, 'an unrelated given name does not match');
  assert.equal(instagramHandleMatch('rfield', ['rowan field']), 'initial');
  assert.equal(instagramHandleMatch('rfox', ['rowan fox']), 'initial');
  assert.equal(instagramHandleMatch('rfo', ['rowan fo']), null, 'an initial needs a last name of at least three letters');
  assert.equal(instagramHandleMatch('field', ['rowan field']), null);
  assert.equal(instagramHandleMatch('thefield', ['rowan field']), null);
  assert.equal(instagramHandleMatch('field.studio', ['rowan field']), null);
  assert.equal(instagramHandleMatch('r.o.w.a.n', [], ['rowan+lists@example.invalid']), 'email');
  assert.equal(instagramHandleMatch('row', [], ['row@example.invalid']), null, 'short email names are too common to match');
});

test('a two-name group title names its two usernames only when each fits exactly one name', () => {
  assert.deepEqual([...instagramPairNames('Mei and Tom Fang', ['tfang', 'meifang']) ?? []], [['tfang', 'Tom Fang'], ['meifang', 'Mei Fang']]);
  assert.deepEqual([...instagramPairNames('Mei Fang & Tom Lu', ['tomlu', 'mei.fang']) ?? []], [['tomlu', 'Tom Lu'], ['mei.fang', 'Mei Fang']]);
  assert.equal(instagramPairNames('Ada and Ana Kerr', ['akerr', 'kerr.a']), null, 'a username that fits both names');
  assert.equal(instagramPairNames('Mei and Tom Fang', ['meifang', 'mei.fang']), null, 'both usernames fit one name');
  assert.equal(instagramPairNames('Mei and Tom', ['meifang', 'tomfang']), null, 'no last name to match');
  assert.equal(instagramPairNames('Mei, Tom and Lu Fang', ['meifang', 'tomfang']), null);
  assert.equal(instagramPairNames('Mei and Tom Fang', ['meifang']), null);
  assert.deepEqual([...instagramPairNames('Mei and Tom Fang', ['mei.lin', 'tomfang']) ?? []], [['tomfang', 'Tom Fang']],
    'the trailing surname is the second name\'s; the first member is identified but not given it');
  assert.deepEqual([...instagramPairNames('Tom Fang and Mei', ['mei_lin22', 'tomfang']) ?? []], [['tomfang', 'Tom Fang']]);
  assert.equal(instagramPairNames('Mei and Tom Fang', ['zed.lin', 'tomfang']), null, 'a member that fits no name');
});

test('a distinctive first name counts only as a whole part of the username', () => {
  assert.equal(instagramHandleGivenName('binhphoto', 'binh'), true);
  assert.equal(instagramHandleGivenName('the_binh_99', 'binh'), true);
  assert.equal(instagramHandleGivenName('ambinhx', 'binh'), false);
  assert.equal(instagramHandleGivenName('ann.art', 'ann'), false, 'short first names are too common');
});