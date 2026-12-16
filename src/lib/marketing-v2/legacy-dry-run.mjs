export function buildLegacyDryRun(input,staticSources,diagnostics=[],staticItems=STATIC_LEGACY_ITEMS){
 const copy=x=>JSON.parse(JSON.stringify(x??null));
 const rows=[],today=input.today;
 const add=(id,kind,original,extra={})=>rows.push({id,kind,disposition:"blocked",proposedState:"draft",permission:"pending",enabled:false,issues:["No legal or official validity approval"],original:copy(original),...extra});
 const slots=["top_global","super_left","super_right","grid_1","grid_2","grid_3","grid_4","mid","final","ignition_article_mid","ignition_article_final","sidebar"];
 const map={top_global:null,super_left:"home_featured",super_right:"home_featured",grid_1:"home_directory",grid_2:"home_directory",grid_3:"home_directory",grid_4:"home_directory",mid:"article_mid",final:"article_end",ignition_article_mid:"article_mid",ignition_article_final:"article_end",sidebar:"article_sidebar"};
 const expected={super_left:{desktop:[728,90],mobile:[320,100]},super_right:{desktop:[728,90],mobile:[320,100]},grid_1:{desktop:[720,405],mobile:[720,405]},grid_2:{desktop:[720,405],mobile:[720,405]},grid_3:{desktop:[720,405],mobile:[720,405]},grid_4:{desktop:[720,405],mobile:[720,405]},mid:{desktop:[970,250],mobile:[640,200]},final:{desktop:[970,250],mobile:[640,200]},ignition_article_mid:{desktop:[970,250],mobile:[640,200]},ignition_article_final:{desktop:[970,250],mobile:[640,200]},sidebar:{desktop:[300,250]}};
 function validDay(x){if(typeof x!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(x))return false;const d=new Date(x+"T00:00:00Z");return Number.isFinite(d.getTime())&&d.toISOString().slice(0,10)===x;}
 function https(x){try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password&&!u.port;}catch{return false;}}
 for(const slot of slots){
  const pair=input.banners?.slots?.[slot];
  for(const device of ["desktop","mobile"]){
   const b=pair?.[device],populated=!!(b?.src||b?.href||b?.us_src||b?.us_href);
   const problems=["No legal or official validity approval"];
   if(!populated)problems.push("Empty or not configured; no default substituted");
   else {
    if(!b?.src||!b?.href)problems.push("Incomplete image or destination");
    if(!b?.partner_id)problems.push("Unidentified partner");
    if(!https(b?.source_url))problems.push("Official source pending");
    if(!validDay(today)||!validDay(b?.verified_on)||!validDay(b?.review_by)||b.verified_on>today||b.review_by<today||b.verified_on>b.review_by)problems.push("Editorial review missing or expired");
    const size=expected[slot]?.[device];if(!size||b.width!==size[0]||b.height!==size[1])problems.push("Dimensions or placement need review");
    if(b.us_src||b.us_href)problems.push("Historical territorial variant; never infer permission");
    if(b.partner_id==="wptglobal"&&/ignition/i.test(b.label??""))problems.push("Label/partner mismatch");
    if(pair?.enabled===false)problems.push("Disabled in legacy");
   }
   const diagnostic=diagnostics.find(r=>r.slot===slot&&r.device===device);
   add("slot:"+slot+":"+device,"site_setting_slot",b,{disposition:populated?"blocked":"empty",slot,device,suggestedPlacement:map[slot],exclusive:slot.startsWith("ignition_article_"),legacyEnabled:pair?.enabled??null,issues:problems,diagnostic:diagnostic?.issues??[]});
  }
 }
 for(const [key,value] of Object.entries(input.banners?.slots??{}))if(!slots.includes(key))add("unknown-slot:"+key,"unclassified_slot",value,{issues:["Unclassified legacy slot; manual review required"]});
 add("floating:configured","floating_cta",input.banners?.floatingCta,{suggestedPlacement:null,legacyEnabled:input.banners?.floatingCta?.active??null,issues:["No floating placement in V2; keep OFF","Do not inherit territorial fallback"]});
 const specials=["liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition","bases-oficiales-liga-sharkania-noviembre-2026"];
 for(const post of input.posts??[]){
  const special=specials.includes(post.slug);
  for(const where of ["mid","final"]){
   const src=post["custom_banner_"+where+"_src"],href=post["custom_banner_"+where+"_href"];
   if(src||href)add("article:"+post.id+":"+where,"article_override",{src,href,postId:post.id,slug:post.slug,title:post.title,category:post.category,published:post.published},{contentId:post.id,slug:post.slug,device:"unspecified",exclusive:special,suggestedPlacement:where==="mid"?"article_mid":"article_end",issues:["No dimensions, independent legal approval or verified validity",...(special?["Special Ignition renderer has precedence"]:[]),...(!src||!href?["Incomplete override"]:[])]});
  }
  if(post.category==="Promociones"){
   const tags=Array.isArray(post.tags)?post.tags:[];
   const tag=prefix=>tags.filter(t=>typeof t==="string"&&t.startsWith(prefix)).map(t=>t.slice(prefix.length));
   const partner=tag("partner:"),verified=tag("verified-on:"),review=tag("review-by:"),ends=tag("official-end:"),starts=tag("starts-on:");
   const issues=["Editorial promotion, not a legal approval","Do not infer dates from publication date"];
   if(partner.length!==1)issues.push("Missing or ambiguous partner");
   if(verified.length!==1||review.length!==1||!validDay(verified[0])||!validDay(review[0])||verified[0]>today||review[0]<today)issues.push("Editorial review missing, ambiguous or expired");
   if(ends.length!==1||!validDay(ends[0])||ends[0]<today)issues.push("Official end missing, ambiguous or expired");
   if(!post.published)issues.push("Unpublished source");
   add("promotion:"+post.id,"editorial_promotion",post,{contentId:post.id,slug:post.slug,exclusive:true,partner:partner.length===1?partner[0]:null,verified,review,starts,ends,suggestedPlacement:"promotion_detail",issues});
  }
  if(special)add("ignition:"+post.id,"exclusive_article",post,{contentId:post.id,slug:post.slug,exclusive:true,partner:"ignition",suggestedPlacement:null,issues:["Preserve exclusive renderer and both mid/final source variants","No legal approval or automatic fallback"]});
 }
 for(const item of staticItems)add("code-item:"+item.id,"code_variant",item,{suggestedPlacement:item.placement??null,exclusive:!!item.exclusive,issues:["Legacy code variant; preserve evidence, never publish automatically",...(item.legacyFormat?["Legacy format requires review"]:[]),...(item.territorial?["Historical territorial variant; never infer permission"]:[])]});
 for(const source of staticSources)add("code:"+source.path,"code_source_reference",source,{suggestedPlacement:null,issues:["Immutable source reference; manual reconciliation; no execution or auto-import"]});
 return {schemaVersion:1,mode:"dry-run",today,originalBanners:copy(input.banners),originalPosts:copy(input.posts??[]),sourceReferences:copy(staticSources),rows,counts:rows.reduce((a,r)=>(a[r.kind]=(a[r.kind]??0)+1,a),{}),writes:0,approved:0,groups:0,notes:["Each origin stays distinct; no inferred equivalence or date renewal","Missing or unverified never publicable","Code references preserve immutable blobs, not executable HTML"]};
}
export const STATIC_LEGACY_SOURCES=[
  {
    "path": "src/components/marketing/verified-banner-strip.tsx",
    "blob": "8b0f8723e86b92010eeff21982ee6200c422dde4",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "FEATURED_IGNITION",
      "FEATURED_LATINALLIN"
    ]
  },
  {
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "WPT_BANNERS",
      "WPT_SLOTS",
      "WPT_PROMO"
    ]
  },
  {
    "path": "src/components/marketing/FloatingCTA.tsx",
    "blob": "a48b0a102a2ecddde1ea9ed9afc3631ccc6a23df",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "baseTitle",
      "isUS"
    ]
  },
  {
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "IgnitionBasesBanner",
      "IgnitionArticleBanner"
    ]
  },
  {
    "path": "src/pages/promotions.tsx",
    "blob": "bc4b2ceaaafdd601a4f1f3beb7426bda8bb82394",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "ArenaFeaturedPromo",
      "featuredSlugs"
    ]
  },
  {
    "path": "src/pages/arena-home.tsx",
    "blob": "e3a48f61c5c847bab5dfb592f2567efb12a0739f",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "promotionIsReviewed",
      "editorialVisible"
    ]
  },
  {
    "path": "src/components/marketing/promotion-artwork.tsx",
    "blob": "04ec0f0d0dcbb7da6c4251de014b59d8ee7e188e",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "tagline",
      "PARTNERS"
    ]
  },
  {
    "path": "src/components/marketing/partner-promotion-panel.tsx",
    "blob": "f4ebea233046be38b8905f1277a20715f6bf228e",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "ALLOWED_HOSTS",
      "PartnerPromotionPanel"
    ]
  },
  {
    "path": "src/pages/blog-post.tsx",
    "blob": "e935d54f8d2725caf65d2b0dadb9782ef39674a2",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "custom_banner_mid_src",
      "custom_banner_final_src"
    ]
  },
  {
    "path": "src/components/layout/page-shell.tsx",
    "blob": "ae3d0ca4749161b3bc5e9a56d43745ee3c94c251",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "topGlobal",
      "VerifiedBannerStrip"
    ]
  },
  {
    "path": "src/lib/api/site-settings.ts",
    "blob": "750a6e2b8a3ade3475dda8fe16c667e9a5d2596d",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "DEFAULT_BANNERS",
      "getBannersConfig"
    ]
  },
  {
    "path": "src/components/blog/wpt-banner.tsx",
    "blob": "5283eab24257c02261acf54547f6d04aa438c7b1",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "markers": [
      "WptBanner",
      "custom_code"
    ]
  }
];

export const STATIC_LEGACY_ITEMS=[
  {
    "id": "featured_ignition",
    "path": "src/components/marketing/verified-banner-strip.tsx",
    "blob": "8b0f8723e86b92010eeff21982ee6200c422dde4",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "const FEATURED_IGNITION: BannerConfig = {\n  src: OFFICIAL_LOGOS.ignition,\n  href: \"/ignition\",\n  width: 728,\n  height: 90,\n  label: \"Ignition Poker · Liga SHARKANIA\",\n  partner_id: \"ignition\",\n  editorial_title: \"Liga SHARKANIA · Ignition Poker\",\n  editorial_description: \"Jueves 5, 12, 19 y 26 de noviembre · 21:00 Chile\",\n  verified_on: \"2026-11-05\",\n  review_by: \"2026-11-27\",\n  source_url: \"https://sharkania.com/noticias/bases-oficiales-liga-sharkania-noviembre-2026\",\n};\n\n",
    "partner": "ignition",
    "placement": "home_featured"
  },
  {
    "id": "featured_latinallin",
    "path": "src/components/marketing/verified-banner-strip.tsx",
    "blob": "8b0f8723e86b92010eeff21982ee6200c422dde4",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "const FEATURED_LATINALLIN: BannerConfig = {\n  src: OFFICIAL_LOGOS.latinallin,\n  href: \"/como-jugar-en-clubgg\",\n  width: 728,\n  height: 90,\n  label: \"ClubGG · Latin Allin Póker · jackpot\",\n  partner_id: \"latinallin\",\n  editorial_title: \"ClubGG · Latin Allin Póker\",\n  editorial_description: \"Jackpot en mesas de cash game · consulta el monto del club\",\n  verified_on: \"2026-11-05\",\n  review_by: \"2026-12-05\",\n  source_url: \"https://sharkania.com/como-jugar-en-clubgg\",\n};\n\n",
    "partner": "latinallin",
    "placement": "home_featured"
  },
  {
    "id": "wpt_catalog_leaderboard",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "  leaderboard_728x90: {\n    src: \"https://wptpartners.ck-cdn.com/tn/serve/?cid=505259\",\n    href: \"https://tracking.wptpartners.com/visit/?bta=35660&nci=13409\",\n    width: 728,\n    height: 90,\n    label: \"Leaderboard 728×90\",\n  },\n\n",
    "partner": "wptglobal",
    "width": 728,
    "height": 90
  },
  {
    "id": "wpt_catalog_wide",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "  wide_870x200: {\n    src: \"https://wptpartners.ck-cdn.com/tn/serve/?cid=505261\",\n    href: \"https://tracking.wptpartners.com/visit/?bta=35660&nci=13410\",\n    width: 870,\n    height: 200,\n    label: \"Wide 870×200\",\n  },\n\n",
    "partner": "wptglobal",
    "width": 870,
    "height": 200
  },
  {
    "id": "wpt_catalog_rectangle",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "  rectangle_300x250: {\n    src: \"https://central.ck-cdn.com/w-pt-partners/2026-03-17/300x250_0e7435e0.jpg\",\n    href: \"https://tracking.wptpartners.com/visit/?bta=35660&nci=13647\",\n    width: 300,\n    height: 250,\n    label: \"Rectangle 300×250\",\n  },\n\n",
    "partner": "wptglobal",
    "width": 300,
    "height": 250
  },
  {
    "id": "wpt_fallback_mid_desktop",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export const WPT_SLOTS = {\n\n  // Slot: mid-article (después del 3er H2)\n  mid: {\n    desktop: WPT_BANNERS.leaderboard_728x90,\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: final del artículo (antes del CTA de Sharkania)\n  final: {\n    desktop: WPT_BANNERS.wide_870x200,   // ← distinto al mid en desktop\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: sidebar sticky (solo desktop)\n  sidebar: {\n    desktop: WPT_BANNERS.rectangle_300x250,\n    mobile:  null, // el sidebar no aparece en mobile\n  },\n\n} as const;\n\n",
    "partner": "wptglobal",
    "slot": "mid",
    "device": "desktop",
    "placement": "article_mid"
  },
  {
    "id": "wpt_fallback_mid_mobile",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export const WPT_SLOTS = {\n\n  // Slot: mid-article (después del 3er H2)\n  mid: {\n    desktop: WPT_BANNERS.leaderboard_728x90,\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: final del artículo (antes del CTA de Sharkania)\n  final: {\n    desktop: WPT_BANNERS.wide_870x200,   // ← distinto al mid en desktop\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: sidebar sticky (solo desktop)\n  sidebar: {\n    desktop: WPT_BANNERS.rectangle_300x250,\n    mobile:  null, // el sidebar no aparece en mobile\n  },\n\n} as const;\n\n",
    "partner": "wptglobal",
    "slot": "mid",
    "device": "mobile",
    "placement": "article_mid"
  },
  {
    "id": "wpt_fallback_final_desktop",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export const WPT_SLOTS = {\n\n  // Slot: mid-article (después del 3er H2)\n  mid: {\n    desktop: WPT_BANNERS.leaderboard_728x90,\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: final del artículo (antes del CTA de Sharkania)\n  final: {\n    desktop: WPT_BANNERS.wide_870x200,   // ← distinto al mid en desktop\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: sidebar sticky (solo desktop)\n  sidebar: {\n    desktop: WPT_BANNERS.rectangle_300x250,\n    mobile:  null, // el sidebar no aparece en mobile\n  },\n\n} as const;\n\n",
    "partner": "wptglobal",
    "slot": "final",
    "device": "desktop",
    "placement": "article_end"
  },
  {
    "id": "wpt_fallback_final_mobile",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export const WPT_SLOTS = {\n\n  // Slot: mid-article (después del 3er H2)\n  mid: {\n    desktop: WPT_BANNERS.leaderboard_728x90,\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: final del artículo (antes del CTA de Sharkania)\n  final: {\n    desktop: WPT_BANNERS.wide_870x200,   // ← distinto al mid en desktop\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: sidebar sticky (solo desktop)\n  sidebar: {\n    desktop: WPT_BANNERS.rectangle_300x250,\n    mobile:  null, // el sidebar no aparece en mobile\n  },\n\n} as const;\n\n",
    "partner": "wptglobal",
    "slot": "final",
    "device": "mobile",
    "placement": "article_end"
  },
  {
    "id": "wpt_fallback_sidebar_desktop",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export const WPT_SLOTS = {\n\n  // Slot: mid-article (después del 3er H2)\n  mid: {\n    desktop: WPT_BANNERS.leaderboard_728x90,\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: final del artículo (antes del CTA de Sharkania)\n  final: {\n    desktop: WPT_BANNERS.wide_870x200,   // ← distinto al mid en desktop\n    mobile:  WPT_BANNERS.wide_870x200,\n  },\n\n  // Slot: sidebar sticky (solo desktop)\n  sidebar: {\n    desktop: WPT_BANNERS.rectangle_300x250,\n    mobile:  null, // el sidebar no aparece en mobile\n  },\n\n} as const;\n\n",
    "partner": "wptglobal",
    "slot": "sidebar",
    "device": "desktop",
    "placement": "article_sidebar"
  },
  {
    "id": "floating_default",
    "path": "src/config/promotions.ts",
    "blob": "1cdde69e6001a67b2eca2c302538e9f6a62a7ee5",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export const WPT_PROMO = {\n  bonusCode: \"FPHL\",\n  title: \"$10,000 gratis cada semana en WPT Global\",\n  description: \"Deposita $30 y juega los Elite Freerolls del sábado y domingo.\",\n\n  // Para el popup flotante (FloatingCTA — no cambia)\n  image: WPT_BANNERS.rectangle_300x250.src,\n  link:  WPT_BANNERS.rectangle_300x250.href,\n  delay: 6000,\n  scrollTrigger: 0.35,\n};\n",
    "partner": "wptglobal",
    "placement": null,
    "disabled": true
  },
  {
    "id": "floating_territorial_fallback",
    "path": "src/components/marketing/FloatingCTA.tsx",
    "blob": "a48b0a102a2ecddde1ea9ed9afc3631ccc6a23df",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "  // Si es USA y el admin llenó el campo, lo usamos. Si no, fallback al default de USA\n  const title       = (isUS && config?.us_title) ? config?.us_title : (isUS ? \"Juega en Americas Cardroom\" : baseTitle);\n  const description = (isUS && config?.us_description) ? config?.us_description : (isUS ? \"Jugadores de USA aceptados\" : baseDescription);\n  const link        = (isUS && config?.us_link) ? config?.us_link : (isUS ? \"https://go.wpnaffiliates.com/visit/?bta=236696&brand=americascardroom\" : baseLink);\n  const image       = (isUS && config?.us_image) ? config?.us_image : (isUS ? \"https://www.acrpoker.eu/wp-content/uploads/2023/05/1200x800px-Promo-Image-WelcomeBonus-2023-2.jpg\" : baseImage);\n\n",
    "placement": null,
    "disabled": true,
    "territorial": true
  },
  {
    "id": "ignition_bases_mid_desktop",
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export function IgnitionBasesBanner({ slot }: { slot: \"mid\" | \"final\" }) {\n  const path = \"/images/banners/ignition-bases-\";\n  const desktop = `${path}${slot}-desktop-728x90.svg`;\n  const mobile = `${path}${slot}-mobile-320x100.svg`;\n  return (\n    <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label=\"Publicidad informativa de Ignition Poker y SHARKANIA\">\n      <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n      <a className=\"shark-article-bases-banner\" href=\"/ignition\" rel=\"sponsored\" aria-label=\"Consultar inscripción y condiciones de Ignition Poker\">\n        <picture>\n          <source media=\"(max-width: 767px)\" srcSet={mobile} type=\"image/svg+xml\" />\n          <img src={desktop} alt={slot === \"mid\" ? \"Liga SHARKANIA: bases oficiales e Ignition Poker\" : \"Ignition Poker: cuenta verificada y premios adicionales SHARKANIA\"} loading=\"lazy\" decoding=\"async\" width={728} height={90} />\n        </picture>\n      </a>\n    </aside>\n  );\n}\n\n",
    "partner": "ignition",
    "exclusive": true,
    "articleSlug": "bases-oficiales-liga-sharkania-noviembre-2026",
    "slot": "mid",
    "device": "desktop",
    "asset": "/images/banners/ignition-bases-mid-desktop-728x90.svg",
    "href": "/ignition",
    "legacyFormat": "svg",
    "placement": "article_mid"
  },
  {
    "id": "ignition_league_html_mid_desktop",
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export function IgnitionArticleBanner({ slot }: { slot: \"mid\" | \"final\" }) {\n  const config = useBanners().slots[slot === \"mid\" ? \"ignition_article_mid\" : \"ignition_article_final\"];\n  const desktop = config.desktop;\n  const mobile = config.mobile;\n  const approvedPair = desktop?.partner_id === \"ignition\" && mobile?.partner_id === \"ignition\"\n    && desktop.width === 970 && desktop.height === 250\n    && mobile.width === 640 && mobile.height === 200\n    && bannerIsReviewed(desktop) && bannerIsReviewed(mobile);\n\n  if (approvedPair && desktop && mobile) {\n    return (\n      <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label=\"Publicidad de Ignition Poker\">\n        <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n        <a className=\"shark-article-ignition-upload-desktop\" href={desktop.href}\n          target=\"_blank\" rel=\"sponsored noopener noreferrer\" aria-label={desktop.editorial_title || \"Información de Ignition Poker\"}>\n          <img src={desktop.src} alt={desktop.editorial_title || \"Publicidad de Ignition Poker\"} width={970} height={250} loading=\"lazy\" decoding=\"async\" />\n        </a>\n        <a className=\"shark-article-ignition-upload-mobile\" href={mobile.href}\n          target=\"_blank\" rel=\"sponsored noopener noreferrer\" aria-label={mobile.editorial_title || \"Información de Ignition Poker\"}>\n          <img src={mobile.src} alt={mobile.editorial_title || \"Publicidad de Ignition Poker\"} width={640} height={200} loading=\"lazy\" decoding=\"async\" />\n        </a>\n      </aside>\n    );\n  }\n\n  return (\n    <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label={`Espacio patrocinado por Ignition Poker, ${slot === \"mid\" ? \"intermedio\" : \"final\"}`}>\n      <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n      <a className=\"shark-ignition-ad shark-ignition-ad-desktop\"\n        href=\"/ignition\" rel=\"sponsored\" aria-label=\"Ignition Poker: información de la Liga SHARKANIA y requisitos para participar\">\n        <span className=\"shark-ignition-ad-brand\">\n          <img src={IGNITION_LOGO} alt=\"Ignition Poker\" width={184} height={52} loading=\"lazy\" decoding=\"async\" />\n        </span>\n        <span className=\"shark-ignition-ad-message\">\n          <strong>LIGA SHARKANIA</strong>\n          <small>Cuatro jueves · noviembre 2026 · +18</small>\n        </span>\n        <span className=\"shark-ignition-ad-action\">Información de la liga <span aria-hidden=\"true\">↗</span></span>\n      </a>\n      <a className=\"shark-ignition-ad shark-ignition-ad-mobile\"\n        href=\"/ignition\" rel=\"sponsored\" aria-label=\"Ignition Poker: consulta la Liga SHARKANIA y sus condiciones\">\n        <span className=\"shark-ignition-ad-mobile-top\">\n          <img src={IGNITION_LOGO} alt=\"Ignition Poker\" width={112} height={41} loading=\"lazy\" decoding=\"async\" />\n          <span className=\"shark-ignition-ad-mobile-copy\"><strong>LIGA SHARKANIA</strong><small>Noviembre 2026 · +18</small></span>\n        </span>\n        <span className=\"shark-ignition-ad-mobile-bottom\">Información y condiciones <span aria-hidden=\"true\">↗</span></span>\n      </a>\n    </aside>\n  );\n}\n\n/**\n * Las creatividades antiguas del CMS son de una sola talla. Se presentan en\n * lienzos responsivos con la relación correcta sin deformarlas ni inventar una\n * versión móvil. Las creatividades nuevas deberán exportarse en ambos tamaños.\n */\n",
    "partner": "ignition",
    "exclusive": true,
    "articleSlug": "liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition",
    "slot": "mid",
    "device": "desktop",
    "href": "/ignition",
    "legacyFormat": "html",
    "placement": "article_mid"
  },
  {
    "id": "ignition_bases_mid_mobile",
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export function IgnitionBasesBanner({ slot }: { slot: \"mid\" | \"final\" }) {\n  const path = \"/images/banners/ignition-bases-\";\n  const desktop = `${path}${slot}-desktop-728x90.svg`;\n  const mobile = `${path}${slot}-mobile-320x100.svg`;\n  return (\n    <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label=\"Publicidad informativa de Ignition Poker y SHARKANIA\">\n      <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n      <a className=\"shark-article-bases-banner\" href=\"/ignition\" rel=\"sponsored\" aria-label=\"Consultar inscripción y condiciones de Ignition Poker\">\n        <picture>\n          <source media=\"(max-width: 767px)\" srcSet={mobile} type=\"image/svg+xml\" />\n          <img src={desktop} alt={slot === \"mid\" ? \"Liga SHARKANIA: bases oficiales e Ignition Poker\" : \"Ignition Poker: cuenta verificada y premios adicionales SHARKANIA\"} loading=\"lazy\" decoding=\"async\" width={728} height={90} />\n        </picture>\n      </a>\n    </aside>\n  );\n}\n\n",
    "partner": "ignition",
    "exclusive": true,
    "articleSlug": "bases-oficiales-liga-sharkania-noviembre-2026",
    "slot": "mid",
    "device": "mobile",
    "asset": "/images/banners/ignition-bases-mid-mobile-320x100.svg",
    "href": "/ignition",
    "legacyFormat": "svg",
    "placement": "article_mid"
  },
  {
    "id": "ignition_league_html_mid_mobile",
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export function IgnitionArticleBanner({ slot }: { slot: \"mid\" | \"final\" }) {\n  const config = useBanners().slots[slot === \"mid\" ? \"ignition_article_mid\" : \"ignition_article_final\"];\n  const desktop = config.desktop;\n  const mobile = config.mobile;\n  const approvedPair = desktop?.partner_id === \"ignition\" && mobile?.partner_id === \"ignition\"\n    && desktop.width === 970 && desktop.height === 250\n    && mobile.width === 640 && mobile.height === 200\n    && bannerIsReviewed(desktop) && bannerIsReviewed(mobile);\n\n  if (approvedPair && desktop && mobile) {\n    return (\n      <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label=\"Publicidad de Ignition Poker\">\n        <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n        <a className=\"shark-article-ignition-upload-desktop\" href={desktop.href}\n          target=\"_blank\" rel=\"sponsored noopener noreferrer\" aria-label={desktop.editorial_title || \"Información de Ignition Poker\"}>\n          <img src={desktop.src} alt={desktop.editorial_title || \"Publicidad de Ignition Poker\"} width={970} height={250} loading=\"lazy\" decoding=\"async\" />\n        </a>\n        <a className=\"shark-article-ignition-upload-mobile\" href={mobile.href}\n          target=\"_blank\" rel=\"sponsored noopener noreferrer\" aria-label={mobile.editorial_title || \"Información de Ignition Poker\"}>\n          <img src={mobile.src} alt={mobile.editorial_title || \"Publicidad de Ignition Poker\"} width={640} height={200} loading=\"lazy\" decoding=\"async\" />\n        </a>\n      </aside>\n    );\n  }\n\n  return (\n    <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label={`Espacio patrocinado por Ignition Poker, ${slot === \"mid\" ? \"intermedio\" : \"final\"}`}>\n      <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n      <a className=\"shark-ignition-ad shark-ignition-ad-desktop\"\n        href=\"/ignition\" rel=\"sponsored\" aria-label=\"Ignition Poker: información de la Liga SHARKANIA y requisitos para participar\">\n        <span className=\"shark-ignition-ad-brand\">\n          <img src={IGNITION_LOGO} alt=\"Ignition Poker\" width={184} height={52} loading=\"lazy\" decoding=\"async\" />\n        </span>\n        <span className=\"shark-ignition-ad-message\">\n          <strong>LIGA SHARKANIA</strong>\n          <small>Cuatro jueves · noviembre 2026 · +18</small>\n        </span>\n        <span className=\"shark-ignition-ad-action\">Información de la liga <span aria-hidden=\"true\">↗</span></span>\n      </a>\n      <a className=\"shark-ignition-ad shark-ignition-ad-mobile\"\n        href=\"/ignition\" rel=\"sponsored\" aria-label=\"Ignition Poker: consulta la Liga SHARKANIA y sus condiciones\">\n        <span className=\"shark-ignition-ad-mobile-top\">\n          <img src={IGNITION_LOGO} alt=\"Ignition Poker\" width={112} height={41} loading=\"lazy\" decoding=\"async\" />\n          <span className=\"shark-ignition-ad-mobile-copy\"><strong>LIGA SHARKANIA</strong><small>Noviembre 2026 · +18</small></span>\n        </span>\n        <span className=\"shark-ignition-ad-mobile-bottom\">Información y condiciones <span aria-hidden=\"true\">↗</span></span>\n      </a>\n    </aside>\n  );\n}\n\n/**\n * Las creatividades antiguas del CMS son de una sola talla. Se presentan en\n * lienzos responsivos con la relación correcta sin deformarlas ni inventar una\n * versión móvil. Las creatividades nuevas deberán exportarse en ambos tamaños.\n */\n",
    "partner": "ignition",
    "exclusive": true,
    "articleSlug": "liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition",
    "slot": "mid",
    "device": "mobile",
    "href": "/ignition",
    "legacyFormat": "html",
    "placement": "article_mid"
  },
  {
    "id": "ignition_bases_final_desktop",
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export function IgnitionBasesBanner({ slot }: { slot: \"mid\" | \"final\" }) {\n  const path = \"/images/banners/ignition-bases-\";\n  const desktop = `${path}${slot}-desktop-728x90.svg`;\n  const mobile = `${path}${slot}-mobile-320x100.svg`;\n  return (\n    <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label=\"Publicidad informativa de Ignition Poker y SHARKANIA\">\n      <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n      <a className=\"shark-article-bases-banner\" href=\"/ignition\" rel=\"sponsored\" aria-label=\"Consultar inscripción y condiciones de Ignition Poker\">\n        <picture>\n          <source media=\"(max-width: 767px)\" srcSet={mobile} type=\"image/svg+xml\" />\n          <img src={desktop} alt={slot === \"mid\" ? \"Liga SHARKANIA: bases oficiales e Ignition Poker\" : \"Ignition Poker: cuenta verificada y premios adicionales SHARKANIA\"} loading=\"lazy\" decoding=\"async\" width={728} height={90} />\n        </picture>\n      </a>\n    </aside>\n  );\n}\n\n",
    "partner": "ignition",
    "exclusive": true,
    "articleSlug": "bases-oficiales-liga-sharkania-noviembre-2026",
    "slot": "final",
    "device": "desktop",
    "asset": "/images/banners/ignition-bases-final-desktop-728x90.svg",
    "href": "/ignition",
    "legacyFormat": "svg",
    "placement": "article_end"
  },
  {
    "id": "ignition_league_html_final_desktop",
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export function IgnitionArticleBanner({ slot }: { slot: \"mid\" | \"final\" }) {\n  const config = useBanners().slots[slot === \"mid\" ? \"ignition_article_mid\" : \"ignition_article_final\"];\n  const desktop = config.desktop;\n  const mobile = config.mobile;\n  const approvedPair = desktop?.partner_id === \"ignition\" && mobile?.partner_id === \"ignition\"\n    && desktop.width === 970 && desktop.height === 250\n    && mobile.width === 640 && mobile.height === 200\n    && bannerIsReviewed(desktop) && bannerIsReviewed(mobile);\n\n  if (approvedPair && desktop && mobile) {\n    return (\n      <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label=\"Publicidad de Ignition Poker\">\n        <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n        <a className=\"shark-article-ignition-upload-desktop\" href={desktop.href}\n          target=\"_blank\" rel=\"sponsored noopener noreferrer\" aria-label={desktop.editorial_title || \"Información de Ignition Poker\"}>\n          <img src={desktop.src} alt={desktop.editorial_title || \"Publicidad de Ignition Poker\"} width={970} height={250} loading=\"lazy\" decoding=\"async\" />\n        </a>\n        <a className=\"shark-article-ignition-upload-mobile\" href={mobile.href}\n          target=\"_blank\" rel=\"sponsored noopener noreferrer\" aria-label={mobile.editorial_title || \"Información de Ignition Poker\"}>\n          <img src={mobile.src} alt={mobile.editorial_title || \"Publicidad de Ignition Poker\"} width={640} height={200} loading=\"lazy\" decoding=\"async\" />\n        </a>\n      </aside>\n    );\n  }\n\n  return (\n    <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label={`Espacio patrocinado por Ignition Poker, ${slot === \"mid\" ? \"intermedio\" : \"final\"}`}>\n      <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n      <a className=\"shark-ignition-ad shark-ignition-ad-desktop\"\n        href=\"/ignition\" rel=\"sponsored\" aria-label=\"Ignition Poker: información de la Liga SHARKANIA y requisitos para participar\">\n        <span className=\"shark-ignition-ad-brand\">\n          <img src={IGNITION_LOGO} alt=\"Ignition Poker\" width={184} height={52} loading=\"lazy\" decoding=\"async\" />\n        </span>\n        <span className=\"shark-ignition-ad-message\">\n          <strong>LIGA SHARKANIA</strong>\n          <small>Cuatro jueves · noviembre 2026 · +18</small>\n        </span>\n        <span className=\"shark-ignition-ad-action\">Información de la liga <span aria-hidden=\"true\">↗</span></span>\n      </a>\n      <a className=\"shark-ignition-ad shark-ignition-ad-mobile\"\n        href=\"/ignition\" rel=\"sponsored\" aria-label=\"Ignition Poker: consulta la Liga SHARKANIA y sus condiciones\">\n        <span className=\"shark-ignition-ad-mobile-top\">\n          <img src={IGNITION_LOGO} alt=\"Ignition Poker\" width={112} height={41} loading=\"lazy\" decoding=\"async\" />\n          <span className=\"shark-ignition-ad-mobile-copy\"><strong>LIGA SHARKANIA</strong><small>Noviembre 2026 · +18</small></span>\n        </span>\n        <span className=\"shark-ignition-ad-mobile-bottom\">Información y condiciones <span aria-hidden=\"true\">↗</span></span>\n      </a>\n    </aside>\n  );\n}\n\n/**\n * Las creatividades antiguas del CMS son de una sola talla. Se presentan en\n * lienzos responsivos con la relación correcta sin deformarlas ni inventar una\n * versión móvil. Las creatividades nuevas deberán exportarse en ambos tamaños.\n */\n",
    "partner": "ignition",
    "exclusive": true,
    "articleSlug": "liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition",
    "slot": "final",
    "device": "desktop",
    "href": "/ignition",
    "legacyFormat": "html",
    "placement": "article_end"
  },
  {
    "id": "ignition_bases_final_mobile",
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export function IgnitionBasesBanner({ slot }: { slot: \"mid\" | \"final\" }) {\n  const path = \"/images/banners/ignition-bases-\";\n  const desktop = `${path}${slot}-desktop-728x90.svg`;\n  const mobile = `${path}${slot}-mobile-320x100.svg`;\n  return (\n    <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label=\"Publicidad informativa de Ignition Poker y SHARKANIA\">\n      <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n      <a className=\"shark-article-bases-banner\" href=\"/ignition\" rel=\"sponsored\" aria-label=\"Consultar inscripción y condiciones de Ignition Poker\">\n        <picture>\n          <source media=\"(max-width: 767px)\" srcSet={mobile} type=\"image/svg+xml\" />\n          <img src={desktop} alt={slot === \"mid\" ? \"Liga SHARKANIA: bases oficiales e Ignition Poker\" : \"Ignition Poker: cuenta verificada y premios adicionales SHARKANIA\"} loading=\"lazy\" decoding=\"async\" width={728} height={90} />\n        </picture>\n      </a>\n    </aside>\n  );\n}\n\n",
    "partner": "ignition",
    "exclusive": true,
    "articleSlug": "bases-oficiales-liga-sharkania-noviembre-2026",
    "slot": "final",
    "device": "mobile",
    "asset": "/images/banners/ignition-bases-final-mobile-320x100.svg",
    "href": "/ignition",
    "legacyFormat": "svg",
    "placement": "article_end"
  },
  {
    "id": "ignition_league_html_final_mobile",
    "path": "src/components/blog/article-ads.tsx",
    "blob": "aa1e572e4dd446dcc7f671348d043b74542790b6",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "export function IgnitionArticleBanner({ slot }: { slot: \"mid\" | \"final\" }) {\n  const config = useBanners().slots[slot === \"mid\" ? \"ignition_article_mid\" : \"ignition_article_final\"];\n  const desktop = config.desktop;\n  const mobile = config.mobile;\n  const approvedPair = desktop?.partner_id === \"ignition\" && mobile?.partner_id === \"ignition\"\n    && desktop.width === 970 && desktop.height === 250\n    && mobile.width === 640 && mobile.height === 200\n    && bannerIsReviewed(desktop) && bannerIsReviewed(mobile);\n\n  if (approvedPair && desktop && mobile) {\n    return (\n      <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label=\"Publicidad de Ignition Poker\">\n        <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n        <a className=\"shark-article-ignition-upload-desktop\" href={desktop.href}\n          target=\"_blank\" rel=\"sponsored noopener noreferrer\" aria-label={desktop.editorial_title || \"Información de Ignition Poker\"}>\n          <img src={desktop.src} alt={desktop.editorial_title || \"Publicidad de Ignition Poker\"} width={970} height={250} loading=\"lazy\" decoding=\"async\" />\n        </a>\n        <a className=\"shark-article-ignition-upload-mobile\" href={mobile.href}\n          target=\"_blank\" rel=\"sponsored noopener noreferrer\" aria-label={mobile.editorial_title || \"Información de Ignition Poker\"}>\n          <img src={mobile.src} alt={mobile.editorial_title || \"Publicidad de Ignition Poker\"} width={640} height={200} loading=\"lazy\" decoding=\"async\" />\n        </a>\n      </aside>\n    );\n  }\n\n  return (\n    <aside className=\"shark-article-ad shark-article-ad-breakout\" aria-label={`Espacio patrocinado por Ignition Poker, ${slot === \"mid\" ? \"intermedio\" : \"final\"}`}>\n      <span className=\"shark-article-ad-label\">Publicidad · Ignition Poker</span>\n      <a className=\"shark-ignition-ad shark-ignition-ad-desktop\"\n        href=\"/ignition\" rel=\"sponsored\" aria-label=\"Ignition Poker: información de la Liga SHARKANIA y requisitos para participar\">\n        <span className=\"shark-ignition-ad-brand\">\n          <img src={IGNITION_LOGO} alt=\"Ignition Poker\" width={184} height={52} loading=\"lazy\" decoding=\"async\" />\n        </span>\n        <span className=\"shark-ignition-ad-message\">\n          <strong>LIGA SHARKANIA</strong>\n          <small>Cuatro jueves · noviembre 2026 · +18</small>\n        </span>\n        <span className=\"shark-ignition-ad-action\">Información de la liga <span aria-hidden=\"true\">↗</span></span>\n      </a>\n      <a className=\"shark-ignition-ad shark-ignition-ad-mobile\"\n        href=\"/ignition\" rel=\"sponsored\" aria-label=\"Ignition Poker: consulta la Liga SHARKANIA y sus condiciones\">\n        <span className=\"shark-ignition-ad-mobile-top\">\n          <img src={IGNITION_LOGO} alt=\"Ignition Poker\" width={112} height={41} loading=\"lazy\" decoding=\"async\" />\n          <span className=\"shark-ignition-ad-mobile-copy\"><strong>LIGA SHARKANIA</strong><small>Noviembre 2026 · +18</small></span>\n        </span>\n        <span className=\"shark-ignition-ad-mobile-bottom\">Información y condiciones <span aria-hidden=\"true\">↗</span></span>\n      </a>\n    </aside>\n  );\n}\n\n/**\n * Las creatividades antiguas del CMS son de una sola talla. Se presentan en\n * lienzos responsivos con la relación correcta sin deformarlas ni inventar una\n * versión móvil. Las creatividades nuevas deberán exportarse en ambos tamaños.\n */\n",
    "partner": "ignition",
    "exclusive": true,
    "articleSlug": "liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition",
    "slot": "final",
    "device": "mobile",
    "href": "/ignition",
    "legacyFormat": "html",
    "placement": "article_end"
  },
  {
    "id": "arena_fixed_ignition",
    "path": "src/pages/promotions.tsx",
    "blob": "bc4b2ceaaafdd601a4f1f3beb7426bda8bb82394",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "<ArenaFeaturedPromo number={1} tone=\"orange\" brand=\"Ignition Poker\" logo={logoIgnition}\n              kicker=\"LIGA OFICIAL · SHARKANIA\" title=\"Liga SHARKANIA · noviembre 2026\"\n              description=\"Cuatro jueves de póker en Ignition: 5, 12, 19 y 26 de noviembre, 21:00 h Chile. Buy-in US$3,30 y US$100 garantizados por fecha.\"\n              detail={<p className=\"text-xs leading-relaxed text-slate-200\">Ranking mensual, puntos dobles el 26 de noviembre y premios adicionales sujetos a inscripción y verificación.</p>}\n              footnote=\"Consulta las bases oficiales, las contraseñas y la elegibilidad antes de participar.\"\n              href=\"/ignition\" cta={isLeagueInWindow ? \"Inscripción y acceso\" : \"Consultar la liga\"} />\n            ",
    "partner": "ignition",
    "placement": "promotion_directory"
  },
  {
    "id": "arena_fixed_latinallin",
    "path": "src/pages/promotions.tsx",
    "blob": "bc4b2ceaaafdd601a4f1f3beb7426bda8bb82394",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "<ArenaFeaturedPromo number={2} tone=\"cyan\" brand=\"ClubGG · Latin Allin Póker\"\n              logo={logoClubggLatin} secondaryLogo={logoLatin} kicker=\"CLUB RECOMENDADO\"\n              title=\"Jackpot cash game · Latin Allin Póker\"\n              description=\"Mesas de cash game en ClubGG. Consulta el Bad Beat Jackpot informado por Latin Allin Póker y cómo incorporarte al club.\"\n              detail={clubStats ? <div>\n                <span className=\"text-[10px] font-bold uppercase tracking-wider text-cyan-200\">Jackpot informado · CLP</span>\n                <strong className=\"mt-1 block text-2xl font-black tabular-nums text-white\">{new Intl.NumberFormat(\"es-CL\",{style:\"currency\",currency:\"CLP\",maximumFractionDigits:0}).format(clubStats.bbjClp)}</strong>\n                {clubStats.lastUpdate && <span className=\"mt-1 block text-xs text-slate-300\">Última actualización indicada: {clubStats.lastUpdate}</span>}\n              </div> : <p className=\"text-xs text-slate-300\">Consulta en la guía del club el jackpot actualizado.</p>}\n              footnote=\"Monto sujeto a actualización y reglas del club; no implica premio garantizado.\"\n              href=\"/como-jugar-en-clubgg\" cta=\"Cómo jugar en ClubGG\" />\n            ",
    "partner": "latinallin",
    "placement": "promotion_directory"
  },
  {
    "id": "arena_featured_coinpoker",
    "path": "src/pages/promotions.tsx",
    "blob": "bc4b2ceaaafdd601a4f1f3beb7426bda8bb82394",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "{verifiedPartnerPosts.map(promo => {\n              const coin = promo.slug === \"coinpoker-bono-bienvenida-150-2026\";\n              return <ArenaFeaturedPromo key={promo.id} number={coin ? 3 : 4} tone={coin ? \"violet\" : \"gold\"}\n                brand={coin ? \"CoinPoker\" : \"WPT Global\"} logo={coin ? logoCoinpoker : logoWpt}\n                kicker=\"OFERTA CON REVISIÓN EDITORIAL\"\n                title={promo.title} description={promo.excerpt}\n                cover={promo.image_thumbnail ?? undefined}\n                footnote={`Revisión: ${promoTag(promo,\"verified-on:\") ?? \"pendiente\"}. Consulta los requisitos oficiales y la disponibilidad en tu país.`}\n                href={`/promociones/${promo.slug}`} cta=\"Ver condiciones\" />;\n            })}\n            ",
    "partner": "coinpoker",
    "articleSlug": "coinpoker-bono-bienvenida-150-2026",
    "placement": "promotion_directory",
    "dynamic": true
  },
  {
    "id": "arena_featured_wptglobal",
    "path": "src/pages/promotions.tsx",
    "blob": "bc4b2ceaaafdd601a4f1f3beb7426bda8bb82394",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "{verifiedPartnerPosts.map(promo => {\n              const coin = promo.slug === \"coinpoker-bono-bienvenida-150-2026\";\n              return <ArenaFeaturedPromo key={promo.id} number={coin ? 3 : 4} tone={coin ? \"violet\" : \"gold\"}\n                brand={coin ? \"CoinPoker\" : \"WPT Global\"} logo={coin ? logoCoinpoker : logoWpt}\n                kicker=\"OFERTA CON REVISIÓN EDITORIAL\"\n                title={promo.title} description={promo.excerpt}\n                cover={promo.image_thumbnail ?? undefined}\n                footnote={`Revisión: ${promoTag(promo,\"verified-on:\") ?? \"pendiente\"}. Consulta los requisitos oficiales y la disponibilidad en tu país.`}\n                href={`/promociones/${promo.slug}`} cta=\"Ver condiciones\" />;\n            })}\n            ",
    "partner": "wptglobal",
    "articleSlug": "wpt-global-paquete-bienvenida-2026",
    "placement": "promotion_directory",
    "dynamic": true
  },
  {
    "id": "artwork_coinpoker-bono-bienvenida-150-2026",
    "path": "src/components/marketing/promotion-artwork.tsx",
    "blob": "04ec0f0d0dcbb7da6c4251de014b59d8ee7e188e",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "function tagline(post: PromoPost): { kicker: string; focus: string } {\n  if (post.slug === \"coinpoker-bono-bienvenida-150-2026\") {\n    return { kicker: \"BONO DE BIENVENIDA\", focus: \"150% · hasta US$2.000\" };\n  }\n  if (post.slug === \"coinpoker-pgt-kickoff-noviembre-2026\") {\n    return { kicker: \"PGT KICKOFF\", focus: \"8–30 NOV 2026\" };\n  }\n  if (post.slug === \"wpt-global-paquete-bienvenida-2026\") {\n    return { kicker: \"NUEVOS JUGADORES\", focus: \"Bienvenida WPT Global\" };\n  }\n  return { kicker: \"PROMOCIONES SHARKANIA\", focus: \"Revisa las condiciones\" };\n}\n\n",
    "partner": "coinpoker",
    "articleSlug": "coinpoker-bono-bienvenida-150-2026",
    "legacyFormat": "generated-artwork",
    "dynamic": true,
    "placement": null
  },
  {
    "id": "artwork_coinpoker-pgt-kickoff-noviembre-2026",
    "path": "src/components/marketing/promotion-artwork.tsx",
    "blob": "04ec0f0d0dcbb7da6c4251de014b59d8ee7e188e",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "function tagline(post: PromoPost): { kicker: string; focus: string } {\n  if (post.slug === \"coinpoker-bono-bienvenida-150-2026\") {\n    return { kicker: \"BONO DE BIENVENIDA\", focus: \"150% · hasta US$2.000\" };\n  }\n  if (post.slug === \"coinpoker-pgt-kickoff-noviembre-2026\") {\n    return { kicker: \"PGT KICKOFF\", focus: \"8–30 NOV 2026\" };\n  }\n  if (post.slug === \"wpt-global-paquete-bienvenida-2026\") {\n    return { kicker: \"NUEVOS JUGADORES\", focus: \"Bienvenida WPT Global\" };\n  }\n  return { kicker: \"PROMOCIONES SHARKANIA\", focus: \"Revisa las condiciones\" };\n}\n\n",
    "partner": "coinpoker",
    "articleSlug": "coinpoker-pgt-kickoff-noviembre-2026",
    "legacyFormat": "generated-artwork",
    "dynamic": true,
    "placement": null
  },
  {
    "id": "artwork_wpt-global-paquete-bienvenida-2026",
    "path": "src/components/marketing/promotion-artwork.tsx",
    "blob": "04ec0f0d0dcbb7da6c4251de014b59d8ee7e188e",
    "commit": "94b0296a4eb950862918ea67b772560e53d7990d",
    "sourceText": "function tagline(post: PromoPost): { kicker: string; focus: string } {\n  if (post.slug === \"coinpoker-bono-bienvenida-150-2026\") {\n    return { kicker: \"BONO DE BIENVENIDA\", focus: \"150% · hasta US$2.000\" };\n  }\n  if (post.slug === \"coinpoker-pgt-kickoff-noviembre-2026\") {\n    return { kicker: \"PGT KICKOFF\", focus: \"8–30 NOV 2026\" };\n  }\n  if (post.slug === \"wpt-global-paquete-bienvenida-2026\") {\n    return { kicker: \"NUEVOS JUGADORES\", focus: \"Bienvenida WPT Global\" };\n  }\n  return { kicker: \"PROMOCIONES SHARKANIA\", focus: \"Revisa las condiciones\" };\n}\n\n",
    "partner": "wptglobal",
    "articleSlug": "wpt-global-paquete-bienvenida-2026",
    "legacyFormat": "generated-artwork",
    "dynamic": true,
    "placement": null
  }
];
