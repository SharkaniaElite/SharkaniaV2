export function buildLegacyDryRun(input,staticSources,diagnostics=[]){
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
