import { requireValue, runCLI, errorCode, flagPairs } from '../core/lib.ts';

function linkFlags(allowed: string[], label: string, muse?: string[], nativeMeta?: string[]) {
  const { flags, lists } = flagPairs(process.argv.slice(2), allowed,
    { repeatable: [...(muse ? ['--muse'] : []), ...(nativeMeta ? ['--native-meta'] : [])], invalid: `Invalid ${label} link arguments.` });
  muse?.push(...(lists.get('--muse') ?? []));
  nativeMeta?.push(...(lists.get('--native-meta') ?? []));
  return flags;
}

function linkCLI(label: string, code: string, action: () => void) {
  return runCLI(() => { action(); return 0; }, error => {
    process.stderr.write(`${label} links not saved (${errorCode(error) ?? code}); inspect local inputs/output. No names printed.\n`);
    return 1;
  });
}

function peopleLinksCLI(api: Pick<typeof import('./people-links.ts'), 'confirmPeopleLinks' | 'peopleLinkCandidates'>) {
  return linkCLI('People', 'people_links_failed', () => {
    const muse: string[] = [], nativeMeta: string[] = [];
    const flags = linkFlags(['--muse', '--native-meta', '--gmail', '--contacts', '--self-links', '--output', '--candidates', '--approve'],
      'people', muse, nativeMeta);
    if (flags.has('--approve')) {
      requireValue(flags.has('--candidates') && flags.has('--output') && flags.size === 3 && !muse.length && !nativeMeta.length,
        'Usage: contacts:people-links --candidates <people-link-candidates.json> --approve <1,2,…|all|none> --output <new links.json>');
      const result = api.confirmPeopleLinks(flags.get('--candidates'), flags.get('--approve'), flags.get('--output'));
      process.stdout.write(`Saved ${result.approved} owner-confirmed person/people joining ${result.entries} entries.\n`);
    } else {
      requireValue(muse.length + nativeMeta.length > 0 && flags.has('--output') && !flags.has('--candidates'),
        'Usage: contacts:people-links (--muse <recency.json> | --native-meta <native-meta-<platform>.json>)... [--gmail <gmail.json> --contacts <contacts.csv>] [--self-links <self.json>] --output <fresh review directory>');
      const result = api.peopleLinkCandidates({ muse, nativeMeta, gmail: flags.get('--gmail'), contacts: flags.get('--contacts'),
        selfLinks: flags.get('--self-links'), output: flags.get('--output') });
      process.stdout.write(`Review page saved: ${result.candidates} candidate(s) covering ${result.entries} entries; ${result.bridged} email bridge(s).\n`);
    }
  });
}

function photoLinksCLI(api: Pick<typeof import('./photo-links.ts'), 'confirmPhotoLinks' | 'photoLinkCandidates'>) {
  return linkCLI('Photo', 'photo_links_failed', () => {
    const flags = linkFlags(['--muse', '--photos', '--output', '--candidates', '--approve'], 'photo');
    if (flags.has('--approve')) {
      requireValue(flags.has('--candidates') && flags.has('--output') && flags.size === 3,
        'Usage: contacts:photo-links --candidates <photo-link-candidates.json> --approve <1,2,…|none> --output <new links.json>');
      const result = api.confirmPhotoLinks(flags.get('--candidates'), flags.get('--approve'), flags.get('--output'));
      process.stdout.write(`Saved ${result.links} owner-confirmed photo link(s) from ${result.approved} approved candidate(s).\n`);
    } else {
      requireValue(flags.has('--muse') && flags.has('--photos') && flags.has('--output') && flags.size === 3,
        'Usage: contacts:photo-links --muse <messenger-recency.json> --photos <profile-photos.json> --output <fresh review directory>');
      const result = api.photoLinkCandidates(flags.get('--muse'), flags.get('--photos'), flags.get('--output'));
      process.stdout.write(`Review page saved: ${result.candidates} candidate(s) covering ${result.participants} participant(s); ${result.ambiguous} ambiguous excluded.\n`);
    }
  });
}

function selfLinksCLI(api: Pick<typeof import('./self-links.ts'),
  'confirmSelfLinks' | 'selfLinkCandidates' | 'updateNameRule' | 'saveOwnerNameRule'>) {
  return linkCLI('Self', 'self_links_failed', () => {
    const flags = linkFlags(['--muse', '--name', '--output', '--candidates', '--approve', '--owner-name', '--owner-emails', '--same-name-people',
      '--separate-names', '--update', '--hide', '--show', '--same-as', '--not-same', '--business', '--person'], 'self');
    const edits = ['--hide', '--show', '--same-as', '--not-same', '--business', '--person'];
    requireValue(flags.has('--update') || edits.every(flag => !flags.has(flag)), 'Use --hide, --show, --same-as, --not-same, --business or --person with --update.');
    if (flags.has('--update')) {
      const used = edits.filter(flag => flags.has(flag));
      requireValue(flags.has('--output') && used.length > 0 && flags.size === 2 + used.length,
        'Usage: contacts:self-links --update <owner name rule.json> [--hide <Name A;Name B>] [--show <Name>] [--same-as <Other name=Person name;…>] [--not-same <Other name>] [--business <Name;address>] [--person <Name>] --output <new self.json>');
      const list = (flag: string) => flags.get(flag)?.split(';');
      const result = api.updateNameRule(flags.get('--update'), flags.get('--output'),
        { hide: list('--hide'), show: list('--show'), sameAs: list('--same-as'), notSame: list('--not-same'), business: list('--business'),
          person: list('--person') });
      process.stdout.write(`Saved name rule: ${result.hidden} name(s) hidden from the chart, ${result.sameAs} same-person name(s), ${result.business} business name(s), ${result.person} marked not a business.\n`);
    } else if (flags.has('--owner-name')) {
      const sameName = flags.get('--same-name-people');
      requireValue(flags.has('--output') && (sameName === undefined || sameName === 'on') &&
        (!flags.has('--separate-names') || sameName === 'on') &&
        flags.size === 2 + ['--owner-emails', '--same-name-people', '--separate-names'].filter(flag => flags.has(flag)).length,
        'Usage: contacts:self-links --owner-name <your exact display name> [--owner-emails <a@x,b@y>] [--same-name-people on [--separate-names <Name A;Name B>]] --output <new self.json>');
      api.saveOwnerNameRule(flags.get('--owner-name'), flags.get('--output'), {
        ownerAddresses: flags.has('--owner-emails') ? flags.get('--owner-emails').split(',') : [],
        sameName: sameName === 'on' ? { separateNames: flags.has('--separate-names') ? flags.get('--separate-names').split(';') : [] } : null });
      process.stdout.write(`Saved owner name rule: everyone with exactly your name is treated as you${
        sameName === 'on' ? '; chat entries with the same name are one person unless listed as separate' : ''}.\n`);
    } else if (flags.has('--approve')) {
      requireValue(flags.has('--candidates') && flags.has('--output') && flags.size === 3,
        'Usage: contacts:self-links --candidates <self-link-candidates.json> --approve <1,2,…|all|none> --output <new self.json>');
      const result = api.confirmSelfLinks(flags.get('--candidates'), flags.get('--approve'), flags.get('--output'));
      process.stdout.write(`Saved ${result.approved} owner-confirmed self slot(s).\n`);
    } else {
      requireValue(flags.has('--muse') && flags.has('--name') && flags.has('--output') && flags.size === 3,
        'Usage: contacts:self-links --muse <messenger-recency.json> --name <your display name> --output <fresh review directory>');
      const result = api.selfLinkCandidates(flags.get('--muse'), flags.get('--name'), flags.get('--output'));
      process.stdout.write(`Review page saved: ${result.candidates} candidate slot(s); ${result.withoutChatId} without chat ID excluded.\n`);
    }
  });
}

export { peopleLinksCLI, photoLinksCLI, selfLinksCLI };
