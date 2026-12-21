import test from 'node:test';
import assert from 'node:assert/strict';
import { fullNameKey } from './identity.ts';
import { nameMatchReasonText, obviousNameMatch } from './name-variants.ts';

const match = (chat: string, sheet: string) => obviousNameMatch(fullNameKey(chat), fullNameKey(sheet));

test('obvious name shapes join only with the same last name or a previous surname', () => {
  for (const [chat, sheet, reason] of [
    ['Mike Stone', 'Michael Stone', 'nickname'], ['Steph Reed', 'Stephanie Reed', 'nickname'],
    ['Ben Rowe', 'Benedict Rowe', 'nickname'], ['Michael Stone', 'Mike Stone', 'nickname'],
    ['Alexa Lane', 'Alexandra Lane', 'first-name-prefix'],
    ['Jordan Field', 'Jordan Q. Field', 'middle-name'], ['Jordan Quinn Field', 'Jordan Q Field', 'middle-name'],
    ['Dana Brook Marsh', 'Dana Brook', 'other-surname'], ['Dana Marsh', 'Dana Marsh Brook', 'other-surname'],
    ['Dana Marsh', 'Dana Brook Marsh', 'middle-name'],
    ['ÉRIN vale 🌿', 'Erin Vale', 'same-name'], ['Kai Moor)', 'Kai Moor', 'same-name']
  ] as const) assert.equal(match(chat, sheet), reason, `${chat} / ${sheet}`);
  for (const [chat, sheet] of [
    ['Mike Stone', 'Michael Stoner'], ['Al Lane', 'Alexandra Lane'], ['Jordan Field', 'Jordan Fielding'],
    ['Jordan Quinn Field', 'Jordan Rae Field'], ['Dana Marsh', 'Dana Brook'], ['Mike', 'Michael Stone'], ['Liam Alder', 'William Alder']
  ]) assert.equal(match(chat, sheet), null, `${chat} / ${sheet}`);
});

test('emoji, invisible marks and stray parentheses fold away from full names', () => {
  assert.equal(fullNameKey('Erin\u200d Vale ✨'), 'erin vale');
  assert.equal(fullNameKey('(Kai Moor'), 'kai moor');
  assert.equal(fullNameKey('Kai 2 Moor'), null, 'digits still reject a name');
});

test('reasons read as plain words', () => {
  assert.equal(nameMatchReasonText('nickname', 'Mike Stone', 'Michael Stone'), 'Mike is a nickname for Michael, same last name');
  assert.equal(nameMatchReasonText('first-name-prefix', 'Alexa Lane', 'Alexandra Lane'), 'Alexa is short for Alexandra, same last name');
});
