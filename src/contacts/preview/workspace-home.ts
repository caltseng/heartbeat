import { escape, jsonForHtml } from '../core/lib.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import { initials } from '../model/connection-identity.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ActivityRow } from './activity-summary.ts';
import type { groupTagData } from './group-tag-panel.ts';
import { QUICK_TAG_HASH } from './quick-tag.ts';
import { avatarTone, icon, type WorkspaceChrome } from './workspace-ui.ts';

export function homePage(snapshot: ContactSnapshot, chrome: WorkspaceChrome, activity: ActivityRow[], reach: string,
  grouping?: ReturnType<typeof groupTagData>): string {
  const contacts = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  const groups = (grouping?.groups ?? []).map(group => ({
    name: group.name, route: group.route, keys: group.members.flatMap(member => {
      const contact = contacts.get(member.contactId);
      return contact?.sheet && !member.owner ? [contact.sourceKey] : [];
    })
  })).filter(group => group.keys.length);
  const unique = new Map<string, ActivityRow>();
  for (const row of activity) if (row.name && !unique.has(row.id)) unique.set(row.id, row);
  const recent = [...unique.values()].map(row => ({
    key: row.contactKey, name: row.name, initials: initials(row.name), tone: avatarTone(row.name),
    business: row.businessTag, day: row.day, source: PLATFORMS[row.platform],
    thread: !row.direct, chats: [{ day: row.day, source: PLATFORMS[row.platform],
      label: row.direct ? 'Direct' : row.group ? 'Group chat' : 'Unlinked conversation' }]
  }));
  const tile = (href: string, mark: 'link' | 'sync', title: string, subtitle: string, status = '') =>
    `<a class="ui-tile${mark === 'sync' ? ' ui-tile-warm' : ''}" href="${href}"${status}>
<span class="ui-tile-icon">${icon(mark)}</span><span><strong class="ui-ellipsis" title="${escape(title)}">${escape(title)}</strong><small>${subtitle}</small></span>${icon('chev')}</a>`;
  return `${reach}
<div class="home-grid home-section">
<section class="panel" aria-labelledby="home-tag-heading"><div class="home-panel-heading">${icon('tag')}<h2 id="home-tag-heading">Tagging</h2></div>
${snapshot.sheet ? `<div id="home-tag-stats" hidden><div class="home-tag-numbers"><strong id="home-tagged"></strong> of <span id="home-tag-total"></span> people tagged</div>
<progress class="home-progress" id="home-tag-progress" max="1" value="0" aria-label="Tagging progress"></progress>
<div class="home-tag-footer"><span id="home-tag-left"></span><a id="home-tag-start" class="ui-button ui-primary" href="triage.html${QUICK_TAG_HASH}">${icon('bolt')}Start Quick tag</a></div>
<div class="home-tag-group" id="home-tag-group" hidden><span class="ui-couple home-tag-group-members" aria-hidden="true"></span>
<div><strong class="ui-ellipsis"></strong><small></small></div>
<a class="ui-button" href="triage.html">${icon('tag')}Tag group</a></div></div>
<p class="ui-empty" id="home-tag-empty" hidden></p>` :
    `<p class="ui-empty">${icon('tag')}Tagging is available with a saved Sheet.</p>`}</section>
<section class="panel" aria-labelledby="home-recent-heading"><div class="home-panel-heading">${icon('clock')}<h2 id="home-recent-heading">Recently active</h2><a href="activity.html">Activity</a></div>
<div id="home-recent"></div><p class="ui-empty" id="home-recent-empty" hidden>${icon('clock')}Recent conversations will appear here.</p></section>
</div>
<section class="home-section" aria-labelledby="home-attention-heading"><h2 id="home-attention-heading">Needs a look</h2>
<div class="home-tiles">${chrome.reviewCount ? tile('link-people.html', 'link',
    `${chrome.reviewCount} possible same-person ${chrome.reviewCount === 1 ? 'link' : 'links'}`, 'Review suggested matches') : ''}
${tile('sources.html#data-sources', 'sync', 'Check saved sources', 'Refresh to update dates and names', ' id="home-source-tile" hidden')}</div>
<p class="ui-empty" id="home-attention-empty" hidden>${icon('check')}Nothing needs your attention right now.</p></section>
<script id="home-recent-data" type="application/json">${jsonForHtml(recent)}</script>
<script id="home-groups" type="application/json">${jsonForHtml(groups)}</script>`;
}
