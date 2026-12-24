export const WORKSPACE_STYLE = `
:root{--bg:#f7f3ec;--surface:#fffdf9;--sunken:#f4efe6;--line:#e9e1d3;--line-soft:#f1ebe1;
--text:#1f2a29;--text-2:#3b4644;--fg:var(--text);--muted:#676c66;--accent:#2f5d50;--accent-hover:#284f44;
--accent-soft:#e4eee8;--accent-line:#cfe0d6;--warm:#e0953a;--warm-soft:#faecd9;--count:#efe8dc;
--warm-text:#78431b;--warm-icon:#9a531c;
--font:"Segoe UI Variable","Segoe UI",system-ui,sans-serif;--text-display:24px;--text-title:20px;--text-heading:16px;
--text-body:14px;--text-small:12.5px;--text-caption:11px;--leading-body:1.5;--leading-small:1.4;--leading-heading:1.25;
--space-1:4px;--space-2:6px;--space-3:12px;--space-grid:14px;--space-card:16px;--space-section:24px;--space-edge:28px;
--radius-panel:16px;--radius-input:12px;--radius-button:10px;--radius-pill:999px;
--shadow-card:0 1px 2px #55401d0d,0 2px 8px #55401d0a;--shadow-side:-4px 0 24px #55401d0a;
--sidebar-width:228px;--side-width:clamp(288px,25vw,360px);--control:36px;--icon-button:34px;--workspace-top:0px;--motion:120ms;
--sidebar-surface:#faf7f1;--on-accent:#fff;--focus:var(--accent);color-scheme:light}
@media(prefers-color-scheme:dark){
:root{color-scheme:dark;--bg:#211f1b;--surface:#2a2722;--sunken:#343029;--line:#625746;--line-soft:#443c31;
--text:#f4efe6;--text-2:#e2dacd;--muted:#c0b6a7;--accent:#a8d6c1;--accent-hover:#c2e8d6;--on-accent:#172e25;
--accent-soft:#30493e;--accent-line:#526f60;--warm:#edb061;--warm-soft:#463520;--count:#433b30;--sidebar-surface:#26231e;
--warm-text:#f0c38a;--warm-icon:var(--warm-text)}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font:var(--text-body)/var(--leading-body) var(--font);
display:grid;grid-template-columns:var(--sidebar-width) minmax(0,1fr);min-height:100vh}
main{min-width:0;padding:var(--space-section) var(--space-edge)}
h1,h2,h3{font-weight:700;line-height:var(--leading-heading)}h1{font-size:var(--text-display);margin:0}
h2{font-size:var(--text-title);margin:0 0 var(--space-2)}h3{font-size:var(--text-heading);margin:0}
p{margin:var(--space-2) 0 var(--space-card)}.muted,small{color:var(--muted)}
small{display:block}.muted,small,.notice,details{font-size:var(--text-small);line-height:var(--leading-small)}
a{color:var(--accent)}button{cursor:pointer}button:disabled{opacity:.62;cursor:not-allowed}
:where(button,.ui-input,.ui-select,.ui-file,.ui-check){font:inherit;color:inherit}
:where(.ui-input,.ui-select,.ui-file){width:100%;min-width:0;min-height:44px;border:1px solid var(--line);
border-radius:var(--radius-input);padding:var(--space-3);background:var(--surface)}
:where(.ui-input,.ui-select,.ui-file):hover:not(:disabled){border-color:var(--accent)}
textarea.ui-input{resize:vertical}
.ui-check{width:1rem;height:1rem;flex:none;accent-color:var(--accent)}
.ui-file::file-selector-button{margin-inline-end:var(--space-2);font:inherit;color:var(--accent);background:var(--accent-soft);
border:1px solid var(--accent-line);border-radius:var(--radius-button);padding:var(--space-1) var(--space-3);cursor:pointer}
.ui-link:hover{text-decoration-thickness:2px}
:where(a,button,input,select,textarea,summary,[tabindex]):focus-visible{outline:2px solid var(--focus);outline-offset:2px}
[hidden]{display:none!important}details{margin:var(--space-grid) 0}
:where(.ui-disclosure){cursor:pointer;font-weight:600;border-radius:var(--radius-button);min-height:var(--control);align-content:center}
.ui-disclosure:hover{background:var(--sunken)}
.ui-disclosure:active{background:var(--accent-line)}
.ui-icon{width:17px;height:17px;flex:none}
.ui-ellipsis{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card,.panel,.ui-tile,.home-reach .reach-out-item,.home-reach .reach-out-exiting{
background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-panel);box-shadow:var(--shadow-card);padding:var(--space-card);min-width:0}
.panel+.panel{margin-top:var(--space-section)}
.ui-label{font-size:var(--text-caption);letter-spacing:.065em;text-transform:uppercase;color:var(--muted)}
.ui-button,.ui-icon-button,.app-sidebar nav a,.app-nav-unavailable{
display:inline-flex;align-items:center;gap:var(--space-2);min-height:var(--control);padding:0 var(--space-3);
border:1px solid var(--accent-line);border-radius:var(--radius-button);background:var(--accent-soft);
color:var(--accent);font-weight:600;text-decoration:none;white-space:nowrap;transition:background var(--motion) ease-out}
:where(button.ui-button){justify-content:center}
.ui-button:hover,.ui-icon-button:hover{background:var(--sunken)}
.ui-button:active,.ui-icon-button:active,details[open]>summary.ui-icon-button{background:var(--accent-line)}
.ui-primary{background:var(--accent);color:var(--on-accent);border-color:var(--accent)}.ui-primary:hover,.ui-primary:active{background:var(--accent-hover)}
.ui-icon-button{width:var(--icon-button);min-height:var(--icon-button);padding:0;justify-content:center;border-color:var(--line);background:var(--surface);color:var(--text-2)}
summary.ui-icon-button{cursor:pointer;list-style:none}
summary.ui-icon-button::-webkit-details-marker{display:none}
.ui-ghost{background:none;border-color:transparent}
.ui-quiet{width:max-content;max-width:100%;background:transparent;border-color:transparent;color:var(--muted);
padding:var(--space-1) 0;text-align:start;white-space:normal}
.ui-quiet:is(:hover,:active){color:var(--text);text-decoration:underline}
.ui-chip-list{display:flex;gap:var(--space-2);flex-wrap:wrap}
.ui-chip{display:inline-flex;align-items:center;gap:var(--space-2);max-width:100%;min-height:28px;
border:1px solid var(--line);border-radius:var(--radius-pill);padding:0 var(--space-3);font-size:var(--text-small);font-weight:600;background:var(--surface)}
.ui-chip::before{content:"";width:7px;height:7px;flex:none;border-radius:50%;background:var(--accent)}
.ui-chip-plain::before{content:none}
button.ui-chip:not(:disabled):hover{border-color:var(--accent)}
button.ui-chip:is(:active,[aria-pressed="true"]){background:var(--accent-soft);border-color:var(--accent-line);color:var(--accent)}
.ui-avatar{--avatar-size:32px;display:inline-grid;place-items:center;position:relative;flex:none;
width:var(--avatar-size);height:var(--avatar-size);border-radius:50%;background:var(--avatar-color,var(--accent));color:#fff;font-weight:700;font-size:calc(var(--avatar-size)*.38);line-height:1}
.ui-avatar-large{--avatar-size:56px}.ui-avatar img{position:absolute;inset:0;width:100%;height:100%;border-radius:inherit;object-fit:cover}
.ui-tone-0{--avatar-color:#a76652}.ui-tone-1{--avatar-color:#607d64}.ui-tone-2{--avatar-color:#5a7997}
.ui-tone-3{--avatar-color:#8b6b96}.ui-tone-4{--avatar-color:#937135}.ui-tone-5{--avatar-color:#427477}
.ui-tone-6{--avatar-color:#b05d72}.ui-tone-7{--avatar-color:#807563}.ui-tone-8{--avatar-color:#6074ae}.ui-tone-9{--avatar-color:#677238}
.ui-couple{display:flex;align-items:center;flex:none}.ui-couple .ui-avatar{--avatar-size:36px}
.ui-couple .ui-avatar+.ui-avatar{margin-left:-4px;box-shadow:0 0 0 2px var(--surface)}
:where(.ui-row){display:flex;align-items:center;min-height:48px;gap:var(--space-3);padding:var(--space-2) 0;width:100%;
border:0;border-bottom:1px solid var(--line-soft);background:transparent;text-align:left;min-width:0}
:is(button,[role=option]).ui-row:hover{background:var(--sunken)}
:is(button,[role=option]).ui-row:is(:active,[aria-current=true],[aria-selected=true]){background:var(--accent-soft)}
:where(.ui-row):last-child{border-bottom-color:transparent}
.ui-row-copy{flex:1;min-width:0;line-height:1.25}.ui-row>small{margin-left:auto;white-space:nowrap}
.ui-empty{display:flex;align-items:center;gap:var(--space-2);color:var(--muted);margin:0;padding:var(--space-3) 0}
.app-sidebar{position:sticky;top:0;min-width:0;height:100vh;height:100dvh;overflow:auto;align-self:start;display:flex;flex-direction:column;
padding:var(--space-3);border-right:1px solid var(--line);background:var(--sidebar-surface);z-index:4}
.app-brand-row{display:flex;align-items:center;gap:var(--space-2);padding:6px 12px 16px}
.app-brand{display:inline-flex;align-items:center;justify-content:center;min-width:0;min-height:38px;border-radius:var(--radius-button)}
.app-brand:hover{background:var(--sunken)}.app-brand:active{background:var(--accent-soft)}
.app-brand picture{min-width:0}
.app-brand img{display:block;width:162px;max-width:100%;height:auto}
.app-mobile-title,.app-menu,.app-mobile-search{display:none}
.site-nav ul{display:grid;gap:2px;padding:0;margin:0;list-style:none}
.app-sidebar nav a,.app-nav-unavailable{display:flex;min-height:40px;gap:var(--space-3);background:none;
border-color:transparent;color:var(--text);font-weight:600}
.app-sidebar nav a:not([aria-current]):hover{background:var(--sunken)}
.app-sidebar nav a:not([aria-current]):active{background:var(--accent-line)}
.app-sidebar nav a[aria-current="page"]{background:var(--accent);color:var(--on-accent)}
.app-sidebar nav a[aria-current="page"]:hover{background:var(--accent-hover)}
.app-sidebar nav a[aria-current="page"]:active{background:var(--text)}
.app-nav-unavailable{color:var(--muted);cursor:default}
.app-nav-label{margin:24px 12px 3px;color:var(--muted);font-size:var(--text-caption);font-weight:700;letter-spacing:.065em;text-transform:uppercase}
.ui-count{margin-left:auto;padding:0 8px;border-radius:var(--radius-pill);background:var(--count);color:var(--text-2);font-size:var(--text-caption)}
.ui-attention{margin-left:auto;margin-right:8px;width:8px;height:8px;border-radius:50%;background:var(--warm);box-shadow:0 0 0 1px #8b551e}
.app-sheet-status{margin-top:auto;display:flex;align-items:center;gap:var(--space-2);padding:var(--space-3);
border:1px solid var(--line);border-radius:var(--radius-input);background:var(--surface);font-size:var(--text-small)}
.app-sheet-status .ui-icon{color:var(--accent)}
.app-sheet-status > span{flex:1;min-width:0}
.app-sheet-status[data-save-status]{flex-wrap:wrap}
.app-sheet-status #workspace-save-warning{flex:0 0 100%;order:1;margin:0;color:var(--text-2)}
.app-sheet-status #workspace-save-ack{order:2}
@media(min-width:900px){
  .app-sheet-status:has(#workspace-save-retry:not([hidden]),#workspace-save-approve:not([hidden])) > span{flex-basis:calc(100% - 32px)}
}
.app-sheet-status [hidden],.app-sheet-status[hidden]{display:none}
.app-main-head{display:flex;justify-content:space-between;align-items:center;gap:var(--space-grid);margin-bottom:var(--space-card)}
.app-head-actions{display:flex;align-items:center;gap:var(--space-2);min-width:0}
.app-head-actions [data-business-saves]{flex:none}
.app-head-actions:has([data-business-saves]:not([hidden])) .app-find{flex:0 1 280px;min-width:0}
@media(min-width:900px){body:has(.app-saves-open:not([hidden])) [data-business-saves]{display:none}}
.recent-save-list{list-style:none;margin:0;padding:0}
.recent-save{display:flex;align-items:center;justify-content:space-between;gap:var(--space-3);
min-height:48px;padding:var(--space-2) 0;border-bottom:1px solid var(--line-soft)}
.recent-save .ui-icon-button{flex:none}.recent-save-status:empty{display:none}
[data-workspace-page="home"] .app-main-head{margin-bottom:0}
.home-heading p,.app-page-heading p{margin:var(--space-1) 0 0}
.app-page-heading{min-width:0}
.app-find{background:var(--surface);border-color:var(--line);color:var(--muted);font-weight:400;min-width:min(100%,280px);
min-height:40px;border-radius:var(--radius-input);flex:none}
.app-find kbd{margin-left:auto;padding:var(--space-1) var(--space-2);color:var(--text-2);background:var(--sunken);border:1px solid var(--line);border-radius:6px}
.app-side{display:none}
@media(min-width:1360px){
body{grid-template-columns:var(--sidebar-width) minmax(0,1fr) var(--side-width)}
.app-side{display:block;position:sticky;top:0;align-self:start;
height:100vh;height:100dvh;overflow:auto;background:var(--surface);border-left:1px solid var(--line);box-shadow:var(--shadow-side);padding:20px 22px}
.graph-layout [data-inline-empty]{display:none}
}
.app-side,.app-sheet{overflow-wrap:anywhere}
.app-side-empty{display:grid;justify-items:center;align-content:center;color:var(--muted);text-align:center;height:100%}
.app-side-empty .ui-icon{width:24px;height:24px}.app-side-empty p{margin:var(--space-2) 0 0}
.app-dialog{width:min(480px,calc(100% - 32px));max-width:none;max-height:80vh;max-height:80dvh;overflow:auto;padding:var(--space-card);
border:1px solid var(--line);border-radius:var(--radius-panel);color:var(--text);background:var(--surface)}
.app-dialog::backdrop{background:#1f2a2966}
.app-dialog-heading{display:flex;align-items:center;gap:var(--space-3);margin-bottom:var(--space-card)}
.app-dialog-heading>div{min-width:0;overflow-wrap:anywhere}
.app-dialog-heading h2{margin:0}.app-dialog-heading button{margin-left:auto;align-self:flex-start}
.app-sheet{position:fixed;inset:auto 0 0;margin:0;width:100%;z-index:5;padding:var(--space-card) var(--space-card) max(var(--space-card),env(safe-area-inset-bottom));border-radius:var(--radius-panel) var(--radius-panel) 0 0}
@media(min-width:900px){.app-sheet{inset:var(--space-section) 0 var(--space-section) auto;width:var(--side-width);max-height:none;
border-radius:var(--radius-panel) 0 0 var(--radius-panel);box-shadow:var(--shadow-side)}.app-sheet::before{display:none}}
.app-sheet[open]{animation:app-sheet-in 200ms ease-out}
@keyframes app-sheet-in{from{transform:translateY(20px);opacity:0}to{transform:none;opacity:1}}
.app-sheet::before{content:"";display:block;width:34px;height:4px;border-radius:var(--radius-pill);background:var(--line);margin:0 auto var(--space-3)}
.app-last-talk,.app-dialog p:empty{margin:0}.app-action-status:empty{display:none}
.contact-date-line{display:block;white-space:normal;overflow-wrap:anywhere}
.app-selection{display:grid;grid-template-columns:minmax(0,1fr);align-content:start;gap:var(--space-card);min-width:0}
.app-selection .app-dialog-heading{margin:0}
.app-selection .ui-icon-button{flex:none}
.app-selection-avatar{flex:none}
.app-selection-avatar>.ui-avatar{--avatar-size:54px}
.app-selection h3{margin-bottom:var(--space-2)}
.app-selection>:is(.app-chats,.app-contact,.app-members,.app-platforms,.app-platform-section,.app-selection-extra,#connection-tag-row,.app-tags),
.app-selection #connection-content>section{border-top:1px solid var(--line-soft);padding-top:var(--space-3)}
.app-selection .app-selection-link{justify-self:start}
.app-selection-extra p,.app-selection-extra details,.app-action-status{margin:0}
.app-selection-extra details{padding-top:var(--space-2)}
.app-selection-extra p+p{margin-top:var(--space-2)}
.app-members .ui-button{margin-bottom:var(--space-1)}
.app-selection .ui-row{min-height:42px}.app-methods{display:flex;flex-wrap:wrap;gap:var(--space-2)}
.app-methods:empty{display:none}
.app-person-actions{width:100%;display:flex;gap:var(--space-2);align-items:start;flex-wrap:wrap}
.app-person-actions>button{width:100%;justify-content:center}
.app-person-tools{display:flex;align-items:flex-start;justify-content:flex-end;flex-wrap:wrap;gap:var(--space-2);margin-inline-start:auto}
.app-person-tools details{margin:0}.app-person-tools summary{list-style:none}.app-person-tools summary::-webkit-details-marker{display:none}
.app-person-tools details[open]{display:flex;flex-wrap:wrap;gap:var(--space-1);max-width:100%}
.app-person-tools details.app-person-menu[open]{display:grid;justify-items:end}
.app-person-menu-options{display:grid;
gap:var(--space-1);padding:var(--space-1);background:var(--surface);border:1px solid var(--line);border-radius:var(--radius-input)}
.app-person-menu-options button{justify-content:flex-start}
.app-person-actions .reach-out-method-links{display:flex;gap:var(--space-1);align-items:center;flex-wrap:wrap}
.app-person-actions .connection-methods{min-width:0}.app-person-actions .connection-methods:empty{display:none}
.app-person-actions .connection-methods a:has(span){width:auto;max-width:100%;padding-inline:var(--space-2);overflow-wrap:anywhere;white-space:normal}
.app-selection .ui-chip{min-width:0;overflow-wrap:anywhere}
.app-selection #connection-tags{margin:0;color:var(--muted);font-size:var(--text-small);overflow-wrap:anywhere}
.app-selection .ui-chip.inherited{border-style:dashed;color:var(--muted);background:var(--sunken)}
.app-selection .ui-chip.inherited::before{background:var(--muted)}
.connection-tag-heading{display:flex;gap:var(--space-2);align-items:center;justify-content:space-between;margin-bottom:var(--space-2)}
.app-selection .connection-tag-heading h3{margin:0}
#connection-edit-tags[aria-expanded="true"]{background:var(--accent-soft)}
#connection-tag-editor{display:grid;grid-template-columns:minmax(0,1fr);gap:var(--space-3);
padding:var(--space-3);border:1px solid var(--line);border-radius:var(--radius-input);background:var(--surface)}
.connection-tag-search{display:grid;gap:var(--space-2);font-weight:600}
#connection-tag-filter{min-width:0;font-weight:400}
#connection-tag-editor>:is(p,.tag-actions){margin:0}
#connection-tag-editor .tag-choices{max-height:15rem;overflow:auto;padding:4px;margin:-4px}
#connection-tag-editor .tag-choice{flex:none;max-width:100%;min-height:28px;border-radius:var(--radius-pill);font-weight:600}
#connection-tag-editor .tag-choice>span{min-width:0;overflow-wrap:anywhere}
#connection-tag-editor .tag-choice[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
#connection-tag-editor .tag-choice[aria-pressed="true"]:not(:disabled):is(:hover,:active){background:var(--accent-hover)}
#connection-tag-editor .tag-choice .ui-icon{width:16px;height:16px}
#connection-tag-editor .tag-faith{display:flex;align-items:center;gap:var(--space-2);min-height:var(--control);font-weight:600;cursor:pointer}
#connection-tag-editor .tag-faith input{flex:none;width:18px;height:18px;min-height:0;margin:0;padding:0;accent-color:var(--accent)}
.ui-source-mark{display:inline-flex;align-items:center;justify-content:center;width:18px;height:18px;flex:none;
border-radius:50%;background:var(--accent);color:var(--on-accent);font-size:10px;font-weight:700}
.ui-source-gmail{background:#a92125}.ui-source-messenger,.ui-source-groupme{background:#1259a0}
.ui-source-instagram{background:#a8296e}
.ui-source-chip::before{display:none}
@media(max-width:899px){
#connection-tag-editor button,#connection-tag-editor .tag-choice,#connection-tag-saving button,#connection-tag-saving a,#connection-tag-saving summary{min-height:44px}
#connection-tag-editor .tag-choices{max-height:clamp(5rem,16dvh,9rem)}
}
.home-section{margin-top:var(--space-section)}
.home-grid,.home-tiles{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--space-grid)}
.home-grid .panel+.panel{margin:0}
.home-section h2,.home-grid h2{font-size:var(--text-heading);margin:0}
.home-panel-heading{display:flex;align-items:center;gap:var(--space-2);margin-bottom:var(--space-3)}
.home-panel-heading .ui-icon{color:var(--muted)}.home-panel-heading a{margin-left:auto}
.home-recent-description{color:var(--muted);font-size:var(--text-small);margin:0 0 var(--space-2)}
.home-tag-numbers{display:flex;align-items:baseline;gap:var(--space-2);color:var(--muted)}
.home-tag-numbers>strong{font-size:28px;color:var(--text);line-height:1.2}
.home-progress{display:block;width:100%;height:8px;border:0;appearance:none;margin:var(--space-3) 0;overflow:hidden;
border-radius:var(--radius-pill);background:var(--count);color:var(--accent)}
.home-progress::-webkit-progress-bar{background:var(--count)}.home-progress::-webkit-progress-value{background:var(--accent);border-radius:var(--radius-pill)}
.home-progress::-moz-progress-bar{background:var(--accent);border-radius:var(--radius-pill)}
.home-tag-footer,.home-tag-group{display:flex;align-items:center;flex-wrap:wrap;gap:var(--space-2);color:var(--muted)}
.home-tag-footer .ui-button,.home-tag-group .ui-button{margin-left:auto}
.home-tag-group{background:var(--sunken);border-radius:var(--radius-input);margin-top:var(--space-card);padding:var(--space-3)}
.home-tag-group>div{flex:1 1 8rem;min-width:0;overflow-wrap:anywhere}
.home-tag-group strong{display:block;color:var(--text)}
.home-tag-group-members .ui-avatar{--avatar-size:30px;box-shadow:none}
.home-tiles{margin-top:var(--space-3)}
.ui-tile{display:flex;align-items:center;gap:var(--space-3);color:var(--text);text-decoration:none}
.ui-tile:hover,.ui-tile:active{background:var(--sunken)}.ui-tile>span:nth-child(2){flex:1;min-width:0}
.ui-tile-icon{display:grid;place-items:center;width:38px;height:38px;flex:none;border-radius:var(--radius-button);background:var(--accent-soft);color:var(--accent)}
.ui-tile-warm .ui-tile-icon{background:var(--warm-soft);color:var(--warm-icon)}
.ui-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
.ui-toggle{display:inline-flex;align-items:center;gap:var(--space-2);min-height:var(--control);padding:0 var(--space-3);border:1px solid var(--line);
border-radius:var(--radius-pill);background:var(--surface);color:var(--text-2);font-weight:600;white-space:nowrap;transition:background var(--motion) ease-out}
.ui-toggle:hover{background:var(--sunken)}.ui-toggle:active{background:var(--accent-line)}
.ui-toggle[aria-pressed="true"]{background:var(--accent);border-color:var(--accent);color:var(--on-accent)}
.ui-toggle[aria-pressed="true"]:hover{background:var(--accent-hover)}
.ui-toggle[aria-pressed="true"]:active{background:var(--accent-hover)}
.ui-empty-state,.ui-error-state{display:grid;justify-items:center;gap:var(--space-3);padding:48px var(--space-card);text-align:center;color:var(--muted)}
.ui-empty-state>.ui-icon,.ui-error-state>.ui-icon{width:28px;height:28px}.ui-empty-state p,.ui-error-state p{margin:0;max-width:40ch}
.ui-empty-state h2{margin:0;font-size:var(--text-heading);color:var(--text)}.ui-error-state{color:var(--text-2)}
.ui-empty-state[hidden],.ui-error-state[hidden]{display:none}
.about-data{margin-top:var(--space-section);overflow-wrap:anywhere}.footer,.source-summary{color:var(--muted);font-size:var(--text-small)}
.about-data p:last-child{margin-bottom:var(--space-2)}
@media(max-width:899px){
:root{--control:44px;--icon-button:44px;--workspace-top:calc(var(--control) + 2 * var(--space-2) + 1px)}
html{scroll-padding-top:var(--workspace-top)}
body{display:block}main{padding:var(--space-card)}.app-find{display:none}
.app-sidebar{height:auto;max-height:100dvh;padding:0 var(--space-card);border-right:0;border-bottom:1px solid var(--line)}
.app-brand-row{padding:var(--space-2) 0}.app-brand{flex:none;width:44px;min-height:44px}.app-brand img{width:28px}
.app-mobile-title{display:block;margin-inline:auto;font-weight:600}
.app-menu,.app-mobile-search{display:inline-flex}.site-nav,.app-sheet-status:not([data-save-status]){display:none}
.app-sheet-status[data-save-status]{padding:0 var(--space-2);margin-bottom:var(--space-2);min-height:32px}
.app-sheet-status:has(#workspace-save-approve:not([hidden])) > span{flex-basis:100px}
.app-sheet-status[data-save-status] button{min-height:var(--control)}
.app-nav-open .site-nav,.app-nav-open .app-sheet-status{margin-bottom:var(--space-3)}
.app-nav-open .site-nav{display:block}.app-nav-open .app-sheet-status:not([hidden]){display:flex}
.app-sidebar nav a,.app-nav-unavailable{min-height:44px}
.home-grid,.home-tiles{grid-template-columns:minmax(0,1fr)}
.app-selection .ui-row{min-height:44px}
.home-panel-heading a{display:inline-flex;align-items:center;min-height:var(--control)}
details.panel>summary,[data-workspace-page="activity"] .about-data>details>summary{min-height:var(--control);align-content:center}
}
@media(prefers-reduced-motion:reduce){.ui-button,.ui-icon-button,.ui-toggle,.app-find,.app-sidebar nav a{transition:none}.app-sheet[open]{animation:none}}
`;
