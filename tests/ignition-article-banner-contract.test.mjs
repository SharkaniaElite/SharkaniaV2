import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
const read = path => readFileSync(new URL("../" + path, import.meta.url), "utf8");

test("Ignition November news has only its own two sponsored inline banners", () => {
  const post = read("src/pages/blog-post.tsx");
  const banners = read("src/components/blog/article-ads.tsx");
  assert.match(banners, /liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition/);
  assert.match(banners, /IGNITION_LOGO/);
  assert.match(banners, /Ignition Poker/);
  assert.match(banners, /useBanners\(\)\.slots\[/);
  assert.match(banners, /approvedPair/);
  assert.match(banners, /desktop\?\.partner_id === "ignition"/);
  assert.match(banners, /mobile\?\.partner_id === "ignition"/);
  assert.match(banners, /bannerIsReviewed\(desktop\) && bannerIsReviewed\(mobile\)/);
  assert.match(banners, /href="\/ignition"/);
  assert.match(post, /isIgnitionLeagueArticle\(post\) \? <LegacySurfaceGate surface="ignition_exclusive"><IgnitionArticleBanner slot="mid"/);
  assert.match(post, /isIgnitionLeagueArticle\(post\) \? <LegacySurfaceGate surface="ignition_exclusive"><IgnitionArticleBanner slot="final"/);
  assert.match(post, /<PageShell showMarketing=\{!isIgnitionSponsoredArticle/);
  assert.match(post, /<WptBanner slot="mid"/); // Existing non-Ignition articles retain their ad route.
  assert.match(post, /<WptBanner slot="final"/);
});

test("Article exclusivity also suppresses global top strips and floating ads", () => {
  const pageShell = read("src/components/layout/page-shell.tsx");
  const floating = read("src/components/marketing/FloatingCTA.tsx");
  assert.match(pageShell, /showMarketing = true/);
  assert.match(pageShell, /showMarketing && hasTopBanner/);
  assert.match(pageShell, /showMarketing && <VerifiedBannerStrip/);
  assert.match(floating, /location\.pathname === "\/noticias\/liga-sharkania-noviembre-2026-fechas-puntos-premios-ignition"/);
});

test("Editorial ads use 970×250 desktop and 640×200 mobile without distorting legacy images", () => {
  const ads = read("src/components/blog/article-ads.css");
  const defaults = read("src/lib/api/site-settings.ts");
  const banner = read("src/components/blog/wpt-banner.tsx");
  const admin = read("src/pages/super-admin.tsx");
  assert.match(ads, /aspect-ratio:970\s*\/\s*250/);
  assert.match(ads, /aspect-ratio:640\/200/);
  assert.match(ads, /object-fit:cover/);
  assert.match(ads, /shark-article-ad-legacy/);
  assert.match(banner, /banner.width === 970 && banner.height === 250/);
  assert.match(banner, /banner.width === 640 && banner.height === 200/);
  assert.match(banner, /shark-article-ad-breakout/);
  assert.match(defaults, /width: 970, height: 250, label: "Ignition Poker · Liga SHARKANIA · PC"/);
  assert.match(defaults, /final: \{\s*enabled: true,\s*desktop: \{ src: "", href: "", width: 970, height: 250, label: "ClubGG · Latin Allin Póker · PC"/);
  assert.match(defaults, /width: 640, height: 200, label: "Ignition Poker · Liga SHARKANIA · móvil"/);
  assert.match(defaults, /ignition_article_mid: BannerSlotConfig/);
  assert.match(defaults, /ignition_article_final: BannerSlotConfig/);
  assert.match(admin, /Exclusivo Ignition: banner intermedio del artículo/);
  assert.match(admin, /Exclusivo Ignition: banner final del artículo/);
  assert.match(admin, /value=\{banner\?\.verified_on \?\? ""\}/);
  assert.match(admin, /value=\{banner\?\.review_by \?\? ""\}/);
  assert.match(admin, /value=\{banner\?\.source_url \?\? ""\}/);
  assert.match(admin, /createImageBitmap\(file\)/);
  assert.match(admin, /expectedWidth = side === "desktop" \? 970 : 640/);
  assert.match(admin, /expectedHeight = side === "desktop" \? 250 : 200/);
  assert.match(admin, /validateRemoteBanner/);
});

test("Independent admin toggles retain media configurations and preserve editorial exceptions", () => {
  const defaults = read("src/lib/api/site-settings.ts");
  const banner = read("src/components/blog/wpt-banner.tsx");
  const admin = read("src/pages/super-admin.tsx");
  const article = read("src/pages/blog-post.tsx");
  assert.match(defaults, /enabled\?: boolean/);
  assert.match(defaults, /enabled: data\.value\.slots\[key\]\.enabled/);
  assert.match(banner, /if \(slotCfg\.enabled === false\) return null/);
  assert.match(admin, /aria-checked=\{value\.enabled !== false\}/);
  assert.match(admin, /onChange\(\{ \.\.\.value, enabled: value\.enabled === false \}\)/);
  assert.match(admin, /title: "Banner editorial intermedio",/);
  assert.match(admin, /Banner editorial final · ClubGG \/ Latin Allin Póker/);
  assert.match(article, /post\.category === "Promociones" \? <PartnerPromotionPanel/);
  assert.match(article, /post\.custom_banner_mid_src \? <LegacySurfaceGate surface="article_override"><ArticleImageBanner/);
  assert.match(article, /post\.custom_banner_final_src \? <LegacySurfaceGate surface="article_override"><ArticleImageBanner/);
});

test("Editorial reading improvements remain isolated from forms, leagues, and ELO", () => {
  const post = read("src/pages/blog-post.tsx");
  const style = read("src/styles/arena-article-quick.css");
  assert.match(post, /className="blog-grid shark-article-page"/);
  assert.match(post, /className="shark-article-title/);
  assert.match(post, /className="shark-article-lede/);
  assert.match(style, /shark-article-page h2/);
  assert.match(style, /focus-visible/);
});

test("Official November bases have two responsive Ignition banners without competitor ads", () => {
  const article = read("src/pages/blog-post.tsx");
  const ads = read("src/components/blog/article-ads.tsx");
  const css = read("src/components/blog/article-ads.css");
  const floating = read("src/components/marketing/FloatingCTA.tsx");
  assert.match(ads, /bases-oficiales-liga-sharkania-noviembre-2026/);
  assert.match(article, /isIgnitionBasesArticle\(post\) \? <LegacySurfaceGate surface="ignition_exclusive"><IgnitionBasesBanner slot="mid"/);
  assert.match(article, /isIgnitionBasesArticle\(post\) \? <LegacySurfaceGate surface="ignition_exclusive"><IgnitionBasesBanner slot="final"/);
  assert.match(article, /showMarketing=\{!isIgnitionSponsoredArticle/);
  assert.match(ads, /<source media="\(max-width: 767px\)" srcSet=\{mobile\}/);
  assert.match(css, /shark-article-bases-banner\{max-width:320px;aspect-ratio:320\/100/);
  assert.match(floating, /noticias\/bases-oficiales-liga-sharkania-noviembre-2026/);
  for(const kind of ["mid","final"]) {
    const desktop = read(`public/images/banners/ignition-bases-${kind}-desktop-728x90.svg`);
    const mobile = read(`public/images/banners/ignition-bases-${kind}-mobile-320x100.svg`);
    assert.match(desktop,/width="728" height="90"/);
    assert.match(mobile,/width="320" height="100"/);
    assert.match(desktop,/Ignition/);
    assert.match(mobile,/Ignition/);
  }
});

test("Custom editorial banners precede promotion defaults, including short posts", () => {
  const article = read("src/pages/blog-post.tsx");
  const mid = article.indexOf('post.custom_banner_mid_src ? <LegacySurfaceGate surface="article_override"><ArticleImageBanner');
  const midDefault = article.indexOf('post.category === "Promociones" ? <PartnerPromotionPanel');
  const final = article.indexOf('post.custom_banner_final_src ? <LegacySurfaceGate surface="article_override"><ArticleImageBanner');
  const finalDefault = article.indexOf('post.category === "Promociones" ? null');
  assert.ok(mid >= 0 && mid < midDefault);
  assert.ok(final >= 0 && final < finalDefault);
  assert.match(article, /shortArticleMid/);
  assert.match(article, /post\.body\.filter\(b => b\.type === "h2"\)\.length < 3/);
});
test("Uploaded hero takes precedence over promotional artwork", () => {
  const article = read("src/pages/blog-post.tsx");
  assert.match(article, /\{post\.image_hero\s*\? <div/);
  assert.match(article, /<img src=\{post\.image_hero\}/);
  assert.match(article, /max-h-\[480px\]/);
  assert.match(article, /"object-contain" : "object-cover"/);
});
test("CMS exposes promotion review dates and checks the save result", () => {
  const editor = read("src/components/admin/blog-editor.tsx");
  for (const tag of ["verified-on:", "review-by:", "starts-on:", "official-end:"]) assert.ok(editor.includes(tag));
  assert.match(editor, /result\.error \|\| !result\.data/);
  assert.match(editor, /Completa la imagen y el destino/);
});
