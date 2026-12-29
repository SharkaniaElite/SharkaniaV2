import { WptWelcomeBanner } from "../components/marketing/wpt-welcome-banner";
import { OptimusSponsorBanner, useOptimusArticleDesktop } from "../components/marketing/optimus-sponsor-banner";
import { isOptimusArticleEligible } from "../lib/optimus-sponsor";
import { MarketingV2ReviewedSlot } from "../components/marketing/marketing-v2-reviewed-slot";
import { MarketingV2PreviewSlot } from "../components/marketing/marketing-v2-page-preview";
import { LegacySurfaceGate } from "../components/marketing/marketing-v2-release-boundary";
// src/pages/blog-post.tsx
import { useArticleSchema, useBreadcrumbSchema } from "../components/seo/structured-data";
import { Fragment, useEffect, useState, useRef } from "react";
import { useParams, Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Clock, Share2, ChevronRight, Lock, Check } from "lucide-react";
import { PageShell } from "../components/layout/page-shell";
import { getBlogPost, formatBlogDate, type BlogPost, type BlogBlock } from "../lib/api/blog";
import { SEOHead } from "../components/seo/seo-head";
import { renderWithLinks, renderWithLinksAndGlossary } from "../lib/render-inline-links";
import { useGlossaryTerms } from "../hooks/use-glossary";
import type { GlossaryTerm } from "../lib/api/glossary";
import { WptBanner } from "../components/blog/wpt-banner";
import { ArticleImageBanner, IgnitionArticleBanner, IgnitionBasesBanner, isIgnitionLeagueArticle, isIgnitionBasesArticle, isIgnitionSponsoredArticle } from "../components/blog/article-ads";
import "../styles/arena-article-quick.css";
import { PromotionArtwork } from "../components/marketing/promotion-artwork";
import { PartnerPromotionPanel } from "../components/marketing/partner-promotion-panel";
import { TableOfContents, slugify } from "../components/blog/table-of-contents";
import { RelatedPosts } from "../components/blog/related-posts";
import { useAuthStore } from "../stores/auth-store";
import { claimBlogReward } from "../lib/api/players";
import { supabase } from "../lib/supabase";
import { getEditorialPath, getEditorialSection, getEditorialSectionLabel } from "../lib/editorial-routing";
import { getRumbleEmbedUrl } from "../lib/rumble-embed";
import { getYouTubeShortEmbedUrl } from "../lib/youtube-short-embed";

// Importaciones para interceptar las landings dinámicas
import { PromoFreerollPage } from "./promo-freeroll";
import { PromoIgnitionBonusPage } from "./promo-ignition-bonus";

// ── OG Meta ───────────────────────────────────────────────
function setOGMeta(post: BlogPost) {
  const set = (property: string, content: string) => {
    let el = document.querySelector(`meta[property="${property}"]`) as HTMLMetaElement;
    if (!el) { el = document.createElement("meta"); el.setAttribute("property", property); document.head.appendChild(el); }
    el.setAttribute("content", content);
  };
  const setName = (name: string, content: string) => {
    let el = document.querySelector(`meta[name="${name}"]`) as HTMLMetaElement;
    if (!el) { el = document.createElement("meta"); el.setAttribute("name", name); document.head.appendChild(el); }
    el.setAttribute("content", content);
  };
  document.title = `${post.title} — Sharkania`;
  set("og:title", post.title);
  set("og:description", post.excerpt);
  set("og:type", "article");
  set("og:url", window.location.href);
  set("article:published_time", post.published_at ?? "");
  if (post.image_og) {
    const ogUrl = new URL(post.image_og, window.location.origin).href;
    set("og:image", ogUrl);
    set("og:image:width", "1200");
    set("og:image:height", "630");
    setName("twitter:card", "summary_large_image");
    setName("twitter:image", ogUrl);
  }
}

function resetOGMeta() { document.title = "Sharkania"; }

// ── Skeleton ──────────────────────────────────────────────
function PostSkeleton() {
  return (
    <div className="animate-sk-pulse">
      <div className="w-full h-72 bg-sk-bg-3" />
      <div className="max-w-3xl mx-auto px-6 py-12">
        <div className="h-4 w-20 rounded bg-sk-bg-4 mb-8" />
        <div className="flex gap-3 mb-5">
          <div className="h-5 w-28 rounded-full bg-sk-bg-4" />
          <div className="h-5 w-20 rounded-full bg-sk-bg-4" />
        </div>
        <div className="h-10 w-full rounded bg-sk-bg-4 mb-2" />
        <div className="h-10 w-3/4 rounded bg-sk-bg-4 mb-6" />
        <div className="h-4 w-full rounded bg-sk-bg-4 mb-2" />
        <div className="h-4 w-5/6 rounded bg-sk-bg-4 mb-10" />
        <div className="space-y-3">
          {[1,2,3,4].map((i) => (
            <div key={i} className="h-4 rounded bg-sk-bg-4" style={{ width: `${90 - i * 5}%` }} />
          ))}
        </div>
      </div>
    </div>
  );
}

// ── Block Renderer ────────────────────────────────────────
function BlockRenderer({ block, inlineImage, h2Index, postTitle, glossaryTerms, alreadyLinked, post }: { block: BlogBlock; inlineImage: string | null; h2Index: number; postTitle: string; glossaryTerms: GlossaryTerm[]; alreadyLinked: Set<string>; post: BlogPost; }) {
  
  // 🔥 Función auxiliar para procesar texto (Markdown Links + Glosario automático)
  const renderSafeContent = (text: string) => {
    return renderWithLinksAndGlossary(text, glossaryTerms, alreadyLinked);
  };

  // 🔥 Función auxiliar específica para H2 (Solo Markdown Links, sin Glosario)
  const renderSafeH2 = (text: string) => {
    return renderWithLinks(text);
  };

  if (block.type === "h2") {
    return (
      <>
        <h2 id={slugify(block.content ?? "")} className="text-sk-xl font-extrabold text-sk-text-1 tracking-tight mt-12 mb-4 first:mt-0 scroll-mt-20">
          {renderSafeH2(block.content ?? "")}
        </h2>
        {h2Index === 2 && inlineImage && (
          <div className="my-6 rounded-xl overflow-hidden border border-sk-border-2">
            <img 
              src={inlineImage} 
              alt={`Gráfico explicativo para: ${postTitle}`} 
              loading="lazy" 
              className="w-full h-auto" 
            />
          </div>
        )}
        <LegacySurfaceGate surface="article_mid">
        {h2Index === 3 && (
          isIgnitionBasesArticle(post) ? <LegacySurfaceGate surface="ignition_exclusive"><IgnitionBasesBanner slot="mid" /></LegacySurfaceGate>
          : isIgnitionLeagueArticle(post) ? <LegacySurfaceGate surface="ignition_exclusive"><IgnitionArticleBanner slot="mid" /></LegacySurfaceGate>
          : post.custom_banner_mid_src ? <LegacySurfaceGate surface="article_override"><ArticleImageBanner src={post.custom_banner_mid_src} href={post.custom_banner_mid_href} label="Publicidad editorial intermedia" /></LegacySurfaceGate>
          : post.category === "Promociones" ? <PartnerPromotionPanel post={post} />
          : <WptBanner slot="mid" />
        )}
        </LegacySurfaceGate>
      </>
    );
  }
  
  if (block.type === "h3") return <h3 className="text-sk-md font-bold text-sk-text-1 mt-8 mb-3">{renderSafeContent(block.content ?? "")}</h3>;
  
  if (block.type === "p") return <p className="text-sk-base text-sk-text-2 leading-relaxed mb-5">{renderSafeContent(block.content ?? "")}</p>;

  if (block.type === "callout") return <div className="my-8 rounded-lg border border-sk-accent/20 bg-sk-accent-dim px-6 py-5"><p className="text-sk-base text-sk-text-1 font-medium leading-relaxed">{renderSafeContent(block.content ?? "")}</p></div>;
  
  if (block.type === "stat") return <div className="my-8 rounded-xl border border-sk-border-2 bg-sk-bg-2 px-6 py-6 flex items-center gap-5"><span className="text-[2.5rem] font-extrabold text-sk-accent leading-none shrink-0">{block.value}</span><p className="text-sk-base text-sk-text-2 leading-snug">{renderSafeContent(block.content ?? "")}</p></div>;
  
  if (block.type === "list") return <ul className="my-5 space-y-2 pl-5 list-none">{(block.items ?? []).map((item, j) => (<li key={j} className="text-sk-base text-sk-text-2 leading-relaxed relative before:content-[''] before:absolute before:-left-3.5 before:top-[10px] before:w-1.5 before:h-1.5 before:rounded-full before:bg-sk-accent">{renderSafeContent(item)}</li>))}</ul>;
  
  if (block.type === "image") {
    return (
      <figure className="my-10">
        <div className="overflow-hidden rounded-xl border border-sk-border-2 bg-sk-bg-3">
          <img src={block.value} alt={block.content || "Imagen de Sharkania"} loading="lazy" className="w-full h-auto object-cover" />
        </div>
        {block.content && (
          <figcaption className="text-center text-sk-xs text-sk-text-4 mt-3 font-mono">
            {block.content}
          </figcaption>
        )}
      </figure>
    );
  }

  if (block.type === "box") {
    let boxStyle = "bg-sk-bg-2 border-sk-border-2"; // Base
    let textStyle = "text-sk-text-1";
    
    if (block.value === "gradient") {
      boxStyle = "bg-gradient-to-r from-orange-500/20 to-red-600/10 border-orange-500/30 shadow-[0_0_25px_rgba(249,115,22,0.15)]";
      textStyle = "text-orange-100 font-semibold";
    } else if (block.value === "shadow") {
      boxStyle = "bg-sk-bg-1 border-sk-border-1 shadow-[0_25px_50px_rgba(0,0,0,0.8)]";
    } else if (block.value === "3d") {
      boxStyle = "bg-sk-bg-3 border-t border-l border-white/10 border-b-[4px] border-r-[4px] border-orange-500 shadow-lg";
    }

    return (
      <div className={`my-8 p-6 rounded-xl border ${boxStyle}`}>
        <p className={`text-sk-base leading-relaxed font-medium ${textStyle}`}>
          {renderSafeContent(block.content ?? "")}
        </p>
      </div>
    );
  }

  if (block.type === "video") {
    const youtubeSrc = getYouTubeShortEmbedUrl(block.value);
    if (youtubeSrc) {
      return (
        <figure className="my-10 mx-auto w-full max-w-[360px]">
          <div className="overflow-hidden rounded-xl border border-sk-border-2 bg-[#0a0a0a] shadow-lg">
            <iframe
              src={youtubeSrc}
              title="YouTube Short en Sharkania"
              loading="lazy"
              className="block w-full aspect-[9/16]"
              allow="encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          </div>
          <figcaption className="text-center text-sk-xs text-sk-text-4 mt-3">
            <a href={block.value} target="_blank" rel="noopener noreferrer" className="underline">Ver en YouTube</a>
          </figcaption>
        </figure>
      );
    }
    const rumbleSrc = getRumbleEmbedUrl(block.value);
    return (
      <figure className="my-10">
        <div className="overflow-hidden rounded-xl border border-sk-border-2 bg-[#0a0a0a] shadow-lg">
          {rumbleSrc ? (
            <iframe
              src={rumbleSrc}
              title="Video de Rumble en Sharkania"
              loading="lazy"
              className="block w-full aspect-video"
              allow="fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
            />
          ) : (
            <video
              controls
              controlsList="nodownload"
              preload="metadata"
              poster={block.content || undefined}
              className="w-full h-auto object-contain max-h-[600px]"
            >
              <source src={block.value} />
              Tu navegador no soporta la reproducción de video.
            </video>
          )}
        </div>
      </figure>
    );
  }

  if (block.type === "button") {
    const affiliate = post.category === "Promociones" && /afiliad/i.test(block.content || "");
    return (
      <div className="my-8 flex justify-center">
        <a
          href={block.value || '#'}
          target="_blank"
          rel={affiliate ? "sponsored noopener noreferrer" : "noopener noreferrer"}
          className={`inline-flex max-w-full w-full sm:w-auto items-center justify-center gap-2 px-6 py-3.5 rounded-lg border text-center text-sm sm:text-base font-bold leading-snug transition-colors duration-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sk-accent ${affiliate ? "bg-sk-accent hover:bg-cyan-300 border-sk-accent text-sk-bg-0" : "bg-sk-bg-2 hover:bg-sk-bg-3 border-sk-border-3 text-sk-text-1 hover:border-sk-accent/50"}`}
        >
          <span>{block.content || "Consultar información"}</span>
          <ChevronRight size={17} className="shrink-0" aria-hidden="true" />
        </a>
      </div>
    );
  }

  // Default: Párrafo
  return <p className="text-sk-base text-sk-text-2 leading-relaxed mb-5">{renderSafeContent(block.content ?? "")}</p>;
}

// ── Page ──────────────────────────────────────────────────
export default function BlogPostPage() {
  const { slug }    = useParams<{ slug: string }>();
  const navigate    = useNavigate();
  const [post, setPost]       = useState<BlogPost | null>(null);
  const [loading, setLoading] = useState(true);
  const [resolvedSlug,setResolvedSlug]=useState<string|null>(null);
  const [error, setError]     = useState(false);
  const optimusDesktop = useOptimusArticleDesktop();
  const showOptimus = !!post && isOptimusArticleEligible({
    ready: !loading && !error && resolvedSlug === slug && post.slug === slug && post.published === true
      && typeof post.published_at === "string" && Number.isFinite(Date.parse(post.published_at)) && Date.parse(post.published_at) <= Date.now(),
    category: post.category, exclusive: isIgnitionSponsoredArticle(post), tags: post.tags,
  });
  const h2Count               = useRef(0);
  const { data: glossaryTerms } = useGlossaryTerms();
  const alreadyLinked = useRef(new Set<string>());

  // Gamificación y Minería
  const { user, isAuthenticated, refreshProfile } = useAuthStore();
  const REWARD_AMOUNT = 10;
  // Mirrors the server-verified claim_blog_reward_secure RPC.
  const XP_REWARD = 50;
  const [initialTime, setInitialTime] = useState(0);
  const [timeLeft, setTimeLeft] = useState(0);
  const [hasScrolledToBottom, setHasScrolledToBottom] = useState(false);
  const [claimed, setClaimed] = useState(false);
  const [isClaiming, setIsClaiming] = useState(false);
  const [copied, setCopied] = useState(false);

  // 1. Hooks de SEO
  useArticleSchema({
    title: post?.title ?? '',
    description: post?.excerpt ?? '',
    slug: post?.slug ?? '',
    publishedAt: post?.published_at ?? '',
    category: post?.category ?? '',
    imageUrl: post?.image_og ?? undefined,
  });

  useBreadcrumbSchema(post ? [
    { name: "Inicio", url: "https://sharkania.com" },
    { name: getEditorialSectionLabel(post.category), url: `https://sharkania.com/${getEditorialSection(post.category)}` },
    { name: post.title, url: `https://sharkania.com${getEditorialPath(post.category, post.slug)}` },
  ] : []);

  // 2. Hook de carga de datos
  useEffect(() => {
    setResolvedSlug(null);
    if (!slug) return;
    let active=true;
    window.scrollTo(0, 0);
    getBlogPost(slug)
      .then((data) => {
        if(!active)return;
        if (!data) { navigate("/blog", { replace: true }); }
        else { 
          setPost(data);
          setResolvedSlug(slug); 
          setOGMeta(data); 
          h2Count.current = 0;
          alreadyLinked.current = new Set(); 
          
          const timeInSeconds = (data.read_time || 3) * 60;
          setInitialTime(timeInSeconds);
          setTimeLeft(timeInSeconds);
        }
      })
      .catch(() => {if(active)setError(true);})
      .finally(() => {if(active)setLoading(false);});
    return () => {active=false;resetOGMeta();};
  }, [slug, navigate]);

  // 3. Hook de temporizador
  useEffect(() => {
    if (!isAuthenticated || timeLeft <= 0 || claimed) return;

    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        setTimeLeft((prev) => (prev > 0 ? prev - 1 : 0));
      }
    }, 1000);

    return () => clearInterval(timer);
  }, [isAuthenticated, timeLeft, claimed]);

  // El tiempo de lectura se registra en el servidor y cada artículo puede premiarse una sola vez.
  useEffect(() => {
    if (!post?.id || !user?.id) {
      setClaimed(false);
      return;
    }
    let cancelled = false;
    async function initStudy() {
      const id = post!.id;
      await supabase.rpc("start_blog_study", { p_post_id: id });
      const { data } = await supabase.from("blog_reward_claims")
        .select("post_id").eq("user_id", user!.id).eq("post_id", id).maybeSingle();
      if (!cancelled) setClaimed(!!data);
    }
    void initStudy();
    return () => { cancelled = true; };
  }, [post?.id, user?.id]);

  // 4. Referencia y Hook de Scroll
  const rewardBoxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!rewardBoxRef.current) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setHasScrolledToBottom(true);
        }
      },
      { threshold: 0.3 } 
    );

    observer.observe(rewardBoxRef.current);

    return () => observer.disconnect();
  }, [loading, post]);

  // Funciones de utilidad
  const handleClaimCoins = async () => {
    if (!user || timeLeft > 0 || !hasScrolledToBottom || claimed) return;
    
    setIsClaiming(true);
    try {
      await claimBlogReward(post!.id);
      await refreshProfile(); 
      setClaimed(true);
    } catch (error) {
      if (error instanceof Error && error.message === "already_claimed") setClaimed(true);
      console.error("Error reclamando recompensa", error);
    } finally {
      setIsClaiming(false);
    }
  };

  const handleCopyLink = async () => {
    try { 
      await navigator.clipboard.writeText(window.location.href); 
      setCopied(true);
      setTimeout(() => setCopied(false), 2000); 
    }
    catch (err) { console.error("Error copiando", err); }
  };

  const handleNativeShare = async () => {
    if (navigator.share) {
      try {
        await navigator.share({
          title: post?.title || "Sharkania",
          text: post?.excerpt || "Lee este excelente artículo en Sharkania",
          url: window.location.href,
        });
      } catch (err) {
        // Ignoramos el error si el usuario simplemente cierra el menú de compartir
        console.warn("Error al compartir:", err);
      }
    } else {
      // Fallback: Si el navegador no soporta el menú nativo (PCs antiguos), copiamos el enlace
      handleCopyLink();
    }
  };

  // 🔥 🧠 INTERCEPTOR MÁGICO REUBICADO
  // Ahora está DESPUÉS de todos los Hooks, cumpliendo con las reglas de React.
  if (slug === "freeroll-diario") {
    return <PromoFreerollPage />;
  }
  if (slug === "ignition-bonus") {
    return <PromoIgnitionBonusPage />;
  }

  // Si no es ninguna de las promos especiales, renderizamos el blog normal
  return (
    <PageShell showMarketing={!isIgnitionSponsoredArticle({ slug: slug ?? "" })} showArticleSponsorHeader={showOptimus}>
      {/* Breadcrumb */}
      <div className="border-b border-sk-border-1 bg-sk-bg-1/80 backdrop-blur-sm sticky top-14 z-40">
        <div className="max-w-3xl mx-auto px-6 py-2.5 flex items-center justify-between">
          <nav className="flex items-center gap-1.5 text-[11px] text-sk-text-4">
            <Link to="/" className="hover:text-sk-text-2 transition-colors">Inicio</Link>
            <ChevronRight size={10} />
            <Link to={`/${getEditorialSection(post?.category)}`} className="hover:text-sk-text-2 transition-colors">{getEditorialSectionLabel(post?.category)}</Link>
            {post && (
              <>
                <ChevronRight size={10} />
                <span className="text-sk-text-3 truncate max-w-[200px]">{post.category}</span>
              </>
            )}
          </nav>
          
          <div className="flex items-center gap-3">
            {/* 🎯 RADAR DE MINERÍA FLOTANTE */}
            <div className="hidden sm:flex items-center gap-1.5 px-2 py-1 bg-sk-bg-0 border border-sk-border-2 rounded font-mono text-[10px] font-bold shadow-sm">
              <img 
                src="https://nhpjzywfzljtlqaigzed.supabase.co/storage/v1/object/public/Logos%20Sharkania/shark-coin-pro.avif" 
                alt="SC" 
                className={`w-3.5 h-3.5 ${timeLeft <= 0 ? "drop-shadow-[0_0_5px_rgba(251,191,36,0.8)]" : "grayscale opacity-70"}`} 
              />
              <span className={timeLeft <= 0 ? "text-sk-green" : "text-sk-text-2"}>
                {timeLeft > 0 
                  ? `${Math.floor(timeLeft / 60)}:${String(timeLeft % 60).padStart(2, '0')}` 
                  : "LISTO ⬇️"}
              </span>
            </div>

            <button onClick={handleNativeShare} className="flex items-center gap-1.5 text-sk-sm text-sk-text-2 hover:text-sk-accent transition-colors min-w-[85px] justify-end">
              {copied ? (
                <><Check size={13} className="text-sk-green" /> <span className="text-sk-green">Copiado</span></>
              ) : (
                <><Share2 size={13} /> Compartir</>
              )}
            </button>
          </div>
        </div>
      </div>

      {loading && <PostSkeleton />}

      {error && (
        <div className="max-w-3xl mx-auto px-6 py-12">
          <div className="rounded-xl border border-sk-red/20 bg-sk-red-dim p-8 text-center">
            <p className="text-sk-sm text-sk-red mb-4">No se pudo cargar el artículo.</p>
            <Link to="/blog" className="text-sk-sm text-sk-accent hover:underline">Volver al blog</Link>
          </div>
        </div>
      )}

      {!loading && !error && post && (
        <>
          <SEOHead title={(post.seo_title || post.title).replace(/\s*\|\s*Sharkania\s*$/i, "")} description={post.seo_description || post.excerpt} path={getEditorialPath(post.category, post.slug)} ogType="article" ogImage={post.image_og ?? undefined} />

          {(post.image_hero || post.category === "Promociones") && (
            <div className="max-w-[1120px] mx-auto px-4 sm:px-6 pt-8">
              {post.image_hero
                ? <div className="overflow-hidden rounded-2xl border border-sk-border-2 bg-sk-bg-3">
                  <img src={post.image_hero} alt={`Portada del artículo: ${post.title}`}
                    fetchPriority="high" loading="eager" decoding="async" width={1200} height={600}
                    className={`block w-full h-auto max-h-[480px] ${post.category === "Promociones" ? "object-contain" : "object-cover"}`} />
                </div>
                : <PromotionArtwork post={post} variant="hero" priority className="rounded-2xl border border-sk-accent/15 shadow-sm" />}
            </div>
          )}

          <style>{`.blog-grid { max-width: 800px; margin: 0 auto; padding: 0 1.5rem; }
          .shark-article-ad-sidebar { display: none; min-width: 0; }
          @media (min-width: 768px) {
            .blog-grid:has(> .shark-article-ad-sidebar [data-marketing-v2-slot="article_sidebar"]) {
              max-width: 1120px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(200px, min(30vw, 300px)); gap: 24px; align-items: start;
            }
            .shark-article-ad-sidebar:has([data-marketing-v2-slot="article_sidebar"]) { display: block; padding-top: 3rem; }
          }
          @media (min-width: 1024px) {
            .blog-grid:has(> .shark-article-ad-sidebar [data-optimus-sponsor-banner="vertical"]) {
              max-width: 1120px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(200px, min(30vw, 300px)); gap: 24px; align-items: start;
            }
            .shark-article-ad-sidebar:has([data-optimus-sponsor-banner="vertical"]) { display: block; padding-top: 3rem; }
          }`}</style>

          <div className="blog-grid shark-article-page">
            <div style={{ minWidth: 0 }}>
              <div className="py-12">
                <Link to={`/${getEditorialSection(post.category)}`} className="inline-flex items-center gap-1.5 text-sk-sm text-sk-text-3 hover:text-sk-text-1 transition-colors mb-8">
                  <ArrowLeft size={14} /> Volver a {getEditorialSectionLabel(post.category)}
                </Link>

                <p className="shark-article-context">{post.category === "Noticias" ? "ACTUALIDAD DEL PÓKER" : post.category === "Promociones" ? "PROMOCIONES DE PÓKER" : "BIBLIOTECA DE PÓKER"}</p>
                <div className="flex items-center gap-3 mb-5 flex-wrap">
                  <span className="inline-flex items-center px-2.5 py-1 rounded-full bg-sk-accent-dim text-sk-accent text-[11px] font-semibold uppercase tracking-wider">
                    {post.category}
                  </span>
                  <span className="flex items-center gap-1.5 text-[11px] text-sk-text-3">
                    <Clock size={11} /> {post.read_time} min de lectura
                  </span>
                  <span className="text-[11px] text-sk-text-4">{formatBlogDate(post.published_at)}</span>
                </div>

                <h1 className="shark-article-title text-sk-3xl font-extrabold text-sk-text-1 tracking-tight leading-tight mb-6">{post.title}</h1>

                {post.category === "Promociones" && (() => {
                  const tags = post.tags || [];
                  const checked = tags.find((tag) => tag.startsWith("verified-on:"));
                  const reviewBy = tags.find((tag) => tag.startsWith("review-by:"))?.slice("review-by:".length);
                  const officialEnd = tags.find((tag) => tag.startsWith("official-end:"))?.slice("official-end:".length);
                  const parts = new Intl.DateTimeFormat("en-GB", {timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit"}).formatToParts(new Date());
                  const piece = (part: string) => parts.find((entry) => entry.type === part)?.value || "";
                  const today = `${piece("year")}-${piece("month")}-${piece("day")}`;
                  const shouldReview = !checked || (reviewBy && today > reviewBy) || (officialEnd && today > officialEnd);
                  return (
                    <aside role="note" className="my-6 rounded-lg border border-sk-border-2 bg-sk-bg-2 p-4 text-sm text-sk-text-2">
                      {shouldReview
                        ? "Archivo promocional: la vigencia de esta campaña no está confirmada a la fecha. Consulta los términos oficiales y evita asumir que sus beneficios siguen disponibles."
                        : `Información revisada por Sharkania. Próxima comprobación editorial: ${reviewBy || "por definir"}. Esta fecha no implica el vencimiento oficial de la oferta.`}
                    </aside>
                  );
                })()}

                
                {/* 📢 CARTEL DE BOUNTY (REGLAS DEL JUEGO) */}
                <div className="mb-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-xl bg-sk-bg-2 border border-sk-border-2 shadow-sm">
                  <div className="flex items-center gap-3">
                    <img 
                      src="https://nhpjzywfzljtlqaigzed.supabase.co/storage/v1/object/public/Logos%20Sharkania/shark-coin-pro.avif" 
                      alt="Shark Coin" 
                      className="w-10 h-10 drop-shadow-[0_0_8px_rgba(251,191,36,0.4)]" 
                    />
                    <div>
                      <h4 className="text-sm font-extrabold text-sk-text-1 tracking-wide uppercase">
                        Bounty de Estudio: <span className="text-sk-accent">{REWARD_AMOUNT} SC</span> <span className="text-sk-text-4 mx-1">+</span> <span className="text-purple-400">{XP_REWARD} XP</span>
                      </h4>
                      <p className="text-xs text-sk-text-3 mt-0.5">
                        Permanece en esta pestaña durante <strong className="text-sk-text-2">{post.read_time} minutos</strong> y llega al final del artículo para reclamar tu recompensa.
                      </p>
                    </div>
                  </div>
                  {!isAuthenticated && (
                    <Link 
                      to={`/login?redirect=${encodeURIComponent(getEditorialPath(post.category, post.slug))}`} 
                      className="shrink-0 w-full sm:w-auto text-center text-[11px] font-bold tracking-widest uppercase text-sk-bg-0 bg-sk-accent px-4 py-2 rounded-lg hover:scale-105 transition-transform"
                    >
                      Login para Minar
                    </Link>
                  )}
                </div>

                <p className="shark-article-lede text-sk-lg text-sk-text-2 leading-relaxed border-l-2 border-sk-accent pl-5 mb-10">{post.excerpt}</p>
                <div className="h-px bg-sk-border-2 mb-10" />

                <TableOfContents blocks={post.body} />

                <div>
                  {post.body.map((block, i) => {
                    const h2Index = post.body.slice(0, i + 1).filter((b) => b.type === "h2").length;
                    const shortArticleMid = post.body.filter(b => b.type === "h2").length < 3
                      && i === Math.floor((post.body.length - 1) / 2)
                      && !isIgnitionSponsoredArticle(post) && !!post.custom_banner_mid_src;
                    return <Fragment key={i}>
                      <BlockRenderer block={block} inlineImage={post.image_inline} h2Index={h2Index} postTitle={post.title} glossaryTerms={glossaryTerms ?? []} alreadyLinked={alreadyLinked.current} post={post} />
                      {((block.type === "h2" && h2Index === 3) || (post.body.filter(b => b.type === "h2").length < 3 && i === Math.floor((post.body.length - 1) / 2))) && <MarketingV2PreviewSlot placement="article_mid" />}
                      <LegacySurfaceGate surface="article_mid">{shortArticleMid && post.custom_banner_mid_src && <LegacySurfaceGate surface="article_override"><ArticleImageBanner src={post.custom_banner_mid_src} href={post.custom_banner_mid_href} label="Publicidad editorial intermedia" /></LegacySurfaceGate>}</LegacySurfaceGate>
                    </Fragment>;
                  })}
                </div>

                <MarketingV2PreviewSlot placement="article_end" />
                 <MarketingV2ReviewedSlot placement="promotion_detail" canonicalPath={getEditorialPath(post.category,post.slug)} ready={resolvedSlug===slug&&post.slug===slug&&post.category==="Promociones"&&post.published===true&&typeof post.published_at==="string"&&Number.isFinite(Date.parse(post.published_at))&&Date.parse(post.published_at)<=Date.now()&&Array.isArray(post.body)} />
                <LegacySurfaceGate surface="article_end">
                {isIgnitionBasesArticle(post) ? <LegacySurfaceGate surface="ignition_exclusive"><IgnitionBasesBanner slot="final" /></LegacySurfaceGate>
                 : isIgnitionLeagueArticle(post) ? <LegacySurfaceGate surface="ignition_exclusive"><IgnitionArticleBanner slot="final" /></LegacySurfaceGate>
                 : post.custom_banner_final_src ? <LegacySurfaceGate surface="article_override"><ArticleImageBanner src={post.custom_banner_final_src} href={post.custom_banner_final_href} label="Publicidad editorial final" /></LegacySurfaceGate>
                 : post.category === "Promociones" ? null
                 : <WptBanner slot="final" className="mt-10" />}
                </LegacySurfaceGate>

                {/* 🎯 MÓDULO DE MINERÍA SHARK COINS */}
                <div ref={rewardBoxRef} className="mt-12 p-8 bg-sk-bg-2 border border-sk-border-2 rounded-2xl flex flex-col items-center justify-center text-center shadow-sk-lg relative overflow-hidden">
                  <div className="absolute top-0 left-0 w-full h-1 bg-gradient-to-r from-transparent via-sk-accent to-transparent opacity-50"></div>
                  
                  <div className="flex items-center gap-3 mb-4">
                    <img 
                      src="https://nhpjzywfzljtlqaigzed.supabase.co/storage/v1/object/public/Logos%20Sharkania/shark-coin-pro.avif" 
                      alt="Shark Coin" 
                      className="w-12 h-12 drop-shadow-[0_0_10px_rgba(251,191,36,0.5)]" 
                    />
                    <h3 className="text-xl font-extrabold text-sk-text-1 tracking-tight">Recompensa de Estudio</h3>
                  </div>

                  {!isAuthenticated ? (
                    <div className="flex flex-col items-center gap-4 w-full max-w-sm">
                      <p className="text-sk-sm text-sk-text-2 mb-2">Inicia sesión para reclamar <strong className="text-sk-accent">{REWARD_AMOUNT} SC</strong> por tu tiempo de estudio.</p>
                      <Link to={`/login?redirect=${encodeURIComponent(getEditorialPath(post.category, post.slug))}`} className="w-full py-3 px-6 rounded-lg bg-sk-bg-3 border border-sk-border-2 font-bold text-sk-text-1 flex items-center justify-center gap-2 hover:bg-sk-bg-4 transition-all">
                        <Lock size={16} className="text-sk-accent" /> Iniciar Sesión para Minar
                      </Link>
                    </div>
                  ) : claimed ? (
                    <div className="text-sk-green font-bold text-lg flex flex-col items-center gap-3 bg-sk-green-dim/30 px-8 py-5 rounded-2xl border border-sk-green/20 w-full max-w-sm">
                      <div className="flex items-center gap-2 text-xl">
                        <span>✅</span> ¡Análisis Completado!
                      </div>
                      <div className="text-[13px] font-mono font-bold w-full flex items-center justify-between bg-sk-bg-0 px-4 py-3 rounded-xl border border-sk-border-2">
                        <span className="text-sk-accent">+{REWARD_AMOUNT} SHARK COINS</span>
                        <span className="text-purple-400">+{XP_REWARD} XP</span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-5 w-full max-w-sm mt-2">
                      <div className="w-full bg-sk-bg-0 h-2.5 rounded-full overflow-hidden border border-sk-border-1 relative">
                        <div 
                          className="bg-sk-accent h-full transition-all duration-1000 ease-linear absolute left-0 top-0"
                          style={{ width: `${Math.max(0, 100 - (timeLeft / initialTime) * 100)}%` }}
                        />
                      </div>
                      
                      <div className="flex w-full justify-between text-[11px] font-mono font-semibold tracking-wide uppercase">
                        <span className={timeLeft <= 0 ? "text-sk-green" : "text-sk-text-3"}>
                          {timeLeft > 0 ? `ANÁLISIS: ${Math.floor(timeLeft / 60)}:${String(timeLeft % 60).padStart(2, '0')}` : "TIEMPO ✅"}
                        </span>
                        <span className={hasScrolledToBottom ? "text-sk-green" : "text-sk-red"}>
                          {hasScrolledToBottom ? "LECTURA ✅" : "SCROLL ⬇️"}
                        </span>
                      </div>

                      <button
                        onClick={handleClaimCoins}
                        disabled={timeLeft > 0 || !hasScrolledToBottom || isClaiming}
                        className={`w-full py-3.5 px-6 rounded-xl font-bold tracking-widest text-[13px] flex items-center justify-center gap-2 transition-all duration-300 ${
                          timeLeft <= 0 && hasScrolledToBottom
                            ? "bg-gradient-to-r from-yellow-500 to-yellow-600 text-black hover:scale-[1.02] shadow-[0_0_20px_rgba(251,191,36,0.3)] cursor-pointer"
                            : "bg-sk-bg-3 text-sk-text-4 cursor-not-allowed border border-sk-border-2"
                        }`}
                      >
                        {isClaiming ? "FIRMANDO TRANSACCIÓN..." : `RECLAMAR ${REWARD_AMOUNT} SHARK COINS`}
                      </button>
                    </div>
                  )}
                </div>

                <RelatedPosts currentSlug={post.slug} currentCategory={post.category} currentPartner={post.tags?.find((tag) => tag.startsWith("partner:"))?.slice(8)} />

                {/* Share */}
                <div className="mt-10 pt-8 border-t border-sk-border-2">
                  <p className="text-sk-sm text-sk-text-3 mb-4">¿Te fue útil? Compártelo con tu comunidad.</p>
                  <div className="flex flex-wrap gap-2">
                    <a href={`https://wa.me/?text=${encodeURIComponent(post.title + " — " + window.location.href)}`} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 px-4 py-2 rounded-lg border border-sk-border-2 text-sk-sm text-sk-text-2 hover:text-sk-text-1 hover:border-sk-border-3 transition-colors">
                      WhatsApp
                    </a>
                    <button onClick={handleCopyLink} className="flex items-center gap-2 px-4 py-2 rounded-lg border border-sk-border-2 text-sk-sm text-sk-text-2 hover:text-sk-text-1 hover:border-sk-border-3 transition-colors min-w-[145px] justify-center">
                      {copied ? (
                        <><Check size={13} className="text-sk-green" /> <span className="text-sk-green">¡Enlace copiado!</span></>
                      ) : (
                        <><Share2 size={13} /> Copiar enlace</>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>
            <aside className="shark-article-ad-sidebar" aria-label="Patrocinio y publicidad lateral del artículo">
              <MarketingV2PreviewSlot placement="article_sidebar" />
              {showOptimus && optimusDesktop && <WptWelcomeBanner format="vertical" className="mb-4" />}
              {showOptimus && optimusDesktop && <OptimusSponsorBanner format="vertical" className="mb-6" />}
            </aside>
          </div>
        </>
      )}
    </PageShell>
  );
}