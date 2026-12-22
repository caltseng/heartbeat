import { escape, jsonForHtml } from '../core/lib.ts';
import { PLATFORMS } from '../model/connection-graph.ts';
import type { ContactSnapshot } from '../model/contact-data.ts';
import type { ActivityRow } from './activity-summary.ts';
import type { groupTagData } from './group-tag-panel.ts';
import { QUICK_TAG_HASH } from '../model/triage-sync-protocol.ts';
import { icon, type WorkspaceChrome } from './workspace-ui.ts';

const shortDay = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' });

export function homePage(snapshot: ContactSnapshot, chrome: WorkspaceChrome, activity: ActivityRow[], reach: string,
  { grouping, latestSavedDay = activity[0]?.day }: {
    grouping?: ReturnType<typeof groupTagData>;
    latestSavedDay?: string;
  } = {}): string {
  const contacts = new Map(snapshot.contacts.map(contact => [contact.id, contact]));
  const groups = (grouping?.groups ?? []).map(group => ({
    id: group.id, name: group.name, keys: group.members.flatMap(member => {
      const contact = contacts.get(member.contactId);
      return contact?.sheet && !member.owner ? [contact.sourceKey] : [];
    })
  })).filter(group => group.keys.length);
  const recent = new Map<string, [key: string, day: string, source: string]>();
  for (const row of activity) if (row.direct && row.contactKey && !recent.has(row.contactKey))
    recent.set(row.contactKey, [row.contactKey, row.day, PLATFORMS[row.platform]]);
  let hasGroupDates = false;
  for (const { key, groupDate } of chrome.people) if (groupDate) {
    hasGroupDates = true;
    const prior = recent.get(key);
    if (!prior || groupDate.day > prior[1]) recent.set(key, [key, groupDate.day, groupDate.source]);
    if (!latestSavedDay || groupDate.day > latestSavedDay) latestSavedDay = groupDate.day;
  }
  const tile = (href: string, mark: 'link' | 'sync', title: string, subtitle: string) =>
    `<a class="ui-link ui-tile${mark === 'sync' ? ' ui-tile-warm' : ''}" href="${href}">
<span class="ui-tile-icon">${icon(mark)}</span><span><strong class="ui-ellipsis" title="${escape(title)}">${escape(title)}</strong><small>${subtitle}</small></span>${icon('chev')}</a>`;
  return `${reach}
<div class="home-grid home-section">
<section class="panel" aria-labelledby="home-tag-heading"><div class="home-panel-heading">${icon('tag')}<h2 id="home-tag-heading">Tagging</h2></div>
${snapshot.sheet ? `<div id="home-tag-stats" hidden><div class="home-tag-numbers"><strong id="home-tagged"></strong> of <span id="home-tag-total"></span> people tagged</div>
<progress class="home-progress" id="home-tag-progress" max="1" value="0" aria-label="Tagging progress"></progress>
<div class="home-tag-footer"><span id="home-tag-left"></span><a id="home-tag-start" class="ui-button ui-primary" href="triage.html${QUICK_TAG_HASH}">${icon('bolt')}Start Quick tag</a></div>
<div class="home-tag-group" id="home-tag-group" hidden><span class="ui-couple home-tag-group-members" aria-hidden="true"></span>
<div><strong></strong><small></small></div>
<button type="button" class="ui-button">${icon('users')}Group details</button></div></div>
<p class="ui-empty" id="home-tag-empty" hidden></p>` :
    `<p class="ui-empty">${icon('tag')}Tagging is available with a saved Sheet.</p>`}</section>
<section class="panel" aria-labelledby="home-recent-heading"><div class="home-panel-heading">${icon('clock')}<h2 id="home-recent-heading">Recently in touch</h2><a class="ui-link" href="activity.html">Activity</a></div>
<p class="home-recent-description">${hasGroupDates ? 'One-to-one and group chats' : 'One-to-one chats'}${latestSavedDay ? `, as of ${shortDay.format(new Date(latestSavedDay))}` : ''}</p>
<div id="home-recent"></div><p class="ui-empty" id="home-recent-empty" hidden>${icon('clock')}No recent contact with saved people yet.</p></section>
</div>
<section class="home-section" aria-labelledby="home-attention-heading"><h2 id="home-attention-heading">Needs a look</h2>
<div class="home-tiles" id="home-tiles">${tile('link-people.html', 'link',
    `${chrome.reviewCount} ${chrome.reviewCount === 1 ? 'link needs' : 'links need'} a look`, 'Review links')
    .replace('<a ', chrome.reviewCount ? '<a data-review-tile ' : '<a data-review-tile hidden ')}</div>
<template id="home-source-template">${tile('sources.html', 'sync', '', '')}</template>
<p class="ui-empty" id="home-attention-empty" hidden>${icon('check')}Nothing needs your attention right now.</p></section>
<script id="home-recent-data" type="application/json">${jsonForHtml([...recent.values()].sort((a, b) => b[1].localeCompare(a[1])))}</script>
<script id="home-groups" type="application/json">${jsonForHtml(groups)}</script>`;
}
