// Appearance-only preference for the private owner panel. Nothing in this
// module sends requests, reads appointment data, or changes access controls.
const themeStyle=`<style id="santino-theme-style">
.theme-bar{padding:6px 17px 8px;display:flex;justify-content:flex-end;align-items:center}
.theme-control{display:inline-flex;flex-wrap:nowrap;gap:7px;align-items:center;border:1px solid var(--line);border-radius:999px;background:var(--card);color:var(--white);padding:6px 10px 6px 13px;max-width:100%;font-weight:600;font-size:.94rem;min-height:44px}
.theme-control svg{display:block;color:var(--lime);width:17px;height:17px;flex:none}
#santino-theme-select{color:inherit;background:transparent;border:0;font:600 .94rem/1.35 var(--sans);min-height:36px;max-width:100%;cursor:pointer}
#santino-theme-select:focus-visible{outline:2px solid var(--lime);outline-offset:2px;border-radius:6px}
#santino-theme-select option{background:var(--card);color:var(--white)}
html[data-santino-theme="light"]{color-scheme:light;--bg:#d9dddf;--outer:#cdd2d4;--card:#e5e8ea;--field:#dfe3e5;--selected:#eaf5d1;--line:#b7bfc2;--lime:#365600;--white:#182013;--muted:#4d5658}
html[data-santino-theme="light"] .shell{box-shadow:0 0 50px #18201315}
/* Match the customer panel's light photographic fade and dark readable headings. */
html[data-santino-theme="light"] .hero{color:#182013}
html[data-santino-theme="light"] .hero::after{background:linear-gradient(180deg,#d9dddf33 0%,#d9dddf80 42%,#d9dddff2 85%,#d9dddf 100%)}
html[data-santino-theme="light"] .hero h1{color:#182013;text-shadow:none}
html[data-santino-theme="light"] :is(.hero h1 span,.hero .kicker){color:#466500;text-shadow:none}
html[data-santino-theme="light"] .hero .sub{color:#4e5947;text-shadow:none}
html[data-santino-theme="light"] :is(.body,.theme-control,.notice,.photo-help){color:#4d5658}
html[data-santino-theme="light"] .theme-control{color:#182013}
html[data-santino-theme="light"] :is(.metric.wide,.next-card){background:linear-gradient(135deg,#eaf5d1,#e5e8ea);border-color:#a6bc83;box-shadow:0 7px 26px #18201310}
html[data-santino-theme="light"] :is(.tab[aria-pressed="true"],.btn.active){background:#eaf5d1;border-color:#668b16;color:#365600;box-shadow:inset 0 0 0 1px #668b161a}
html[data-santino-theme="light"] .btn.primary{background:#c8ff3d;color:#141a09;border-color:#8eba23}
html[data-santino-theme="light"] .btn.danger{color:#8b241a;border-color:#cf9a90;background:#fce7e3}
html[data-santino-theme="light"] :is(.control input,.control select){color:#182013;background:#dfe3e5;border-color:#b7bfc2}
html[data-santino-theme="light"] input::placeholder{color:#465055}
html[data-santino-theme="light"] :is(.control input,.control select):focus{border-color:#668b16;box-shadow:0 0 0 3px #668b161c}
html[data-santino-theme="light"] .control input[type=date]::-webkit-calendar-picker-indicator{filter:none}
html[data-santino-theme="light"] :is(.avatar,.photo-preview){background:#eaf5d1;border-color:#9cb76f;color:#365600}
html[data-santino-theme="light"] .photo-picker::file-selector-button{background:#eaf5d1;border-color:#9cb76f;color:#365600}
html[data-santino-theme="light"] .empty{border-color:#b7bfc2}
html[data-santino-theme="light"] :is(.live,.state){color:#365600;border-color:#a6bc83;background:#eaf5d1}
html[data-santino-theme="light"] :is(.live[data-state="offline"],.live[data-state="error"],.state[data-status="cancelled"],.state[data-status="absent"],.state[data-status="expired"]){color:#8b241a;border-color:#cf9a90;background:#fce7e3}
html[data-santino-theme="light"] :is(.live[data-state="offline"],.live[data-state="error"])::before{background:#ad3e30}
html[data-santino-theme="light"] :is(.live[data-state="poll"],.live[data-state="connecting"],.state[data-status="pending"]){color:#764a00;border-color:#ccaa63;background:#fff1d5}
html[data-santino-theme="light"] :is(.live[data-state="poll"],.live[data-state="connecting"])::before{background:#a16f12}
html[data-santino-theme="light"] .state[data-status="done"]{color:#185e34;border-color:#a6cfaf;background:#e7f5e9}
html[data-santino-theme="light"] .msg{color:#764a00;border-color:#ccaa63;background:#fff1d5}
html[data-santino-theme="light"] .msg.good{color:#365600;border-color:#a6bc83;background:#eaf5d1}
html[data-santino-theme="light"] .msg.bad{color:#8b241a;border-color:#cf9a90;background:#fce7e3}
html[data-santino-theme="light"] .progress-track{background:#c3cace}
html[data-santino-theme="light"] .progress-fill{background:linear-gradient(90deg,#668b16,#a8d33b)}
html[data-santino-theme="light"] .slot.new-update{border-color:#668b16}
html[data-santino-theme="light"] .mp-panel-alert{background:#fff1d5;border-color:#ccaa63;color:#764a00}
html[data-santino-theme="light"] :is(.mp-panel-alert h3,.mp-panel-alert p){color:#764a00}
html[data-santino-theme="light"] .mp-panel-alert article{border-color:#dfc897}
html[data-santino-theme="light"] .mp-panel-alert.local-alerts{background:#eaf5d1;border-color:#a6bc83;color:#365600}
html[data-santino-theme="light"] :is(.mp-panel-alert.local-alerts h3,.mp-panel-alert.local-alerts p){color:#365600}
html[data-santino-theme="light"] .mp-panel-alert.local-alerts article{border-color:#b1c88e}
html[data-santino-theme="light"] .mp-row-badge{background:#eaf5d1;color:#365600;border-color:#a6bc83}
html[data-santino-theme="light"] .mp-row-badge[data-state="paid"]{background:#e7f5e9;color:#185e34;border-color:#a6cfaf}
html[data-santino-theme="light"] :is(.mp-row-badge[data-state="review"],.mp-row-badge[data-state="refunded"],.mp-row-badge[data-state="charged_back"]){background:#fff1d5;color:#764a00;border-color:#ccaa63}
html[data-santino-theme="light"] .sai{--ai-lime:#466500;--ai-line:#b7bfc2;background:radial-gradient(ellipse at 100% 0%,#d3d8da,transparent 48%),#e5e8ea;color:#182013;box-shadow:0 12px 24px #1820130e}
html[data-santino-theme="light"] :is(.sai-mark,.sai-arrow){background:#eaf5d1;color:#365600;border-color:#9cb76f;box-shadow:none}
html[data-santino-theme="light"] .sai-mark::after{box-shadow:0 0 0 3px #e5e8ea,0 0 10px #668b1644}
html[data-santino-theme="light"] :is(.sai-tag,.sai-context,.sai-meta,.sai-wait,.sai-disclaimer,.sai-status,.sai-quota,.sai-no-results,.sai-field,.sai-compose-meta,.sai-factnote){color:#4d5658}
html[data-santino-theme="light"] .sai-panel{border-color:#c3cace}
html[data-santino-theme="light"] :is(.sai-chip,.sai-reserve,.sai-mode,.sai-cat,.sai-tool,.sai-aux button,.sai-msg-actions button){background:#dfe3e5;color:#26331a;border-color:#b7bfc2}
html[data-santino-theme="light"] :is(.sai-chip,.sai-reserve):active{background:#eaf5d1}
html[data-santino-theme="light"] .sai-clear{background:transparent;color:#365600}
html[data-santino-theme="light"] .sai-msg{background:#dfe3e5;border-color:#c3cace;color:#182013}
html[data-santino-theme="light"] .sai-msg.mine{background:#eaf5d1;border-color:#b1c88e}
html[data-santino-theme="light"] :is(.sai-input,.sai-search,.sai-field input,.sai-field select){background:#dfe3e5;color:#182013;border-color:#b7bfc2}
html[data-santino-theme="light"] .sai-input::placeholder{color:#465055}
html[data-santino-theme="light"] :is(.sai-send,.sai-cat[aria-pressed=true]){background:#c8ff3d;color:#141a09;border-color:#8eba23}
html[data-santino-theme="light"] :is(.sai-library,.sai-params,.sai-facts){background:#dfe3e5;color:#182013;border-color:#b7bfc2}
html[data-santino-theme="light"] :is(.sai-library-toggle,.sai-library-toggle span,.sai-tool small,.sai-params p,.sai-msg-actions button[aria-pressed=true],.sai-facts summary,.sai-factrow b,.sai-model-badge,.sai-copy-status){color:#365600}
html[data-santino-theme="light"] .sai-factrow{border-color:#c3cace}
html[data-santino-theme="light"] .sai-status::before{background:#668b16;box-shadow:none}
html[data-santino-theme="light"] .sai-status[data-state="offline"]{color:#8b241a}
html[data-santino-theme="light"] .sai-status[data-state="offline"]::before{background:#ad3e30}
html[data-santino-theme="light"] .sai-stop{color:#764a00!important;border-color:#ccaa63!important}
html[data-santino-theme="light"] #owner-review-box :is(input,select){background:#dfe3e5;color:#182013;border-color:#b7bfc2}
html[data-santino-theme="light"] #owner-review-box summary{color:#365600}
html[data-santino-theme="light"] #owner-review-box article{border-color:#c3cace}
@media(hover:hover){
html[data-santino-theme="light"] :is(.btn:not(.primary,.danger,.active):hover:not(:disabled),.tab:not([aria-pressed="true"]):hover,.chip-btn:hover,.metric:not(.wide):hover,.slot:hover,.staff-card:hover){background:#d3d8da;border-color:#aab3b5;filter:none}
html[data-santino-theme="light"] :is(.btn.primary:hover:not(:disabled),.tab[aria-pressed="true"]:hover,.btn.active:hover:not(:disabled)){filter:none}
}

/* Keep primary actions distinct from the surface in both themes. */
.btn.primary{border:2px solid #111;box-shadow:none}
html[data-santino-theme="light"] .btn.primary{border-color:#111}
html[data-santino-theme="light"] :is(.control input,.control select,.tab,.btn:not(.primary,.danger),.chip-btn){border-color:#687277}
html[data-santino-theme="light"] :is(.tab[aria-pressed="true"],.btn.active){border-color:#365600}
html[data-santino-theme="light"] :is(button,a,input,select,textarea):focus-visible{outline:2px solid #234b91;outline-offset:3px}

/* Photo-to-page transition: Santino's lime tint, neutral endpoints for legibility. */
.hero::after {
  background:linear-gradient(180deg,rgba(16,12,9,.12) 0%,rgba(25,32,12,.35) 38%,rgba(81,105,24,.48) 66%,#15180d 100%) !important;
  pointer-events:none;
}
html[data-santino-theme="light"] .hero::after {
  background:linear-gradient(180deg,transparent 0%,rgba(200,255,61,.12) 43%,rgba(180,207,112,.40) 68%,#d9dddf 100%) !important;
}
/* Selected controls use explicit foreground/background pairs, not --lime:
   that token is dark green in the light theme. Keep focus distinct from selection. */
html[data-santino-theme] :is(.tab[aria-pressed="true"],.btn.active){
 background:#eaf5d1!important;color:#243b00!important;-webkit-text-fill-color:#243b00!important;
 border:2px solid #52730e!important;box-shadow:inset 0 0 0 1px #fff!important;
 animation:none!important;opacity:1!important;
}
html[data-santino-theme="dark"] :is(.tab[aria-pressed="true"],.btn.active){
 background:#c8ff3d!important;color:#101508!important;-webkit-text-fill-color:#101508!important;
 border-color:#101508!important;box-shadow:0 0 0 1px #c8ff3d!important;
}
html[data-santino-theme] .checkdays label:has(input:checked){
 background:#eaf5d1!important;color:#243b00!important;border-color:#52730e!important;
}
html[data-santino-theme="dark"] .checkdays label:has(input:checked){
 background:#c8ff3d!important;color:#101508!important;border-color:#101508!important;
}
html[data-santino-theme] .checkdays input{accent-color:#52730e}
html[data-santino-theme="dark"] .checkdays input{accent-color:#c8ff3d}
html[data-santino-theme="light"] :is(button,a,input,select,textarea):focus-visible{outline:3px solid #234b91!important;outline-offset:3px}
html[data-santino-theme="dark"] :is(button,a,input,select,textarea):focus-visible{outline:3px solid #a8caff!important;outline-offset:3px}
</style>`;
const themeScript=`<script id="santino-theme-js">
(()=> {
 const key="santino-owner-theme-v2",valid=v=>["auto","light","dark"].includes(v);
 let choice="light";try{const v=localStorage.getItem(key);if(valid(v))choice=v}catch{}
 const system=window.matchMedia("(prefers-color-scheme: light)");
 function apply(){const light=choice==="light"||(choice==="auto"&&system.matches);document.documentElement.setAttribute("data-santino-theme",light?"light":"dark");const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.setAttribute("content",light?"#d9dddf":"#100c09");const select=document.getElementById("santino-theme-select");if(select)select.value=choice}
 apply();
 const changed=()=>{if(choice==="auto")apply()};
 if(system.addEventListener)system.addEventListener("change",changed);else system.addListener?.(changed);
 document.addEventListener("DOMContentLoaded",()=>{const select=document.getElementById("santino-theme-select");if(!select)return;select.value=choice;select.addEventListener("change",()=>{choice=valid(select.value)?select.value:"light";try{localStorage.setItem(key,choice)}catch{}apply()})},{once:true});
 window.addEventListener("storage",e=>{if(e.key===key||e.key===null){choice=valid(e.newValue)?e.newValue:"light";apply()}});
})();
</script>`;
const control=`<div class="theme-bar"><label class="theme-control" for="santino-theme-select"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M4.9 4.9l1.5 1.5m11.2 11.2 1.5 1.5m0-14.2-1.5 1.5M6.4 17.6l-1.5 1.5"/></svg><span>Tema</span><select id="santino-theme-select" aria-label="Tema de la página"><option value="auto">Automático</option><option value="light">Claro</option><option value="dark">Oscuro</option></select></label></div>`;
export function ownerThemeUI(page){
 if(typeof page!=="string"||page.includes('id="santino-theme-style"'))return page;
 if(!page.includes('</header>')||!page.includes('</head>')||page.indexOf('</header>')!==page.lastIndexOf('</header>'))return page;
 return page.replace('</header>','</header>'+control).replace('</head>',themeStyle+themeScript+'</head>');
}
