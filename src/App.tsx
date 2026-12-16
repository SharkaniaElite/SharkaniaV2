import { MarketingV2PublicMount } from "./components/marketing/marketing-v2-public-mount";
import { LegacySurfaceGate, MarketingV2ReleaseBoundary } from "./components/marketing/marketing-v2-release-boundary";
// src/App.tsx
import { GoogleAnalytics } from "./components/seo/google-analytics";
import { StructuredData } from "./components/seo/structured-data";
import { useEffect, Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore } from "./stores/auth-store";
import { ProtectedRoute } from "./components/layout/protected-route";
// 🔥 NUEVAS IMPORTACIONES PARA LA CONTABILIDAD
import { ScrollToTop } from "./components/layout/scroll-to-top";
import { FloatingCTA } from "./components/marketing/FloatingCTA";
import { Spinner } from "./components/ui/spinner";
import { AgeVerificationModal } from "./components/layout/age-verification-modal";
import { SharkaniaLeagueSeasonPopup } from "./components/sharkania-league/season-popup";
import { isArenaPreviewAuthBlocked } from "./lib/arena-preview";
const EloSystemPage = lazy(() => import("./pages/elo-system").then(m => ({ default: m.EloSystemPage })));
const TutorialCsvPage = lazy(() => import("./pages/tutorial-csv").then(m => ({ default: m.TutorialCsvPage })));
const RoomProfilerPage = lazy(() => import("./pages/room-profiler").then(m => ({ default: m.RoomProfilerPage })));
const TutorialClubGGPage = lazy(() => import("./pages/tutorial-clubgg").then(m => ({ default: m.TutorialClubGGPage })));
const PromotionsPage = lazy(() => import("./pages/promotions").then(m => ({ default: m.PromotionsPage })));
const SharkTvPage = lazy(() => import("./pages/shark-tv").then(m => ({ default: m.SharkTvPage })));
const HandReviewPage = lazy(() => import("./pages/hand-review").then(m => ({ default: m.HandReviewPage })));
const AdminBroadcastPage = lazy(() => import("./pages/admin-broadcast").then(m => ({ default: m.AdminBroadcastPage })));
const IgnitionChampionshipPage = lazy(() => import("./pages/ignition-championship").then(m => ({ default: m.IgnitionChampionshipPage })));
const TutorialIgnitionPage = lazy(() => import("./pages/tutorial-ignition").then(m => ({ default: m.TutorialIgnitionPage })));
const NoticiasPage = lazy(() => import("./pages/noticias").then(m => ({ default: m.NoticiasPage })));
const PromoMindevPage = lazy(() => import("./pages/promo-mindev").then(m => ({ default: m.PromoMindevPage })));
const PromoFullnutsPage = lazy(() => import("./pages/promo-fullnuts").then(m => ({ default: m.PromoFullnutsPage })));

// 🔥 Lazy imports (CLAVE)
const HomePage = lazy(() => import("./pages/arena-home").then(m => ({ default: m.ArenaHomePage })));
const AcademyPage = lazy(() => import("./pages/academy").then(m => ({ default: m.AcademyPage })));
const AcademyModulePage = lazy(() => import("./pages/academy-module").then(m => ({ default: m.AcademyModulePage })));
const AcademyLessonPage = lazy(() => import("./pages/academy-lesson").then(m => ({ default: m.AcademyLessonPage })));
const RankingPage = lazy(() => import("./pages/ranking").then(m => ({ default: m.RankingPage })));
const PlayerProfilePage = lazy(() => import("./pages/player-profile").then(m => ({ default: m.PlayerProfilePage })));
const CalendarPage = lazy(() => import("./pages/calendar").then(m => ({ default: m.CalendarPage })));
const ClubsPage = lazy(() => import("./pages/clubs").then(m => ({ default: m.ClubsPage })));
const ClubDetailPage = lazy(() => import("./pages/club-detail").then(m => ({ default: m.ClubDetailPage })));
const LeaguesPage = lazy(() => import("./pages/leagues").then(m => ({ default: m.LeaguesPage })));
const LeagueDetailPage = lazy(() => import("./pages/league-detail").then(m => ({ default: m.LeagueDetailPage })));
const SharkaniaLeaguePage = lazy(() => import("./pages/sharkania-league").then(m => ({ default: m.SharkaniaLeaguePage })));
const ComparePage = lazy(() => import("./pages/compare").then(m => ({ default: m.ComparePage })));
const LoginPage = lazy(() => import("./pages/login").then(m => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import("./pages/register").then(m => ({ default: m.RegisterPage })));
const PlayerDashboardPage = lazy(() => import("./pages/player-dashboard").then(m => ({ default: m.PlayerDashboardPage })));
const ClubAdminPage = lazy(() => import("./pages/club-admin").then(m => ({ default: m.ClubAdminPage })));
const SuperAdminPage = lazy(() => import("./pages/super-admin").then(m => ({ default: m.SuperAdminPage })));
const BlogPage = lazy(() => import("./pages/blog"));
const BlogPostPage = lazy(() => import("./pages/blog-post"));
const TournamentDetailPage = lazy(() => import("./pages/tournament-detail").then(m => ({ default: m.TournamentDetailPage })));
const ToolsPage = lazy(() => import("./pages/tools").then(m => ({ default: m.ToolsPage })));
const DecisionTreePage = lazy(() => import("./pages/decision-tree").then(m => ({ default: m.DecisionTreePage })));
const PokerQuizPage = lazy(() => import("./pages/poker-quiz").then(m => ({ default: m.PokerQuizPage })));
const ICMCalculatorPage = lazy(() => import("./pages/icm-calculator").then(m => ({ default: m.ICMCalculatorPage })));
const EloSimulatorPage = lazy(() => import("./pages/elo-simulator").then(m => ({ default: m.EloSimulatorPage })));
const BankrollCalculatorPage = lazy(() => import("./pages/bankroll-calculator").then(m => ({ default: m.BankrollCalculatorPage })));
const ReplayerPage = lazy(() => import("./pages/replayer").then(m => ({ default: m.ReplayerPage })));
const ShopPage = lazy(() => import("./pages/shop").then(m => ({ default: m.ShopPage })));
const GlossaryPage = lazy(() => import("./pages/glossary").then(m => ({ default: m.GlossaryPage })));
const GlossaryTermPage = lazy(() => import("./pages/glossary-term").then(m => ({ default: m.GlossaryTermPage })));
// 📄 Páginas Legales
const TermsPage = lazy(() => import("./pages/terms").then(m => ({ default: m.TermsPage })));
const PrivacyPage = lazy(() => import("./pages/privacy").then(m => ({ default: m.PrivacyPage })));
const ForgotPasswordPage = lazy(() => import("./pages/forgot-password").then(m => ({ default: m.ForgotPasswordPage })));
const UpdatePasswordPage = lazy(() => import("./pages/update-password").then(m => ({ default: m.UpdatePasswordPage })));
const WelcomePage = lazy(() => import("./pages/welcome"));
const LiveStreamPage = lazy(() => import("./pages/live-stream").then(m => ({ default: m.LiveStreamPage }))); // 🔴 NUEVO: Streaming en Vivo
const RulesAustralPage = lazy(() => import("./pages/rules-poker-austral").then(m => ({ default: m.RulesAustralPage })));
const TutorialIgnitionDepositPage = lazy(() => import("./pages/tutorial-ignition-deposit").then(m => ({ default: m.TutorialIgnitionDepositPage })));
const PromoFreerollPage = lazy(() => import("./pages/promo-freeroll").then(m => ({ default: m.PromoFreerollPage })));
const PromoIgnitionBonusPage = lazy(() => import("./pages/promo-ignition-bonus").then(m => ({ default: m.PromoIgnitionBonusPage })));
const PromoCoinPokerPage = lazy(() => import("./pages/promo-coinpoker").then(m => ({ default: m.PromoCoinPokerPage })));
const TutorialCoinPokerPage = lazy(() => import("./pages/tutorial-coinpoker").then(m => ({ default: m.TutorialCoinPokerPage })));

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function AuthInitializer({ children }: { children: React.ReactNode }) {
  const initialize = useAuthStore((s) => s.initialize);

  useEffect(() => {
    if (isArenaPreviewAuthBlocked()) {
      useAuthStore.setState({user:null,profile:null,isAuthenticated:false,isLoading:false,initialized:true});
      return;
    }
    // Do not depend on initialized: that state flips inside initialize().
    // Depending on it immediately runs the cleanup and unsubscribes Auth.
    // The cleanup now resets the store guard for React StrictMode remounts.
    return initialize();
  }, [initialize]);

  return <>{children}</>;
}


// Explicit allowlist for preview hosts sharing a read-only public catalog.
const READ_ONLY_ARENA_PATHS = [
 /^\/$/, /^\/ranking(?:\/[^/]+)?$/, /^\/calendar$/,
 /^\/clubs(?:\/[^/]+)?$/, /^\/leagues(?:\/[^/]+)?$/, /^\/sharkania-league\/?$/,
 /^\/tournament\/[^/]+$/, /^\/noticias$/, /^\/blog$/,
 /^\/glosario(?:\/[^/]+)?$/, /^\/sistema-elo$/,
 /^\/academia$/, /^\/terms$/, /^\/privacy$/,
 /^\/promociones$/, /^\/shop$/, /^\/tools$/,
 /^\/tools\/arbol-de-decisiones$/, /^\/tv(?:\/[A-Za-z0-9_-]+)?\/?$/, /^\/live\/?$/,
 /^\/promociones\/(coinpoker-bono-bienvenida-150-2026|wpt-global-paquete-bienvenida-2026|coinpoker-pgt-kickoff-noviembre-2026)$/
];
function PreviewReadOnlyGate({children}: {children:React.ReactNode}) {
  const {pathname} = useLocation();
  if (!isArenaPreviewAuthBlocked() || READ_ONLY_ARENA_PATHS.some(path => path.test(pathname))) {
    return <>{children}</>;
  }
  return (
    <main className="min-h-screen bg-[#07111b] text-white flex flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-cyan-300 font-bold tracking-[.2em] text-xs">SHARKANIA ARENA · PREVIEW</p>
      <h1 className="text-3xl font-black">Vista previa de diseño</h1>
      <p className="text-slate-300 max-w-md leading-relaxed">
        Las funciones de cuenta, registro, pagos y operaciones privadas están desactivadas
        en este dominio de pruebas. Utiliza el sitio oficial para esas operaciones.
      </p>
      <a href="/" className="rounded border border-cyan-400 px-5 py-3 text-cyan-200 font-bold hover:bg-cyan-400/10">Regresar a SHARKANIA ARENA</a>
    </main>
  );
}

// Build-time gate: a default build must not retain the protected preview implementation.
const PublicBannerMount = import.meta.env.VITE_MARKETING_V2_PUBLIC_TRANSPORT === "true"
  ? MarketingV2PublicMount
  : ({children}: React.ComponentProps<typeof MarketingV2PublicMount>) => <>{children}</>;

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <MarketingV2ReleaseBoundary configuredMode={import.meta.env.VITE_MARKETING_V2_SURFACE_MODE}>
      <BrowserRouter>
        <ScrollToTop />
        {!isArenaPreviewAuthBlocked() && <GoogleAnalytics />}
        <StructuredData />

        <AuthInitializer>
          {/* 🔥 Modal de Verificación de Edad Global */}
          <AgeVerificationModal />

          <PublicBannerMount mode={import.meta.env.VITE_MARKETING_V2_SURFACE_MODE} transportEnabled={import.meta.env.VITE_MARKETING_V2_PUBLIC_TRANSPORT}>
          {/* 🔥 Suspense global */}
          <Suspense
            fallback={
              <div className="min-h-screen flex items-center justify-center bg-sk-bg-1">
                <Spinner size="lg" />
              </div>
            }
          >
            <PreviewReadOnlyGate>
            <Routes>
              {/* Public */}
              <Route path="/" element={<HomePage />} />
              <Route path="/ranking" element={<RankingPage />} />
              <Route path="/ranking/:playerSlug" element={<PlayerProfilePage />} />
              <Route path="/calendar" element={<CalendarPage />} />
              <Route path="/clubs" element={<ClubsPage />} />
              <Route path="/clubs/:clubSlug" element={<ClubDetailPage />} />
              <Route path="/leagues" element={<LeaguesPage />} />
              <Route path="/sharkania-league" element={<SharkaniaLeaguePage />} />
              <Route path="/leagues/:leagueSlug" element={<LeagueDetailPage />} />
              <Route path="/compare" element={<ComparePage />} />
              <Route path="/login" element={<LoginPage />} />
              <Route path="/register" element={<RegisterPage />} />
              <Route path="/welcome" element={<WelcomePage />} />
              <Route path="/tournament/:id" element={<TournamentDetailPage />} />
              <Route path="/forgot-password" element={<ForgotPasswordPage />} />
              <Route path="/update-password" element={<UpdatePasswordPage />} />
              <Route path="/shop" element={<ShopPage />} />
              <Route path="/sistema-elo" element={<EloSystemPage />} />
              <Route path="/tutorial-csv" element={<TutorialCsvPage />} />
              <Route path="/tools/perfilador-salas" element={<RoomProfilerPage />} />
              <Route path="/tools/arbol-de-decisiones" element={<DecisionTreePage />} />
              <Route path="/academia" element={<AcademyPage />} />
              <Route path="/academia/:moduleSlug" element={<AcademyModulePage />} />
              <Route path="/academia/:moduleSlug/:lessonSlug" element={<AcademyLessonPage />} />
              <Route path="/como-jugar-en-clubgg" element={<TutorialClubGGPage />} />
              <Route path="/promociones" element={<PromotionsPage />} />
              <Route path="/promociones/freeroll-diario" element={<PromoFreerollPage />} />
              <Route path="/promociones/ignition-bonus" element={<PromoIgnitionBonusPage />} />
              <Route path="/promociones/coinpoker" element={<PromoCoinPokerPage />} />
              <Route path="/ignition" element={<IgnitionChampionshipPage />} />
              <Route path="/tutorial-ignition" element={<TutorialIgnitionPage />} />
              <Route path="/tutorial-ignition-deposit" element={<TutorialIgnitionDepositPage />} />
              <Route path="/tutorial-coinpoker" element={<TutorialCoinPokerPage />} />
              <Route path="/noticias" element={<NoticiasPage />} />
              <Route path="/mindev" element={<PromoMindevPage />} />
              <Route path="/fullnuts" element={<PromoFullnutsPage />} />
              {/* SharkTV */}
              <Route path="/tv" element={<SharkTvPage />} />
              <Route path="/tv/:id" element={<HandReviewPage />} />
              <Route path="/live" element={<LiveStreamPage />} />
              <Route path="/liga-austral-bases" element={<RulesAustralPage />} />
              
              {/* Legal */}
              <Route path="/terms" element={<TermsPage />} />
              <Route path="/privacy" element={<PrivacyPage />} />

              {/* 🛡️ Tools - Sección Blindada */}
<Route path="/tools" element={<ToolsPage />} /> {/* El catálogo sigue siendo público */}

<Route
  path="/tools/quiz"
  element={
    <ProtectedRoute>
      <PokerQuizPage />
    </ProtectedRoute>
  }
/>
<Route
  path="/tools/calculadora-icm"
  element={
    <ProtectedRoute>
      <ICMCalculatorPage />
    </ProtectedRoute>
  }
/>
<Route
  path="/tools/simulador-elo"
  element={
    <ProtectedRoute>
      <EloSimulatorPage />
    </ProtectedRoute>
  }
/>
<Route
  path="/tools/calculadora-banca"
  element={
    <ProtectedRoute>
      <BankrollCalculatorPage />
    </ProtectedRoute>
  }
/>

{/* 🦈 Replayer: Protegemos tanto la ruta con ID como la general */}
<Route
  path="/tools/replayer/h/:id"
  element={
    <ProtectedRoute>
      <ReplayerPage />
    </ProtectedRoute>
  }
/>
<Route
  path="/tools/replayer"
  element={
    <ProtectedRoute>
      <ReplayerPage />
    </ProtectedRoute>
  }
/>

              {/* Blog y Noticias */}
              <Route path="/blog" element={<BlogPage />} />
              
              {/* 🔥 RUTA MAESTRA PARA CUALQUIER CATEGORÍA DE POSTS 🔥 */}
              {/* Atrapa /blog/slug, /noticias/slug, /promociones/slug, /estrategia/slug, etc. */}
              <Route path="/:category/:slug" element={<BlogPostPage />} />
              
              <Route path="/glosario" element={<GlossaryPage />} />
<Route path="/glosario/:slug" element={<GlossaryTermPage />} />

              {/* Protected */}
              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <PlayerDashboardPage />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/admin/club"
                element={
                  <ProtectedRoute requiredRole={["club_admin", "super_admin"]}>
                    <ClubAdminPage />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/admin"
                element={
                  <ProtectedRoute requiredRole={["super_admin"]}>
                    <SuperAdminPage />
                  </ProtectedRoute>
                }
              />


              <Route
                path="/admin/broadcast"
                element={
                  <ProtectedRoute requiredRole={["super_admin"]}>
                    <AdminBroadcastPage />
                  </ProtectedRoute>
                }
              />

</Routes>
            </PreviewReadOnlyGate>
          </Suspense>
          </PublicBannerMount>

          {!isArenaPreviewAuthBlocked() && <SharkaniaLeagueSeasonPopup marketingMode={import.meta.env.VITE_MARKETING_V2_SURFACE_MODE} />}
          {!isArenaPreviewAuthBlocked() && <LegacySurfaceGate surface="floating_cta"><FloatingCTA /></LegacySurfaceGate>}
        </AuthInitializer>
      </BrowserRouter>
      </MarketingV2ReleaseBoundary>
    </QueryClientProvider>
  );
}