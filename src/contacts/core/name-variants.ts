// Obvious same-person name shapes between two `fullNameKey` values. The graph joins only a unique Sheet candidate
// with no conflicting evidence; anything else stays a Review links suggestion.
type NameMatchReason = 'same-name' | 'sheet-alias' | 'middle-name' | 'nickname' | 'first-name-prefix' | 'other-surname' |
  'sheet-handle' | 'instagram-handle';

const NAME_MATCH_REASONS: readonly NameMatchReason[] = ['same-name', 'sheet-alias', 'middle-name', 'nickname', 'first-name-prefix', 'other-surname',
  'sheet-handle', 'instagram-handle'];

// Curated short forms; each maps to the formal first names it can stand for.
const NICKNAMES = new Map<string, readonly string[]>([
  ['abby', ['abigail']], ['alex', ['alexander', 'alexandra']], ['andy', ['andrew']], ['drew', ['andrew']],
  ['becky', ['rebecca']], ['ben', ['benjamin', 'benedict']], ['benny', ['benjamin', 'benedict']],
  ['beth', ['elizabeth']], ['betty', ['elizabeth']], ['bill', ['william']], ['billy', ['william']],
  ['bob', ['robert']], ['bobby', ['robert']], ['cathy', ['catherine']], ['chris', ['christopher', 'christina', 'christine']],
  ['dan', ['daniel']], ['danny', ['daniel']], ['dave', ['david']], ['davey', ['david']], ['deb', ['deborah']],
  ['debbie', ['deborah']], ['dick', ['richard']], ['ed', ['edward']], ['eddie', ['edward']], ['greg', ['gregory']],
  ['jack', ['john']], ['jamie', ['james']], ['jeff', ['jeffrey']], ['jen', ['jennifer']], ['jenny', ['jennifer']],
  ['jess', ['jessica']], ['jim', ['james']], ['jimmy', ['james']], ['joe', ['joseph']], ['joey', ['joseph']],
  ['johnny', ['john', 'jonathan']], ['jon', ['jonathan', 'john']], ['jonny', ['jonathan', 'john']], ['josh', ['joshua']],
  ['kate', ['katherine', 'catherine', 'kathryn']], ['kathy', ['katherine', 'kathryn']], ['katie', ['katherine', 'catherine', 'kathryn']],
  ['kim', ['kimberly']], ['larry', ['lawrence']], ['liz', ['elizabeth']], ['lizzie', ['elizabeth']], ['maggie', ['margaret']],
  ['matt', ['matthew']], ['matty', ['matthew']], ['meg', ['margaret']], ['mick', ['michael']], ['mike', ['michael']],
  ['mikey', ['michael']], ['nate', ['nathan', 'nathaniel']], ['ned', ['edward']], ['nick', ['nicholas']], ['nicky', ['nicholas']],
  ['pat', ['patrick', 'patricia']], ['peggy', ['margaret']], ['pete', ['peter']], ['rich', ['richard']], ['rick', ['richard']],
  ['ricky', ['richard']], ['rob', ['robert']], ['robbie', ['robert']], ['robby', ['robert']], ['sam', ['samantha', 'samuel']],
  ['sammi', ['samantha', 'samuel']], ['sammy', ['samantha', 'samuel']], ['steph', ['stephanie']], ['steve', ['steven', 'stephen']],
  ['sue', ['susan']], ['susie', ['susan']], ['ted', ['theodore', 'edward']], ['tim', ['timothy']], ['tom', ['thomas']],
  ['tommy', ['thomas']], ['tony', ['anthony']], ['vicky', ['victoria']], ['will', ['william']], ['zach', ['zachary']]
]);

const letterCount = (token: string) => token.match(/\p{L}/gu)?.length ?? 0;
const nicknameOf = (a: string, b: string) => a !== b && (NICKNAMES.get(a)?.includes(b) || NICKNAMES.get(b)?.includes(a));
// The shorter given name starts the longer one and has at least three letters.
const firstNamePrefix = (a: string, b: string) => {
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  return short !== long && long.startsWith(short) && letterCount(short) >= 3;
};
// Missing middles are compatible; present ones must agree, an initial matching its full name.
const middlesAgree = (a: readonly string[], b: readonly string[]) => !a.length || !b.length ||
  a.length === b.length && a.every((token, index) => token === b[index] ||
    (letterCount(token) === 1 || letterCount(b[index]) === 1) && token[0] === b[index][0]);

function obviousNameMatch(chat: string | null, sheet: string | null): NameMatchReason | null {
  if (!chat || !sheet) return null;
  if (chat === sheet) return 'same-name';
  const a = chat.split(' '), b = sheet.split(' ');
  if (a.length < 2 || b.length < 2) return null;
  const [chatFirst, chatLast, sheetFirst, sheetLast] = [a[0], a.at(-1), b[0], b.at(-1)];
  if (letterCount(chatLast) < 2 || letterCount(sheetLast) < 2 || letterCount(chatFirst) < 2 || letterCount(sheetFirst) < 2) return null;
  const chatMiddle = a.slice(1, -1), sheetMiddle = b.slice(1, -1);
  if (chatFirst === sheetFirst && chatLast === sheetLast) return middlesAgree(chatMiddle, sheetMiddle) ? 'middle-name' : null;
  if (chatLast === sheetLast) {
    if (nicknameOf(chatFirst, sheetFirst)) return 'nickname';
    return firstNamePrefix(chatFirst, sheetFirst) ? 'first-name-prefix' : null;
  }
  if (chatFirst === sheetFirst && (chatMiddle.includes(sheetLast) || sheetMiddle.includes(chatLast))) return 'other-surname';
  return null;
}

// Plain words for each reason, shown on Review links and Sources.
function nameMatchReasonText(reason: NameMatchReason, from: string, to: string): string {
  if (reason === 'sheet-alias') return 'Matches a name saved on the Sheet contact';
  if (reason === 'sheet-handle') return 'Matches an account handle saved on the Sheet contact';
  switch (reason) {
    case 'same-name': return 'Same name, ignoring case, accents, punctuation and emoji';
    case 'middle-name': return 'Same first and last name; one adds a middle name or initial';
    case 'nickname': return `${from.split(' ')[0]} is a nickname for ${to.split(' ')[0]}, same last name`;
    case 'first-name-prefix': return `${from.split(' ')[0]} is short for ${to.split(' ')[0]}, same last name`;
    case 'other-surname': return 'Same first name; the other last name appears as a middle or previous surname';
    case 'instagram-handle': return `Instagram username ${from} matches this contact's name or saved email`;
  }
}

export type { NameMatchReason };
export { NAME_MATCH_REASONS, NICKNAMES, nameMatchReasonText, obviousNameMatch };
