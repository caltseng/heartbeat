export function profileBadge(initials: string, uri?: string | null) {
  const badge = document.createElement('span');
  badge.className = 'avatar';
  badge.setAttribute('aria-hidden', 'true');
  badge.textContent = initials;
  if (uri) {
    const image = document.createElement('img');
    image.alt = '';
    image.addEventListener('error', () => image.remove(), { once: true });
    image.src = uri;
    badge.append(image);
  }
  return badge;
}

export const PROFILE_BADGE_STYLE = `.avatar{position:relative;overflow:hidden;flex:none}
.avatar>img,.avatar>svg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}
.avatar-heading{display:flex;gap:8px;align-items:center}`;
